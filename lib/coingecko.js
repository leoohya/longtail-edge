// LongTail Edge — CoinGecko data layer.
//
// One interface, two sources:
//   - live: CoinGecko Pro API (needs COINGECKO_API_KEY + USE_MOCK=false)
//   - mock: data/fixtures.json (deterministic, same raw shapes as live)
//
// Both sources return the SAME normalized shapes, so the server and UI
// never care which source is active. The swap is the single USE_MOCK flag
// in config.js.
//
// Normalized shapes:
//   Pool:      { poolAddress, tokenAddress, name, baseSymbol, quoteSymbol,
//                priceUsd, change1hPct, change24hPct, fdvUsd, marketCapUsd,
//                liquidityUsd, volume1hUsd, volume24hUsd, txns24h {buys,
//                sells}, createdAt, dex, kind }
//   OhlcvBar:  { t (ms), o, h, l, c, v }
//   Trader:    { address, trades, buyUsd, sellUsd, totalUsd, pnlUsd,
//                holdingUsd (null when the API gives no USD holding),
//                firstTradeAt, lastTradeAt }
//   Holder:    { address, balance, pct, isContract, valueUsd, rank, label }
//   Market:    { id, symbol, name, price, marketCap, volume24h, change24hPct }
//
// Raw shapes — VERIFIED against live CoinGecko Pro API responses
// 2026-12-02 07:40 WIB (Analyst plan, pro-api.coingecko.com):
//   - pools: JSON:API { data: [ { attributes: { address, name,
//     base_token_price_usd, fdv_usd, market_cap_usd,
//     price_change_percentage: {m5,m15,m30,h1,h6,h24},
//     transactions: {m5..h24: {buys, sells, buyers, sellers,
//     unique_traders}}, volume_usd: {m5..h24}, reserve_in_usd,
//     pool_created_at } } ], included: [ tokens ] } — included is only
//     populated when `include=base_token,quote_token` is requested.
//   - ohlcv: { data: { attributes: { ohlcv_list: [[ts, o, h, l, c, v]] } } }
//     — list comes back NEWEST-FIRST; normalizeOhlcv sorts ascending.
//     Valid timeframe values are `day` / `hour` / `minute` — NOT `minute15`
//     or `15m` (both 400). 15-minute bars = timeframe `minute`,
//     aggregate=15.
//   - top_traders: { data: { attributes: { traders: [ { address,
//     realized_pnl_usd, unrealized_pnl_usd, token_balance,
//     average_buy_price_usd, average_sell_price_usd,
//     total_buy_count, total_sell_count, total_buy_token_amount,
//     total_sell_token_amount, total_buy_usd, total_sell_usd,
//     explorer_url } ] } } }
//   - top_holders: { data: { attributes: { last_updated_at, holders:
//     [ { rank, address, label, amount, percentage, value } ] } } }
//   - markets: plain array of coin objects.
// NOTE: the first scaffold version mirrored these shapes from the docs
// and got top_traders/top_holders wrong (trade_count, buy_volume_usd,
// balance, is_contract do not exist in the real responses). Fixed here
// 2026-12-02 after inspecting real responses; the fixture generator now
// emits the real shapes too. Normalizers keep fallbacks for the old
// mock field names so stale fixtures still load.

import { readFileSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { COINGECKO_BASE_URL, COINGECKO_API_KEY, CACHE_TTL } from '../config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// --- normalizers: raw CoinGecko -> app shapes --------------------------------

export function normalizePool(raw, included = [], kind = 'trending') {
  const a = raw.attributes || {};
  const tokenId = raw.relationships?.base_token?.data?.id;
  const token = included.find((t) => t.id === tokenId);
  const tAttr = token?.attributes || {};
  // Quote symbol: from the included quote token when present, else from
  // the pool name ("BASE / QUOTE"). Never hardcode SOL — real pools pair
  // against USDC, WBTC, etc. too.
  const quoteId = raw.relationships?.quote_token?.data?.id;
  const quoteToken = included.find((t) => t.id === quoteId);
  const nameParts = (a.name || '').split(' / ');
  return {
    poolAddress: a.address,
    tokenAddress: tAttr.address || (tokenId || '').replace('solana_', ''),
    name: a.name || tAttr.symbol || 'Unknown',
    baseSymbol: tAttr.symbol || nameParts[0] || '?',
    quoteSymbol: quoteToken?.attributes?.symbol || nameParts[1] || 'SOL',
    priceUsd: num(a.base_token_price_usd),
    change1hPct: num(a.price_change_percentage?.h1),
    change24hPct: num(a.price_change_percentage?.h24),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    liquidityUsd: num(a.reserve_in_usd),
    volume1hUsd: num(a.volume_usd?.h1),
    volume24hUsd: num(a.volume_usd?.h24),
    txns24h: {
      buys: num(a.transactions?.h24?.buys),
      sells: num(a.transactions?.h24?.sells),
    },
    createdAt: a.pool_created_at || null,
    dex: raw.relationships?.dex?.data?.id || 'unknown',
    kind,
  };
}

export function normalizeOhlcv(raw) {
  const list = raw?.data?.attributes?.ohlcv_list || [];
  // Live returns newest-first; the backtest needs oldest-first.
  return list
    .map(([ts, o, h, l, c, v]) => ({
      t: ts * 1000,
      o: num(o),
      h: num(h),
      l: num(l),
      c: num(c),
      v: num(v),
    }))
    .sort((a, b) => a.t - b.t);
}

export function normalizeTraders(raw) {
  const list = raw?.data?.attributes?.traders || [];
  return list.map((t) => {
    // Real fields (verified live 2026-12-02); fallbacks are the old
    // doc-mirrored names the first scaffold used.
    const buyUsd = num(t.total_buy_usd ?? t.buy_volume_usd);
    const sellUsd = num(t.total_sell_usd ?? t.sell_volume_usd);
    const realized = num(t.realized_pnl_usd);
    const unrealized = num(t.unrealized_pnl_usd);
    return {
      address: t.address,
      trades: num((t.total_buy_count ?? 0) + (t.total_sell_count ?? 0) || t.trade_count),
      buyUsd,
      sellUsd,
      totalUsd: buyUsd + sellUsd || num(t.total_volume_usd),
      // Realized PnL + unrealized when present; token_balance is a token
      // amount (often null) and is not converted to USD here.
      pnlUsd: num(t.pnl_usd ?? realized + unrealized),
      holdingUsd: t.holding_usd != null ? num(t.holding_usd) : null,
      firstTradeAt: t.first_trade_at || null,
      lastTradeAt: t.last_trade_at || null,
    };
  });
}

export function normalizeHolders(raw) {
  const list = raw?.data?.attributes?.holders || [];
  return list.map((h) => ({
    address: h.address,
    balance: num(h.amount ?? h.balance),
    pct: num(h.percentage),
    // The real response has no is_contract flag; label is usually null.
    isContract: Boolean(h.is_contract),
    valueUsd: num(h.value),
    rank: num(h.rank),
    label: h.label || null,
  }));
}

export function normalizeMarket(raw) {
  return {
    id: raw.id,
    symbol: (raw.symbol || '').toUpperCase(),
    name: raw.name,
    price: num(raw.current_price),
    marketCap: num(raw.market_cap),
    volume24h: num(raw.total_volume),
    change24hPct: num(raw.price_change_percentage_24h),
  };
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

// --- live client (direct API key; used when COINGECKO_API_KEY is set) --------
// The default live path is LiveFileClient below, fed by scripts/sync-live.py
// through the registered custom.coingecko connection — the raw key never
// touches this process. LiveClient stays for users who hold their own key.

class LiveClient {
  constructor(apiKey) {
    this.apiKey = apiKey;
    this.cache = new Map();
  }

  async fetchJson(path, params = {}) {
    const url = new URL(COINGECKO_BASE_URL + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const cached = this.cache.get(url.href);
    if (cached && Date.now() - cached.at < cached.ttl) return cached.data;
    const res = await fetch(url, { headers: { 'x-cg-pro-api-key': this.apiKey } });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`CoinGecko ${res.status} on ${path}: ${body.slice(0, 200)}`);
    }
    const data = await res.json();
    const ttl = path.includes('ohlcv') || path.includes('top_') ? CACHE_TTL.ohlcv : CACHE_TTL.pools;
    this.cache.set(url.href, { data, at: Date.now(), ttl });
    return data;
  }

  async listPools(kind) {
    const path =
      kind === 'new'
        ? '/onchain/networks/solana/new_pools'
        : '/onchain/networks/solana/trending_pools';
    const raw = await this.fetchJson(path, { include: 'base_token,quote_token', page: 1 });
    return (raw.data || []).map((p) => normalizePool(p, raw.included || [], kind));
  }

  // The API only accepts timeframe `day` / `hour` / `minute` (verified:
  // `minute15` and `15m` both 400). The app's `minute15` label maps to
  // timeframe `minute` with aggregate 15.
  async getOhlcv(poolAddress, timeframe = 'minute15') {
    const segment = timeframe === 'minute15' ? 'minute' : timeframe;
    const aggregate = timeframe === 'minute15' ? 15 : 1;
    const raw = await this.fetchJson(
      `/onchain/networks/solana/pools/${poolAddress}/ohlcv/${segment}`,
      { aggregate, limit: 1000, currency: 'usd' },
    );
    return normalizeOhlcv(raw);
  }

  async getTopTraders(tokenAddress) {
    const raw = await this.fetchJson(`/onchain/networks/solana/tokens/${tokenAddress}/top_traders`);
    return normalizeTraders(raw);
  }

  async getTopHolders(tokenAddress) {
    const raw = await this.fetchJson(`/onchain/networks/solana/tokens/${tokenAddress}/top_holders`);
    return normalizeHolders(raw);
  }

  async getMarkets() {
    const raw = await this.fetchJson('/coins/markets', {
      vs_currency: 'usd',
      ids: 'solana,bitcoin,ethereum,bonk,jupiter-exchange-solana,dogwifcoin',
      order: 'market_cap_desc',
      price_change_percentage: '24h',
    });
    return (raw || []).map(normalizeMarket);
  }
}

// --- mock client (same interface, reads fixtures.json) -------------------------

class MockClient {
  constructor() {
    this.fixtures = JSON.parse(readFileSync(join(__dirname, '..', 'data', 'fixtures.json'), 'utf8'));
  }

  async listPools(kind) {
    const raw = kind === 'new' ? this.fixtures.new_pools : this.fixtures.trending_pools;
    return raw.data.map((p) => normalizePool(p, raw.included, kind));
  }

  async getOhlcv(poolAddress) {
    const raw = this.fixtures.ohlcv[poolAddress];
    if (!raw) return [];
    return normalizeOhlcv(raw);
  }

  async getTopTraders(tokenAddress) {
    const raw = this.fixtures.top_traders[tokenAddress];
    return raw ? normalizeTraders(raw) : [];
  }

  async getTopHolders(tokenAddress) {
    const raw = this.fixtures.top_holders[tokenAddress];
    return raw ? normalizeHolders(raw) : [];
  }

  async getMarkets() {
    return this.fixtures.markets.map(normalizeMarket);
  }
}

// --- live file client (default live path) --------------------------------------
// Reads data/live.json, written by scripts/sync-live.py through the
// registered custom.coingecko connection. The raw API key never touches
// this process. The file is re-read whenever its mtime changes, so the
// server picks up each sync without a restart.
class LiveFileClient {
  constructor() {
    this.file = join(__dirname, '..', 'data', 'live.json');
    this.snapshot = null;
    this.mtimeMs = 0;
  }

  _load() {
    let stat;
    try {
      stat = statSync(this.file);
    } catch {
      throw new Error(
        'Live mode needs data/live.json — run `npm run sync-live` (or start the server, which syncs on boot) and retry.',
      );
    }
    if (!this.snapshot || stat.mtimeMs !== this.mtimeMs) {
      this.snapshot = JSON.parse(readFileSync(this.file, 'utf8'));
      this.mtimeMs = stat.mtimeMs;
    }
    return this.snapshot;
  }

  updatedAt() {
    try {
      return this._load().meta?.updatedAt || null;
    } catch {
      return null;
    }
  }

  async listPools(kind) {
    const snap = this._load();
    const raw = kind === 'new' ? snap.new_pools : snap.trending_pools;
    if (!raw) return [];
    return (raw.data || []).map((p) => normalizePool(p, raw.included || [], kind));
  }

  async getOhlcv(poolAddress) {
    const snap = this._load();
    const entry = snap.ohlcv?.[poolAddress];
    if (!entry) return [];
    return normalizeOhlcv(entry.raw);
  }

  async getTopTraders(tokenAddress) {
    const snap = this._load();
    const entry = snap.top_traders?.[tokenAddress];
    return entry ? normalizeTraders(entry.raw) : [];
  }

  async getTopHolders(tokenAddress) {
    const snap = this._load();
    const entry = snap.top_holders?.[tokenAddress];
    return entry ? normalizeHolders(entry.raw) : [];
  }

  async getMarkets() {
    const snap = this._load();
    return (snap.markets || []).map(normalizeMarket);
  }
}

// --- factory -------------------------------------------------------------------

export function createClient({ useMock, apiKey = COINGECKO_API_KEY } = {}) {
  if (useMock) return { source: 'mock', client: new MockClient() };
  // Direct API key (user's own key) still works; without one the app uses
  // the file synced by scripts/sync-live.py via the registered connection.
  if (apiKey) return { source: 'live', client: new LiveClient(apiKey) };
  // No key and no synced file (e.g. a fresh clone): fall back to the mock
  // fixtures so the app still runs end to end. The header badge says
  // MOCK DATA and the README explains how to switch to live.
  const liveFile = join(__dirname, '..', 'data', 'live.json');
  if (!existsSync(liveFile)) {
    console.warn(
      '[longtail-edge] data/live.json not found and no COINGECKO_API_KEY set — serving mock fixtures. See README "Going live".',
    );
    return { source: 'mock', client: new MockClient() };
  }
  return { source: 'live', client: new LiveFileClient() };
}
