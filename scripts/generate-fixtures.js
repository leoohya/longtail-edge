// LongTail Edge — fixture generator.
//
// Produces data/fixtures.json: deterministic mock data that mirrors the
// real CoinGecko Pro API response shapes (JSON:API for onchain endpoints,
// plain arrays for /coins/markets) so the app can be developed and demoed
// end-to-end before the Analyst API key arrives.
//
// Run: `node scripts/generate-fixtures.js`
// The generator is seeded (mulberry32), so re-running it reproduces the
// exact same file — backtests stay comparable across rebuilds.
//
// Price paths are random walks with injected dip-and-snap-back events
// (a sharp -3..-8% slide over ~4h, then a +2..+4% rebound over ~2h) — the
// exact regime the dip-bounce strategy is built to catch — so every pool
// has a meaningful backtest instead of a flat line.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '..', 'data', 'fixtures.json');

const BAR_MS = 15 * 60 * 1000; // 15-minute bars
const NUM_BARS = 672; // 7 days of 15m bars
const END = Date.now();

// --- seeded PRNG (mulberry32) ----------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fakeAddress(rng) {
  const chars = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let s = '';
  for (let i = 0; i < 44; i++) s += chars[Math.floor(rng() * chars.length)];
  return s;
}

function round(n, d = 2) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

// Weights summing to 1, front-loaded: ~50% on bar 0, ~25% on bar 1,
// the rest spread evenly. `rng` is only used to jitter the split.
function frontLoadedWeights(n, rng) {
  const w = new Array(n).fill(0);
  if (n === 1) return [1];
  const first = 0.45 + rng() * 0.15;
  const second = 0.2 + rng() * 0.1;
  w[0] = first;
  w[1] = second;
  const rest = (1 - first - second) / (n - 2);
  for (let i = 2; i < n; i++) w[i] = rest;
  return w;
}

// --- price path: chop + injected dip/snap-back events ------------------------
function generateOhlcv(rng, startPrice) {
  const bars = [];
  let price = startPrice;
  let t = END - NUM_BARS * BAR_MS;
  // Dip events: start bar -> depth (fraction) -> slide bars -> rebound bars.
  // Slides are FRONT-LOADED (flash drop: ~50% of the depth in the first
  // bar, ~25% in the second) like real long-tail dumps, so the -110 bps
  // entry trigger fires near the bottom, not mid-slide. Rebounds recover
  // 90-120% of the depth, also front-loaded. A per-pool drift bias makes
  // backtests differ across pools instead of all looking alike.
  const events = [];
  const poolDrift = (rng() - 0.5) * 0.0004; // +/- ~13% over the week
  let nextEvent = 80 + Math.floor(rng() * 60);
  while (nextEvent < NUM_BARS - 40) {
    const slideBars = 8 + Math.floor(rng() * 8); // ~2-4h slide window
    const reboundBars = 6 + Math.floor(rng() * 6);
    const slideWeights = frontLoadedWeights(slideBars, rng);
    const reboundWeights = frontLoadedWeights(reboundBars, rng);
    events.push({
      start: nextEvent,
      depth: 0.03 + rng() * 0.05, // -3%..-8% slide
      slideBars,
      reboundBars,
      slideWeights,
      reboundWeights,
      recovery: 0.9 + rng() * 0.3, // rebound recovers 90-120% of the slide
    });
    nextEvent += 120 + Math.floor(rng() * 120);
  }

  for (let i = 0; i < NUM_BARS; i++) {
    // Base chop: small mean-reverting noise + pool drift bias.
    let drift = (rng() - 0.5) * 0.006 + poolDrift;
    // Dip events override the drift.
    for (const ev of events) {
      if (i >= ev.start && i < ev.start + ev.slideBars) {
        drift = -ev.depth * ev.slideWeights[i - ev.start] + (rng() - 0.5) * 0.004;
      } else if (i >= ev.start + ev.slideBars && i < ev.start + ev.slideBars + ev.reboundBars) {
        drift = ev.depth * ev.recovery * ev.reboundWeights[i - ev.start - ev.slideBars] + (rng() - 0.5) * 0.004;
      }
    }
    const open = price;
    price = Math.max(price * (1 + drift), startPrice * 0.05);
    const high = Math.max(open, price) * (1 + rng() * 0.003);
    const low = Math.min(open, price) * (1 - rng() * 0.003);
    const volume = round(200 + rng() * 8000 + Math.abs(drift) * 500_000, 2);
    bars.push([Math.floor(t / 1000), round(open, 8), round(high, 8), round(low, 8), round(price, 8), volume]);
    t += BAR_MS;
  }
  return bars;
}

