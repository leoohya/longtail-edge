# LongTail Edge — Build Log

## 2026-12-02 ~08:05–08:15 WIB — static GitHub Pages export + local repo (this session)

**Done**

- **Static export** (`scripts/export-static.mjs`, `npm run export-static`):
  refreshes `data/live.json` first (`npm run sync-live`), precomputes the
  exact screener rows + pool details the server serves (same
  `summarizePool` logic, same backtest engine), and writes `docs/`:
  `index.html`, `app.js`, `styles.css` (copies of `public/` with `/api/*`
  fetches replaced by lookups into the bundled snapshot), `data.json`
  (3.26 MB), `.nojekyll`. All asset paths relative, so it works under
  the `/longtail-edge/` project subpath. No server, no key, no fetch
  outside the snapshot (one stale `/api/*` mention in a comment was
  rewritten; the export script fails loudly if any absolute fetch or
  asset path survives).
- **Snapshot**: live CoinGecko data as of **02 Dec 2026 08:05 WIB**
  (2026-12-02T01:05:29Z): 20 trending + 4 new pools (≥ $5k liquidity),
  24 pool details, 9 decision-log entries (all open), 6 markets. Header
  shows "Data per 02 Dec 2026, 08:05 WIB, snapshot — refreshes daily"
  and the SNAPSHOT badge; CoinGecko attribution kept in the footer.
  Re-run `npm run sync-live && npm run export-static` to refresh.
- **Verified** (`scripts/verify-static.mjs`, `npm run verify-static`,
  Playwright headless Chromium against `python3 -m http.server` on
  docs/): **12/12 checks pass** — snapshot badge + timestamp, markets
  strip, 20 trending rows from the snapshot, detail panel with price +
  equity charts, traders and holders, New-pools tab with
  INSUFFICIENT_DATA rows and the "not enough history" detail note,
  decision log with 9 entries, zero console/page/request errors.
  `npm test` still 18/18 pass.
- **Local git repo**: `git init` (branch `main`), everything committed
  (30 files) as `4934e6b8d6464b486ab8929372bf60bd7e21b259`. No remote set,
  nothing pushed — the public repo
  https://github.com/leoohya/longtail-edge was created separately and
  the push happens after its URL is confirmed.
- **Hygiene**: no `CG-` strings, no 32+ char tokens after key-like
  names, no `.env` file (`.env.example` is the `your_key_here`
  placeholder), no long opaque strings in `docs/data.json`. The only
  `x-cg-pro-api-key` occurrences are the header *name* in code/docs.
  `data/live.json` and `data/decision-log.json` stay gitignored; only
  the derived public snapshot `docs/data.json` is committed.

**Still open**

- Push to https://github.com/leoohya/longtail-edge + enable GitHub
  Pages (docs/ folder) — after the repo URL is confirmed.
- Demo video (max 3 min) + submission text + Superteam Earn submit
  (target 14 Dec; user presses submit).

## 2026-12-02 ~08:00–08:30 WIB — submission prep (this session)

**Done**

- **README rewritten for the submission checklist** (requirements
  verified 2 Dec ~07:54 WIB, `~/workspace/long-tail-hackathon/
  REQUIREMENTS.md`): judge-friendly quick start (zero setup → mock
  fixtures), live mode via `.env` key, `.env.example` with placeholder
  only, "How CoinGecko API is used" with the exact six endpoints,
  "How Solana is used" (onchain DEX data, tokenized assets, paper
  trading only), 4 screenshots, "built from 1 Dec 2026 onwards"
  statement (only the trading rule predates — adapted from the Nov
  2026 BTC race bot; screener, backtester, decision log, UI and data
  layer are new), CoinGecko attribution note.
- **Attribution in the UI**: footer now reads "Market data by
  CoinGecko" (linked to coingecko.com) on every view, alongside the
  hackathon credit and the not-financial-advice note.
- **Judge fallback**: a fresh clone has no `data/live.json` and no key,
  and the server previously threw on `/api/pools` in that state.
  `createClient` now falls back to mock fixtures with a console warning
  and the MOCK DATA badge. Verified by moving `live.json` away: status
  reports `mock`, 5 fixture rows serve, warning logged. Restored after.
