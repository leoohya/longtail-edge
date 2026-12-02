# LongTail Edge

**Solana long-tail token screener where every signal ships with its backtest.**

Entry for the **Long Tail hackathon** (CoinGecko API × Superteam) — **Trading Tools** track.
Build window 1–15 Dec 2026 · submissions due **15 Dec 2026 23:59 UTC** · results 22 Dec 2026.

Built from scratch starting **2 Dec 2026** for this hackathon. The only
pre-existing piece is the trading rule itself: the dip-bounce
mean-reversion logic is adapted from the author's BTC 24h race bot
(Nov 2026, `~/workspace/makefun/btc-race-24h-20261201-0200/main.ts`).
Everything else — the screener, the backtester, the decision log, the
dashboard UI, the CoinGecko data layer — was written 2 Dec 2026 onwards
for this entry.

## Screenshots

Live dashboard, 2 Dec 2026 (real CoinGecko data, not mockups):

![Trending screener](docs/screenshots/1-trending.png)
*Trending pools — 20 real Solana pools with live signals and backtests.*

![Pool detail](docs/screenshots/2-detail.png)
*Pool detail (JOB / SOL) — price chart, backtest equity curve, trades, top traders, holder concentration.*

![New pools](docs/screenshots/3-new-pools.png)
*New pools — three 1-bar-old pools, honestly shown as INSUFFICIENT_DATA (the 60-bar dip rule needs 61 bars).*

![Decision log](docs/screenshots/4-decision-log.png)
*Decision log — 9 BUY signals recorded with their evidence at signal time and forward-tracked outcomes.*

## What it does

1. **Screens** Solana DEX pools (trending + new) from CoinGecko onchain data:
   price, 24h change, liquidity, FDV, 24h volume, holder concentration
   (top-10 holders %), and top-trader activity.
2. **Runs the dip-bounce mean-reversion strategy** on each pool's OHLCV
   history and **shows the evidence next to the signal**: backtest PnL,
   win rate, max drawdown, trade count, profit factor — plus the equity
   curve and the trade list. A signal without numbers is just an opinion.
3. **Logs every BUY signal** in a decision log (experimental, see below)
   and tracks its outcome forward with the same exit rules — so the
   signals can be checked instead of trusted.

## Quick start (for a judge — zero setup)

Prerequisites: **Node 20+**. No dependencies, no build step, no install.

```bash
git clone <repo-url> longtail-edge
cd longtail-edge
node server.js            # or: npm start
# -> http://127.0.0.1:3000
```

With no API key set, the app serves the **deterministic mock fixtures**
in `data/fixtures.json` and the header badge says MOCK DATA — the whole
dashboard works end to end, including backtests and the decision log.

```bash
npm test                  # 18 tests (backtest engine + decision log)
npm run fixtures          # regenerate the mock data (deterministic, seeded)
```

## Going live (with your own CoinGecko key)

```bash
cp .env.example .env      # then put your key in COINGECKO_API_KEY
node server.js            # header badge reads LIVE
```

The server then calls the CoinGecko Pro API directly
(`x-cg-pro-api-key` header). `USE_MOCK=true` forces mock fixtures even
when a key is set. Get a free Analyst key for the hackathon via the
Tally form: https://tally.so/r/4arjxO (key emailed to you, valid until
31 Dec 2026).

The author's own setup instead syncs through the registered
`custom.coingecko` connection (`scripts/sync-live.py` → `data/live.json`,
refreshed every 60s; the raw key never touches the repo). That path
needs the author's connection, so judges should use the `.env` path
above. `data/live.json` is gitignored and regenerated on boot.

## How CoinGecko API is used

