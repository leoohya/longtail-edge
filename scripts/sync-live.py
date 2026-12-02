#!/usr/bin/env python3
"""Sync live CoinGecko Pro API data into data/live.json for LongTail Edge.

The CoinGecko key lives in the registered connection custom.coingecko and
is never written to any file — this script calls the API through the
surrogate, exactly like the connector helper.

What it fetches (Analyst plan, 500 calls/min):
  - trending pools + new pools (Solana, include=base_token,quote_token)
  - /coins/markets for the majors strip (SOL, BTC, ETH, BONK, JUP, WIF)
  - per pool: 15-min OHLCV (timeframe `minute`, aggregate 15, limit 1000)
  - per token: top_traders + top_holders

Caching: pools and markets are refreshed every run; OHLCV / traders /
holders are reused from the previous live.json while younger than
OHLCV_TTL_S (300s), so a 60s sync loop costs ~3 + (stale pools x 3) calls.
Detail fetches are skipped for pools below MIN_LIQUIDITY_USD — the
screener filters those out anyway (most brand-new pools sit at $1-4k
liquidity), which keeps a warm sync to a few seconds despite the fast
churn of the trending/new lists. Entries for pools that left the lists
are pruned, so live.json stays bounded.

Concurrency: a lock file (data/.sync-live.lock) prevents overlapping runs;
a lock older than 180s is treated as stale and removed. API calls run in
parallel (10 workers) because the API answers slowly (~0.7s/call).

Usage:
  python3 scripts/sync-live.py [--force]   # --force ignores the cache
Output: one JSON summary line on stdout; exit 0 on success (even with
per-pool errors, as long as a usable live.json was written), 2 if no
usable data could be produced.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

BASE = "https://pro-api.coingecko.com/api/v3"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LIVE_FILE = os.path.join(ROOT, "data", "live.json")
LOCK_FILE = os.path.join(ROOT, "data", ".sync-live.lock")

POOLS_TTL_S = 60
OHLCV_TTL_S = 300
LOCK_STALE_S = 180
# Same guardrail as SCREENER.minLiquidityUsd in config.js: pools below
# this never reach the screener table, so don't spend API calls on them.
MIN_LIQUIDITY_USD = 5_000

MARKET_IDS = "solana,bitcoin,ethereum,bonk,jupiter-exchange-solana,dogwifcoin"

# The API answers slowly (~0.7s/call) but the Analyst plan allows
# 500 calls/min, so detail fetches run in parallel. 10 workers keep a
# full 66-call sync to ~8s instead of ~50s sequential.
MAX_WORKERS = 10


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def call(path, params=None):
    url = BASE + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    request = urllib.request.Request(url)
    add_surrogate_to_request(
        request, "custom.coingecko", allowed_hosts=["pro-api.coingecko.com"]
    )
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as response:
        return read_json_response(response)


def fetch_job(job):
    """Run one API call in a worker thread. Returns (key, result, error)."""
    key, path, params = job
    try:
        return (key, call(path, params), None)
    except Exception as e:  # noqa: BLE001 - reported per job, not fatal
        return (key, None, str(e))


def run_jobs(jobs):
    """Run jobs in parallel; returns {key: (result, error)}."""
    results = {}
    if not jobs:
        return results
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        for key, result, error in pool.map(fetch_job, jobs):
            results[key] = (result, error)
    return results


def fresh(entry, ttl_s, now):
    return bool(entry) and (now - entry.get("fetchedAt", 0)) < ttl_s


def main(argv):
    force = "--force" in argv
    now = time.time()
    started = time.time()
    stats = {"fetched": 0, "cached": 0, "errors": []}

    # --- lock ---------------------------------------------------------------
    try:
        fd = os.open(LOCK_FILE, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
    except FileExistsError:
        try:
            age = now - os.path.getmtime(LOCK_FILE)
        except OSError:
            age = 0
        if age > LOCK_STALE_S:
            os.unlink(LOCK_FILE)
            fd = os.open(LOCK_FILE, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, str(os.getpid()).encode())
            os.close(fd)
        else:
            print(json.dumps({"ok": False, "error": "sync already running"}))
            return 0

    try:
        prev = {}
        if os.path.exists(LIVE_FILE):
            try:
                with open(LIVE_FILE) as f:
                    prev = json.load(f)
            except (OSError, ValueError):
                prev = {}

        out = {
            "meta": {
                "source": "live",
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)),
                "syncedAtMs": int(now * 1000),
            },
            "trending_pools": prev.get("trending_pools"),
            "new_pools": prev.get("new_pools"),
            "ohlcv": prev.get("ohlcv", {}),
            "top_traders": prev.get("top_traders", {}),
            "top_holders": prev.get("top_holders", {}),
            "markets": prev.get("markets"),
        }

        # --- pool lists + markets (always refreshed, in parallel) ----------
        list_jobs = [
            (
                "trending_pools",
                "/onchain/networks/solana/trending_pools",
                {"include": "base_token,quote_token", "page": 1},
            ),
            (
                "new_pools",
                "/onchain/networks/solana/new_pools",
                {"include": "base_token,quote_token", "page": 1},
            ),
            (
                "markets",
                "/coins/markets",
                {
                    "vs_currency": "usd",
                    "ids": MARKET_IDS,
                    "order": "market_cap_desc",
                    "price_change_percentage": "24h",
                },
            ),
        ]
        for key, (result, error) in run_jobs(list_jobs).items():
            if error:
                stats["errors"].append(f"{key}: {error}")
            else:
                out[key] = result
                stats["fetched"] += 1

        if not out["trending_pools"] and not out["new_pools"]:
            print(json.dumps({"ok": False, "error": "no pool lists", "stats": stats}))
            return 2

        # --- per-pool details (cached 5 min) --------------------------------
        pools = []
        for key in ("trending_pools", "new_pools"):
            pools.extend((out.get(key) or {}).get("data", []))
        # Prune entries for pools/tokens that left the lists, so live.json
        # stays bounded as the trending/new lists churn.
        current_pools = set()
        current_tokens = set()
        for pool in pools:
            attrs = pool.get("attributes", {})
            if attrs.get("address"):
                current_pools.add(attrs["address"])
            rels = pool.get("relationships", {})
            token_id = (rels.get("base_token") or {}).get("data", {}).get("id", "")
            if token_id:
                current_tokens.add(token_id.replace("solana_", ""))
        out["ohlcv"] = {
            a: e for a, e in out["ohlcv"].items() if a in current_pools
        }
        out["top_traders"] = {
            a: e for a, e in out["top_traders"].items() if a in current_tokens
        }
        out["top_holders"] = {
            a: e for a, e in out["top_holders"].items() if a in current_tokens
        }
        seen_tokens = set()
        detail_jobs = []  # (job_key, field, addr)
        for pool in pools:
            attrs = pool.get("attributes", {})
            pool_addr = attrs.get("address")
            rels = pool.get("relationships", {})
            token_id = (rels.get("base_token") or {}).get("data", {}).get("id", "")
            token_addr = token_id.replace("solana_", "") if token_id else None
            if not pool_addr:
                continue
            # Skip thin pools: the screener filters them out (see
            # MIN_LIQUIDITY_USD). Unparseable liquidity fetches anyway.
            try:
                liq = float(attrs.get("reserve_in_usd"))
            except (TypeError, ValueError):
                liq = None
            if liq is not None and liq < MIN_LIQUIDITY_USD:
                continue  # thin pool: never reaches the screener
            # OHLCV: 15-min bars = timeframe `minute`, aggregate 15.
            # (Verified: `minute15` and `15m` both return HTTP 400.)
            entry = out["ohlcv"].get(pool_addr)
            if force or not fresh(entry, OHLCV_TTL_S, now):
                detail_jobs.append(
                    (
                        ("ohlcv", pool_addr),
                        f"/onchain/networks/solana/pools/{pool_addr}/ohlcv/minute",
                        {"aggregate": 15, "limit": 1000, "currency": "usd"},
                    )
                )
            else:
                stats["cached"] += 1
            if not token_addr or token_addr in seen_tokens:
                continue
            seen_tokens.add(token_addr)
            for field, path in (
                ("top_traders", f"/onchain/networks/solana/tokens/{token_addr}/top_traders"),
                ("top_holders", f"/onchain/networks/solana/tokens/{token_addr}/top_holders"),
            ):
                entry = out[field].get(token_addr)
                if force or not fresh(entry, OHLCV_TTL_S, now):
                    detail_jobs.append(((field, token_addr), path, None))
                else:
                    stats["cached"] += 1
        for (field, addr), (result, error) in run_jobs(detail_jobs).items():
            if error:
                stats["errors"].append(f"{field} {addr[:8]}: {error}")
                # Keep the previous cached entry if there is one.
                if out[field].get(addr):
                    stats["cached"] += 1
            else:
                out[field][addr] = {"fetchedAt": now, "raw": result}
                stats["fetched"] += 1

        # --- atomic write ----------------------------------------------------
        tmp = LIVE_FILE + ".tmp"
        with open(tmp, "w") as f:
            json.dump(out, f)
            f.write("\n")
        os.replace(tmp, LIVE_FILE)

        summary = {
            "ok": True,
            "pools": len(pools),
            "ohlcvPools": len(out["ohlcv"]),
            "traderTokens": len(out["top_traders"]),
            "holderTokens": len(out["top_holders"]),
            "elapsedMs": int((time.time() - started) * 1000),
            "stats": stats,
        }
        print(json.dumps(summary))
        return 0
    finally:
        try:
            os.unlink(LOCK_FILE)
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