- **Decision log (experimental)** — `lib/decision-log.js` + `GET
  /api/decisions` + third "Decision log" tab:
  - Records a BUY signal the first time the screener sees it (entry
    price = signal-bar close, 60-bar slide, backtest stats at signal
    time). One open entry per pool.
  - Forward-tracks the outcome over later bars with the same exit
    rules (TP +100 / SL −150 / 5-bar rebound > +80 bps, else `expired`
    after 96 bars). Returns net of the 26 bps round-trip fee, same cost
    model as the engine. Stale entries (pool left the lists) stay open,
    never deleted.
  - `trackEntry` locates the entry by signal-bar timestamp, so the
    1000-bar OHLCV window sliding cannot shift it.
  - 7 new unit tests (`test/decision-log.test.js`): TP, SL, rebound,
    expiry, unrealized tracking, stale handling, fee math. Two test
    expectations were wrong on first write (a −200 bps dip trips the
    stop before any rebound; the 5-bar rebound telescopes to the
    entry bar) — the implementation was right both times, the test
    series was fixed.
  - Verified live: first trending load recorded **9 BUY signals**
    (all open, returns tracking); `/api/decisions` reports counts.
  - Subtlety found while verifying: the signal bar is the latest,
    still-forming 15-minute bar, so its close — and an entry's
    unrealized return — can move until the bar closes (an entry can
    show a non-zero return at "0 bars since signal"). Noted in the
    README decision-log section.
  - Kept separate from the screener path: the update is wrapped in
    try/catch in `getScreener`, so a log failure can never fail a
    screener request. Marked experimental in the UI, README and here.
- **Screenshots** (`scripts/screenshot.mjs`, `npm run screenshots`,
  Playwright headless Chromium, reuses the shared install): 4 honest
  shots of the live dashboard, no page errors, all visually checked:
  `docs/screenshots/1-trending.png` (20 real pools), `2-detail.png`
  (JOB detail: charts, 160 trades, traders, holders),
  `3-new-pools.png` (3 one-bar-old pools, INSUFFICIENT_DATA),
  `4-decision-log.png` (9 open entries).
- **`.env.example`** now holds the placeholder `your_key_here`
  (it was an empty value) and the USE_MOCK comment corrected
  (env var, not config.js). **`.gitignore`** now excludes the
  generated `data/live.json` and `data/decision-log.json`
  (previously only asserted in the README).
- **Tests**: `npm test` 18/18 pass (11 backtest + 7 decision-log).

**Still open**

- Public demo deployment + demo video (planned 10–12 Dec).
- Public GitHub repo for the submission (repo creation is a separate
  step, user-approved).
- Submission text + Superteam Earn submit (target 14 Dec; user
  presses submit).
- Markets-strip values are whatever the API returns for the requested
  ids — JUP/BONK looked far off real-world prices in the checks
  (JUP $0.000169, mcap $168k); the mapping is verified correct, the
  upstream values are the story. Worth one direct re-check before the
  demo video.
- Decision log has only tracked signals since 2 Dec 08:00 WIB, so
  most entries are still open and no win rate can be claimed yet.

## 2026-12-02 ~07:40–08:00 WIB — wired to LIVE CoinGecko data (this session)

**Done**

- **Normalizers validated against REAL responses.** Fetched one live
  response per endpoint (trending_pools, new_pools, OHLCV, top_traders,
  top_holders, markets) via the registered `custom.coingecko` connection
  and compared field names with `lib/coingecko.js`. Three real bugs found
  and fixed:
  1. OHLCV timeframe: only `day`/`hour`/`minute` are valid — the
     scaffold's `minute15` and the helper's `15m` both return HTTP 400.
     15-min bars are now `minute` + `aggregate=15`.
  2. OHLCV list comes back **newest-first**; `normalizeOhlcv` now sorts
     ascending (the backtest would otherwise have run backwards).
  3. `top_traders` / `top_holders` real fields differ completely from
     the doc-mirrored guesses (`trade_count`, `buy_volume_usd`, `pnl_usd`,
     `balance`, `is_contract` do not exist). Real traders:
     `total_buy/sell_count`, `total_buy/sell_usd`, `realized_pnl_usd`,
     `unrealized_pnl_usd`, `token_balance` (usually null);
     `pnlUsd` = realized + unrealized, `holdingUsd` = null. Real holders:
     `rank`, `amount`, `percentage`, `value`, `label`; `balance` =
     `amount`, plus `valueUsd`. Normalizers keep fallbacks for the old
     mock names so stale fixtures still load.
  4. Bonus fix: `quoteSymbol` was hardcoded `SOL` — real pools pair
     against USDC, WBTC, PUMP, NVDAx, TTWO… Now from the included quote
     token (`include=base_token,quote_token`) or the `BASE / QUOTE` name.
  5. `topTraderPnlUsd` was unrounded in the screener (14 decimals) —
     rounded to cents like the net figure.