Base: `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`
(Analyst plan, 500 calls/min). Every screen in the app is driven by
these calls — no other price source exists in the project:

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/trending_pools?include=base_token,quote_token` | Trending tab: pool price, 24h change, liquidity (reserve), FDV, volume, transactions |
| `GET /onchain/networks/solana/new_pools?include=base_token,quote_token` | New-pools tab: pools created minutes ago |
| `GET /onchain/networks/solana/pools/{address}/ohlcv/minute?aggregate=15&limit=1000&currency=usd` | 15-minute bars each backtest runs on (only `day`/`hour`/`minute` are valid timeframes — `minute15`/`15m` return HTTP 400) |
| `GET /onchain/networks/solana/tokens/{address}/top_traders` | Top-trader table: trades, volume, realized + unrealized PnL |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | Holder-concentration bars (top-10 %) |
| `GET /coins/markets?vs_currency=usd&ids=solana,bitcoin,ethereum,bonk,jupiter-exchange-solana,dogwifcoin` | Markets strip (BTC/ETH/SOL/BONK/JUP/WIF) |

Market data by [CoinGecko](https://www.coingecko.com) — attributed in the
dashboard footer on every page, and here. The field shapes above were
verified against real responses on 2 Dec 2026 (see "Verified against
real responses" below); the first scaffold version mirrored them from
the docs and got `top_traders` / `top_holders` wrong.

## How Solana is used

Solana is the asset universe, and all of it comes from onchain data:
every pool is a Solana DEX pool (pump.fun, Raydium, Orca, Meteora…),
every price is a Solana pool price, every trader and holder is a Solana
wallet. The screener also surfaces tokenized assets quoted against
Solana pools (e.g. SI / NVDAx, DCTY / TTWO) through the same endpoints.
No wallet connection, no transactions — this is a data and paper-trading
tool, which the Trading track FAQ explicitly allows ("Paper trading is
fine as well").

## Strategy (dip-bounce mean reversion)

Adapted from the BTC 24h race bot. Bars are **15-minute pool bars**
(the BTC bot used 1-minute bars; bar counts are unchanged, so a "60-bar
dip" is a ~15h slide here):

| Rule | Value |
|---|---|
| Buy (flat only) | last 60 bars fell more than **−110 bps** (log-return sum) |
| Take profit | position up **+100 bps** from fill |
| Stop loss | position down **−150 bps** from fill |
| Rebound exit | last 5 bars rebounded more than **+80 bps** |
| Cost model | **13 bps per side** (~26 bps round trip, as in the BTC bot) |

Live signal states: `BUY` (slide < −110 bps), `WATCH` (slide < −55 bps),
`NEUTRAL`, `INSUFFICIENT_DATA` (< 61 bars). Backtests start from $1,000.

## Decision log (experimental)

The Builder Kit recipe for this track is "screener with a decision
log", so the app has one — third tab in the dashboard,
`GET /api/decisions`, implemented in `lib/decision-log.js`:

- When the screener first sees a **BUY** signal for a pool, an entry is
  opened at that bar's close: entry price, 60-bar slide, and the
  backtest stats computed over the history available at that moment.
- The outcome is tracked forward over later bars with the **same exit
  rules** (TP +100 bps / SL −150 bps / 5-bar rebound > +80 bps), or
  `expired` after 96 bars (~24h). Returns are net of the 26 bps
  round-trip fee. One open entry per pool.
- Paper only: signals, not trades — no orders, no fills, no money.
  The log never deletes an entry; a pool that leaves the lists keeps
  its entry open (marked stale) until it reappears.

One subtlety: the signal bar is the latest, still-forming 15-minute
bar, so its close — and an entry's unrealized return — can move until
the bar closes. That is why an entry can show a non-zero return at
"0 bars since signal".

## Architecture

```
config.js               the switch (USE_MOCK env, default live) + tuning
server.js               zero-dep HTTP server: static UI + /api/* routes;
                        re-syncs live data every 60s in the background;
                        records BUY signals into the decision log
lib/coingecko.js        data layer: live Pro API client (direct key) +
                        LiveFileClient (data/live.json) + mock client
                        (data/fixtures.json), shared normalizers (one
                        place knows raw shapes — verified live 2026-12-02)
lib/backtest.js         dip-bounce engine (pure, deterministic, tested)
lib/decision-log.js     decision log: record BUY signals, forward-track
                        outcomes with the strategy's exit rules
                        (experimental — see above)
lib/fixtures.js         (via scripts/) deterministic mock data generator
data/fixtures.json      8 pools x 672 15m bars + traders/holders/markets
data/live.json          live snapshot written by scripts/sync-live.py
                        (NOT committed — regenerate with npm run sync-live)
scripts/generate-fixtures.js
scripts/sync-live.py    pulls live CoinGecko data via the registered
                        custom.coingecko connection into data/live.json
                        (pools 60s, OHLCV/traders/holders 5-min cache,
                        10-way parallel, lock file, atomic write)
scripts/screenshot.mjs  Playwright screenshots for this README
                        (needs the server running; reuses the shared
                        Playwright install)
public/                 dashboard UI: index.html, app.js, styles.css
test/backtest.test.js    11 engine tests
test/decision-log.test.js  7 decision-log tests
docs/screenshots/       the four screenshots above
```

### API routes (served by server.js)

| Route | What it returns |
|---|---|
| `GET /` | dashboard |
| `GET /api/status` | source (mock/live), track, deadline, strategy params |
| `GET /api/pools?kind=trending\|new` | screener rows: pool + signal + backtest summary + holder/trader stats |
| `GET /api/pools/:address` | full detail: pool, OHLCV bars, backtest (trades + equity curve), top traders, top holders |
| `GET /api/markets` | majors from `/coins/markets` (SOL, BTC, ETH, BONK, JUP, WIF) |
| `GET /api/decisions` | decision log: entries, open/closed counts, wins/losses |

Live mode caches in `scripts/sync-live.py` (pools 60s, OHLCV/traders/
holders 5 min, 10-way parallel) to stay well under the Analyst plan's
500 calls/min — a warm sync is ~1–3s for ~3–12 calls.

## Verified against real responses (2026-12-02)

One real response per endpoint was fetched and compared with the
scaffold's normalizers — three mismatches were found and fixed:

| Endpoint | Finding | Fix |
|---|---|---|
| OHLCV | Only `day`/`hour`/`minute` are valid timeframes — `minute15` and `15m` both return HTTP 400 | 15-min bars = `minute` + `aggregate=15` |
| OHLCV | List comes back **newest-first**; the backtest needs oldest-first | `normalizeOhlcv` sorts ascending by timestamp |
| top_traders | Real fields are `total_buy_count/sell_count`, `total_buy/sell_usd`, `realized_pnl_usd`, `unrealized_pnl_usd`, `token_balance` — the scaffold's `trade_count`, `buy_volume_usd`, `pnl_usd`, `holding_usd` do not exist | Normalizer rewritten to the real fields; `pnlUsd` = realized + unrealized, `holdingUsd` = null (token_balance is a token amount, usually null) |
| top_holders | Real fields are `rank`, `amount`, `percentage`, `value`, `label` — no `balance`, no `is_contract` | Normalizer rewritten; `balance` = `amount`, plus `valueUsd` |
| pools | `quoteSymbol` was hardcoded `SOL` — real pools pair against USDC, WBTC, PUMP, NVDAx… | Quote symbol from the included quote token (`include=base_token,quote_token`) or the `BASE / QUOTE` name |
| pools | `include=base_token` populates `included` with 20 tokens (address, name, symbol, decimals, image) | Used as-is; normalizer falls back to the relationship id when `included` is absent |

The fixture generator now emits the **real** trader/holder shapes, so mock
and live go through identical normalizers.

### Live verification (2026-12-02 ~07:50 WIB, refreshed 08:00 WIB)

Server in live mode, all routes HTTP 200. Trending screener: **20 real
pools** with real backtests (best SICLA +79.4% over 85 bars, 4 trades;
most pools negative — long-tail tokens are brutal, the numbers are
honest). Signals BUY (9), NEUTRAL (10), INSUFFICIENT_DATA (1) all present.
Detail endpoint for a real pool returns 85 ascending 15-min bars, 4
trades, open position, 10 real top traders and 10 real top holders
(rank 1 labelled `LP`). Markets strip shows live prices (BTC $59,626,
SOL $72.43). New-pools tab: only pools ≥ $5,000 liquidity pass the
guardrail (typically 1–3 of 20 — the rest sit at $1–4k), and a 1-bar-old
pool shows as `INSUFFICIENT_DATA` with `bars: 1` and no backtest — the
strategy needs 61 bars, and the UI says so instead of hiding the pool.
Decision log: 9 BUY signals recorded on the first live screener run,
all open, returns tracking (see screenshot 4).

## Mock data — what's real and what isn't

- **Real**: response shapes (now verified against live responses, see
  above), strategy rules, backtest math, UI.
- **Mock**: all prices, pools, traders and holders are invented
  (fictional tokens: MOONPUP, NEONNEKO, TURBOT, SOLSURF, PUMPK, MANGOM,
  DEGD, SOLSAIL). Price paths are seeded random walks with front-loaded
  dip-and-snap-back events — the regime the strategy is built for.
- Backtest results on mock data are **illustrative only** (currently
  mixed: +2.5% best, −13.1% worst across the 8 pools). Real edge can
  only be judged on live data — see "Live verification" above: on real
  pools the strategy is mostly negative so far, with a few strong
  positives.

## Known gaps

- The New-pools tab is usually near-empty: most brand-new pools sit
  below the $5,000 liquidity guardrail and are filtered out (typically
  1–3 of 20 pass). Lowering the guardrail would show more, noisier pools.
- Markets-strip values are whatever the API returns for the requested
  ids (JUP showed $0.000169 and BONK $0.00000213 in the 2 Dec checks —
  far off real-world prices; the field mapping is verified correct, the
  upstream values are the story). Worth one direct re-check before the
  demo video.
- No public demo deployment yet; no demo video yet (planned 10–12 Dec).
- The decision log is experimental: it has only tracked signals since
  2 Dec 08:00 WIB, so most entries are still open and no win rate can
  be claimed yet.

## Disclaimer

Backtests over historical OHLCV are not financial advice and not a
guarantee of future performance. Long-tail Solana tokens are extremely
volatile; most of them go to zero. No real API key is committed in this
repo — see `.env.example` (placeholder only) and `.gitignore`
(`.env`, `data/live.json`, `data/decision-log.json`).