// --- pools ------------------------------------------------------------------
const POOL_DEFS = [
  // trending
  { symbol: 'MOONPUP', name: 'MoonPup', startPrice: 0.0042, kind: 'trending', liq: 182_400, fdv: 4_200_000, ageDays: 12, vol24: 96_300 },
  { symbol: 'NEONNEKO', name: 'Neon Neko', startPrice: 0.0118, kind: 'trending', liq: 96_700, fdv: 1_180_000, ageDays: 9, vol24: 54_800 },
  { symbol: 'TURBOT', name: 'Turbo Turtle', startPrice: 0.00087, kind: 'trending', liq: 61_200, fdv: 870_000, ageDays: 21, vol24: 38_100 },
  { symbol: 'SOLSURF', name: 'Sol Surfer', startPrice: 0.027, kind: 'trending', liq: 244_000, fdv: 2_700_000, ageDays: 6, vol24: 121_500 },
  { symbol: 'PUMPK', name: 'Pump King', startPrice: 0.0016, kind: 'trending', liq: 43_900, fdv: 640_000, ageDays: 15, vol24: 27_400 },
  // new
  { symbol: 'MANGOM', name: 'Mango Moon', startPrice: 0.0063, kind: 'new', liq: 28_300, fdv: 630_000, ageDays: 1.4, vol24: 41_200 },
  { symbol: 'DEGD', name: 'Degen Duck', startPrice: 0.0021, kind: 'new', liq: 17_800, fdv: 210_000, ageDays: 0.8, vol24: 33_900 },
  { symbol: 'SOLSAIL', name: 'Sol Sail', startPrice: 0.0094, kind: 'new', liq: 52_100, fdv: 940_000, ageDays: 2.2, vol24: 58_700 },
];

function buildPool(def, seed) {
  const rng = mulberry32(seed);
  const poolAddress = fakeAddress(rng);
  const tokenAddress = fakeAddress(rng);
  const ohlcv = generateOhlcv(rng, def.startPrice);
  const lastClose = ohlcv[ohlcv.length - 1][4];
  const firstClose = ohlcv[0][4];
  const change24h = ((ohlcv[ohlcv.length - 1][4] / ohlcv[ohlcv.length - 97][4] - 1) * 100);
  const change1h = ((lastClose / ohlcv[ohlcv.length - 5][4] - 1) * 100);
  const buys24 = 400 + Math.floor(rng() * 2400);
  const sells24 = Math.floor(buys24 * (0.7 + rng() * 0.5));

  // Raw CoinGecko JSON:API pool object (shape of
  // GET /onchain/networks/solana/{trending_pools,new_pools,pools}).
  const pool = {
    id: `solana_${poolAddress}`,
    type: 'pool',
    attributes: {
      address: poolAddress,
      name: `${def.symbol} / SOL`,
      base_token_price_usd: String(lastClose),
      quote_token_price_usd: '195.42',
      pool_created_at: new Date(END - def.ageDays * 86400_000).toISOString(),
      fdv_usd: String(def.fdv),
      market_cap_usd: String(round(def.fdv * (0.82 + rng() * 0.15))),
      price_change_percentage: { h1: String(round(change1h, 2)), h24: String(round(change24h, 2)) },
      transactions: {
        h1: { buys: Math.floor(buys24 / 24), sells: Math.floor(sells24 / 24), buyers: Math.floor(buys24 / 30), sellers: Math.floor(sells24 / 30) },
        h24: { buys: buys24, sells: sells24, buyers: Math.floor(buys24 / 1.6), sellers: Math.floor(sells24 / 1.6) },
      },
      volume_usd: { h1: String(round(def.vol24 / 24, 2)), h24: String(def.vol24) },
      reserve_in_usd: String(def.liq),
    },
    relationships: {
      base_token: { data: { id: `solana_${tokenAddress}`, type: 'token' } },
      quote_token: { data: { id: 'solana_So11111111111111111111111111111111111111112', type: 'token' } },
      dex: { data: { id: 'raydium', type: 'dex' } },
    },
  };
  const token = {
    id: `solana_${tokenAddress}`,
    type: 'token',
    attributes: {
      address: tokenAddress,
      name: def.name,
      symbol: def.symbol,
      decimals: 6,
      total_supply: String(Math.floor(def.fdv / def.startPrice)),
      image_url: null,
      coingecko_coin_id: null,
    },
  };

  // Top traders — REAL shape of GET
  // /onchain/networks/solana/tokens/{address}/top_traders (verified live
  // 2026-12-02). token_balance is a token amount, usually null in the
  // response; the normalizer leaves holdingUsd null for it.
  const traders = [];
  for (let i = 0; i < 10; i++) {
    const buy = round(500 + rng() * 40_000, 2);
    const sell = round(buy * (0.5 + rng() * 0.9), 2);
    const realized = round((rng() - 0.35) * buy * 0.4, 2);
    const buyCount = 3 + Math.floor(rng() * 120);
    traders.push({
      address: fakeAddress(rng),
      realized_pnl_usd: String(realized),
      unrealized_pnl_usd: null,
      token_balance: null,
      average_buy_price_usd: String(round(buy / (buyCount * 1000), 8)),
      average_sell_price_usd: String(round(sell / (buyCount * 1000), 8)),
      total_buy_count: buyCount,
      total_sell_count: Math.floor(buyCount * (0.5 + rng() * 0.8)),
      total_buy_token_amount: String(round(buyCount * 1000, 2)),
      total_sell_token_amount: String(round(buyCount * 800, 2)),
      total_buy_usd: String(buy),
      total_sell_usd: String(sell),
      explorer_url: null,
    });
  }
  traders.sort((a, b) => Number(b.total_buy_usd) + Number(b.total_sell_usd) - (Number(a.total_buy_usd) + Number(a.total_sell_usd)));

  // Top holders — REAL shape of GET
  // /onchain/networks/solana/tokens/{address}/top_holders (verified live
  // 2026-12-02). Percentages are in PERCENT units (e.g. 12.5 = 12.5%).
  const holders = [];
  let remainingPct = 32 + rng() * 18; // top-10 concentration 32-50%
  for (let i = 0; i < 10; i++) {
    const pct = i === 0 ? round(remainingPct * (0.3 + rng() * 0.2), 2) : round(remainingPct * (0.04 + rng() * 0.1), 2);
    remainingPct -= pct;
    holders.push({
      rank: i + 1,
      address: fakeAddress(rng),
      label: null,
      amount: String(round((pct / 100) * (def.fdv / def.startPrice))),
      percentage: String(pct),
      value: String(round((pct / 100) * def.fdv, 2)),
    });
  }

  return { pool, token, ohlcv, traders, holders, lastClose, firstClose, change24h };
}