- **Fixture generator updated** to emit the real trader/holder shapes;
  fixtures regenerated (price paths unchanged — each pool has its own
  seeded RNG and OHLCV is generated before traders — so mock backtests
  are identical: TURBOT +2.5%, PUMPK +1.8%, SOLSURF −13.1%).
- **Live sync helper** `scripts/sync-live.py`: pulls trending + new
  pools (include base+quote token), markets, per-pool 15m OHLCV
  (limit 1000), top traders/holders via the connector surrogate into
  `data/live.json`. Pools/markets every run; OHLCV/traders/holders
  cached 5 min; pools < $5,000 liquidity skipped (screener filters them
  anyway); entries for pools that left the lists pruned; lock file +
  atomic write; **10-way parallel** — a warm sync takes ~1–3s (a
  sequential cold sync took ~85s, warm ~50s: the API answers ~0.7s/call
  and the lists churn ~20 new pools/min). `npm run sync-live`
  / `npm run sync-live-force`.
- **Server serves live by default** (`USE_MOCK` now env-gated, default
  false; `USE_MOCK=true` restores mock). New `LiveFileClient` reads
  `data/live.json` (re-read on mtime change); `LiveClient` (direct key)
  kept for users with their own key. Server re-syncs every 60s in the
  background, never blocking requests; `/api/status` reports
  `liveUpdatedAt`.
- **Short-history pools handled visibly**: screener rows with < 61 bars
  are now `INSUFFICIENT_DATA` rows (signal + bar count, backtest null,
  sorted last) instead of being silently dropped; the detail panel shows
  "needs 61 bars, has N" and `—` for backtest stats. UI is null-safe for
  `backtest: null` (sort keys + table cells + detail stats).
- **Tests**: `npm test` 11/11 still pass.

**Verified live (2026-12-02 ~07:50 WIB)**

- Sync: 40 pools, 123 calls first run, 0 errors; warm runs 3–12 calls.
- Server live mode, all routes HTTP 200: `/api/status` (live,
  `liveUpdatedAt` fresh), `/api/pools?kind=trending` (20 real pools,
  signals BUY 9 / NEUTRAL 10 / INSUFFICIENT_DATA 1; best SICLA +79.4%
  over 85 bars, 4 trades; most pools negative — honest numbers),
  `/api/pools?kind=new` (1 row ≥ $5k liq, `INSUFFICIENT_DATA`, 1 bar),
  `/api/pools/:address` for a real pool (85 ascending bars, BUY signal
  with −361 bps slide, 4 trades, open position, 10 real traders +
  10 real holders, rank-1 holder labelled `LP`), `/api/markets` (BTC
  $59,626, SOL $72.43), homepage + assets 200.
- Mock regression: `USE_MOCK=true` server serves the regenerated
  fixtures (5 trending + 3 new, same backtests as before).
- Boot-sync timing quirk (not a bug): the first background sync takes
  ~37s, so its log line appears after the startup lines; interval ticks
  that land mid-sync correctly report "sync already running" via the
  lock file.

**Still open**

- Public demo deployment, demo video, public GitHub repo, submission
  text — still per RESEARCH.md timeline (submit target 14 Dec; user
  presses submit). (Paper-trade tracker / decision log: DONE this
  session, see above — experimental.)

## 2026-12-02 ~07:10–07:35 WIB — scaffold (this session)

**Done**

