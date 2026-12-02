// LongTail Edge — configuration.
//
// THE SWITCH: USE_MOCK defaults to false (live). Set the env var
// USE_MOCK=true to run on deterministic fixtures in data/fixtures.json.
// Live mode reads data/live.json, written by scripts/sync-live.py through
// the registered custom.coingecko connection — the raw API key never
// touches this process (no COINGECKO_API_KEY env var needed). Setting
// COINGECKO_API_KEY switches the live client to direct API calls instead
// of the synced file; either way the swap is the same flag.

export const USE_MOCK = process.env.USE_MOCK === 'true';

// CoinGecko Pro API (paid/Analyst plan). Header: x-cg-pro-api-key.
export const COINGECKO_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
export const COINGECKO_API_KEY = process.env.COINGECKO_API_KEY || '';

// Live sync (scripts/sync-live.py): pools + markets every run, OHLCV /
// traders / holders reused while younger than the TTLs in the script
// (300s). The server re-runs the sync on this interval; the script's own
// lock prevents overlapping runs, and a full cold sync takes ~90s because
// the API answers slowly (~0.7s/call) — the server never blocks on it.
export const LIVE_SYNC_INTERVAL_MS = 60_000;
export const LIVE_FILE = 'data/live.json';

// Server
export const PORT = Number(process.env.PORT || 3000);
export const HOST = process.env.HOST || '127.0.0.1';

// Cache TTLs (ms) for live mode — keeps us well under the Analyst plan's
// 500 calls/min while the dashboard stays fresh.
export const CACHE_TTL = {
  pools: 60_000,
  ohlcv: 300_000,
  traders: 300_000,
  holders: 300_000,
  markets: 60_000,
};

// Backtest defaults (mirrors the BTC dip-bounce bot in
// ~/workspace/makefun/btc-race-24h-20261201-0200/main.ts).
// OHLCV timeframe used for pools: 15-minute bars. The bar counts are the
// same as the 1-minute BTC bot, so a "60-bar dip" is a ~15h slide here.
export const BACKTEST = {
  timeframe: 'minute15',
  dipLookbackBars: 60,
  dipThresholdBps: 110,
  reboundLookbackBars: 5,
  reboundThresholdBps: 80,
  takeProfitBps: 100,
  stopLossBps: 150,
  // Round trip costs ~26 bps on the BTC bot (fee + slippage + impact);
  // 13 bps per side. DEX pools are thinner, so this is a conservative floor.
  feeBpsPerSide: 13,
  startingCapitalUsd: 1000,
};

// Screener universe guardrails: skip pools too thin for a backtest to mean
// anything.
export const SCREENER = {
  minLiquidityUsd: 5_000,
  minOhlcvBars: 61, // need dipLookbackBars + 1 closes to evaluate a signal
};