const trending = { data: [], included: [] };
const newPools = { data: [], included: [] };
const ohlcv = {};
const topTraders = {};
const topHolders = {};

POOL_DEFS.forEach((def, i) => {
  const built = buildPool(def, 1000 + i * 77);
  const list = def.kind === 'trending' ? trending : newPools;
  list.data.push(built.pool);
  list.included.push(built.token);
  ohlcv[built.pool.attributes.address] = {
    data: {
      id: `solana_${built.pool.attributes.address}`,
      type: 'ohlcv',
      attributes: { ohlcv_list: built.ohlcv },
    },
  };
  const tokenId = built.token.attributes.address;
  topTraders[tokenId] = {
    data: {
      id: `solana_${tokenId}`,
      type: 'token_top_traders',
      attributes: { traders: built.traders },
    },
  };
  topHolders[tokenId] = {
    data: {
      id: `solana_${tokenId}`,
      type: 'token_top_holders',
      attributes: { holders: built.holders },
    },
  };
});

// /coins/markets shape (plain array).
const markets = [
  { id: 'solana', symbol: 'sol', name: 'Solana', image: '', current_price: 195.42, market_cap: 101_400_000_000, market_cap_rank: 5, total_volume: 4_120_000_000, price_change_percentage_24h: 2.31, circulating_supply: 519_000_000, ath: 294.33 },
  { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', image: '', current_price: 97_850, market_cap: 1_940_000_000_000, market_cap_rank: 1, total_volume: 38_400_000_000, price_change_percentage_24h: 0.84, circulating_supply: 19_820_000, ath: 126_080 },
  { id: 'ethereum', symbol: 'eth', name: 'Ethereum', image: '', current_price: 3_412, market_cap: 411_000_000_000, market_cap_rank: 2, total_volume: 21_700_000_000, price_change_percentage_24h: -0.62, circulating_supply: 120_400_000, ath: 4_878 },
  { id: 'bonk', symbol: 'bonk', name: 'Bonk', image: '', current_price: 0.00001842, market_cap: 1_430_000_000, market_cap_rank: 58, total_volume: 312_000_000, price_change_percentage_24h: 4.17, circulating_supply: 77_600_000_000_000, ath: 0.000058 },
  { id: 'jupiter', symbol: 'jup', name: 'Jupiter', image: '', current_price: 0.412, market_cap: 1_180_000_000, market_cap_rank: 71, total_volume: 96_000_000, price_change_percentage_24h: -1.2, circulating_supply: 2_860_000_000, ath: 2.04 },
  { id: 'dogwifcoin', symbol: 'wif', name: 'dogwifhat', image: '', current_price: 0.94, market_cap: 940_000_000, market_cap_rank: 88, total_volume: 188_000_000, price_change_percentage_24h: 3.05, circulating_supply: 998_900_000, ath: 4.85 },
];

const fixtures = {
  meta: {
    generatedAt: new Date().toISOString(),
    note: 'MOCK DATA — deterministic fixtures mirroring CoinGecko Pro API response shapes. Not real market data.',
    pools: POOL_DEFS.length,
    barsPerPool: NUM_BARS,
    timeframe: '15m',
  },
  trending_pools: trending,
  new_pools: newPools,
  ohlcv,
  top_traders: topTraders,
  top_holders: topHolders,
  markets,
};

writeFileSync(OUT, JSON.stringify(fixtures, null, 2) + '\n');
console.log(`wrote ${OUT} (${POOL_DEFS.length} pools, ${NUM_BARS} bars each)`);