- Project skeleton at `~/workspace/long-tail-hackathon/longtail-edge/`:
  zero-dependency Node (built-ins only), runnable with one command
  (`node server.js` / `npm start` → http://127.0.0.1:3000).
- **Data layer** (`lib/coingecko.js`): one interface, two sources.
  Live client (CoinGecko Pro API, `x-cg-pro-api-key`) + mock client
  (`data/fixtures.json`), sharing the same normalizers so the swap is
  the single `USE_MOCK` flag in `config.js`. Endpoints covered:
  `trending_pools`, `new_pools`, `pools/{address}/ohlcv/{timeframe}`,
  `tokens/{address}/top_traders`, `tokens/{address}/top_holders`,
  `/coins/markets`. Live mode has in-memory caching (pools 60s,
  OHLCV/traders/holders 5 min).
- **Fixtures** (`scripts/generate-fixtures.js` → `data/fixtures.json`):
  8 fictional pools (5 trending, 3 new) × 672 15-minute bars (7 days),
  plus top traders, top holders, majors. Deterministic (seeded mulberry32)
  — regenerating reproduces the file exactly. Price paths are random
  walks with front-loaded dip-and-snap-back events, the regime the
  strategy is built for.
- **Backtest engine** (`lib/backtest.js`): faithful port of the BTC 24h
  race dip-bounce bot (`main.ts`): buy all cash on a 60-bar slide <
  −110 bps; sell at +100 bps TP / −150 bps SL / 5-bar rebound > +80 bps;
  13 bps fee per side; $1,000 start. Pure and deterministic; returns
  trades, equity curve, and stats (PnL, win rate, max DD, profit
  factor, open position) plus a live `BUY / WATCH / NEUTRAL` signal.
- **Tests** (`test/backtest.test.js`): 11/11 pass — dip→winning trade,
  flat→no trades, stop-loss, take-profit, determinism, insufficient
  data, fee effect, equity-curve shape.
- **UI** (`public/`): dark dashboard — markets strip, Trending/New
  tabs, min-liquidity filter, sort (PnL / win rate / DD / liquidity /
  volume), screener table with signal badge + backtest columns, and a
  detail panel per pool (price chart + equity curve on canvas, trade
  list, top traders, top-holder concentration bars). Source badge
  (MOCK DATA / LIVE) and deadline countdown in the header.
- **Server smoke-tested end-to-end** (mock mode): `/api/status`,
  `/api/pools?kind=trending|new`, `/api/pools/:address`,
  `/api/markets`, homepage + assets all HTTP 200. Screener results on
  mock data are a believable mix: best TURBOT +2.5% (win 46%, DD 5.2%),
  PUMPK +1.8%; worst SOLSURF −13.1% (win 37.5%); top-10 holder
  concentration 25–34%.

**Bugs found and fixed during this session**

- Fixture top-10 holder % was 100× too small (fraction vs percent
  mix-up in the generator) — fixed, now 25–34%.
- First fixture version had linear slides + 70% rebounds, so every
  backtest was negative (−7%…−17%) — the strategy buys mid-slide and
  the rebound never recovered. Reworked to front-loaded flash dips
  with 90–120% snap-backs + per-pool drift bias; results now mixed
  and plausible.
- `node --test test/` mis-resolves the directory on Node 24 — test
  script points at the file directly.
- One test expectation was wrong (breakeven trade asserted as a win);
  the engine was right, the test series was strengthened instead.

**Resolved 2026-12-02 ~07:40 WIB (see session above)**

- ~~Analyst API key~~ — connected as `custom.coingecko`, verified working;
  live data flows through `scripts/sync-live.py`, no raw key in the repo.
- ~~Unverified field names~~ — `top_traders` / `top_holders` / OHLCV
  shapes all verified against real responses; three mismatches fixed.
- ~~Live-data validation~~ — done: 20 real trending pools backtested,
  signals live, new pools show `INSUFFICIENT_DATA` with bar counts.

**Not yet built (per RESEARCH.md timeline)**

- Public demo deployment + demo video (planned 10–12 Dec).
- GitHub repo (public) for the submission.
- Submission text + Superteam Earn submit (target 14 Dec; user presses
  submit; detailed requirements now verified — see REQUIREMENTS.md).
- (Paper-trade tracker / decision log: DONE 2 Dec ~08:00 WIB, see the
  session above — experimental.)
