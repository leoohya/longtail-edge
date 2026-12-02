// LongTail Edge — web dashboard server.
//
// Zero dependencies: Node's built-in http + fs only.
//   node server.js        (or: npm start)
//   -> http://127.0.0.1:3000
//
// Routes:
//   GET /                        dashboard UI (public/index.html)
//   GET /app.js, /styles.css    static assets
//   GET /api/status              { source: 'mock'|'live', track, deadline, ... }
//   GET /api/pools?kind=trending|new
//                                screener rows: pool + live signal + backtest
//                                summary (PnL, win rate, max DD, trades)
//   GET /api/pools/:address      full detail: pool, OHLCV, backtest
//                                (trades + equity curve), top traders,
//                                top holders
//   GET /api/markets             majors from /coins/markets (SOL, BTC, ...)
//   GET /api/decisions          decision log (experimental): BUY signals
//                                recorded with their evidence at signal
//                                time, plus forward-tracked outcomes
//
// In mock mode (USE_MOCK=true) everything comes from data/fixtures.json.
// Live is the default: the server serves data/live.json (synced by
// scripts/sync-live.py via the registered custom.coingecko connection)
// and re-syncs it every 60s in the background.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { USE_MOCK, PORT, HOST, BACKTEST, SCREENER, LIVE_SYNC_INTERVAL_MS } from './config.js';
import { createClient } from './lib/coingecko.js';
import { backtestDipBounce, currentSignal } from './lib/backtest.js';
import { updateDecisions, loadLog } from './lib/decision-log.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(__dirname, 'public');

const { source, client } = createClient({ useMock: USE_MOCK });

// Live mode: keep data/live.json fresh with scripts/sync-live.py (via the
// registered custom.coingecko connection — no raw key in this process).
// The sync is slow on a cold cache (~90s: the API answers ~0.7s/call),
// so it never blocks the server: it runs in the background, the script's
// own lock prevents overlaps, and the server serves whatever live.json
// holds in the meantime (stale beats nothing).
let syncRunning = false;
function runLiveSync(reason) {
  if (source !== 'live' || syncRunning) return;
  syncRunning = true;
  execFile('python3', [join(__dirname, 'scripts', 'sync-live.py')], { timeout: 300_000 }, (err, stdout, stderr) => {
    syncRunning = false;
    if (err) {
      console.error(`[live-sync:${reason}] failed: ${err.message} ${stderr?.toString().slice(0, 200) || ''}`);
    } else {
      console.log(`[live-sync:${reason}] ${stdout.toString().trim()}`);
    }
  });
}
if (source === 'live') {
  runLiveSync('boot');
  setInterval(() => runLiveSync('interval'), LIVE_SYNC_INTERVAL_MS);
}

// Screener cache: recompute at most every 30s (mock data is static anyway,
// live data is rate-limited upstream).
let screenerCache = { at: 0, data: null };
const SCREENER_CACHE_MS = 30_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': MIME['.json'], 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

async function sendFile(res, path) {
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    sendJson(res, 404, { error: 'not found' });
  }
}

// Run the dip-bounce backtest over a pool's OHLCV closes and summarize it
// for the screener table. Pools with < 61 bars are NOT dropped — they are
// returned as INSUFFICIENT_DATA rows (signal + bar count, no backtest),
// so a brand-new pool is visible in the screener instead of vanishing.
// Real new pools typically have 1-4 fifteen-minute bars at first sight.
function summarizePool(bars) {
  const closes = (bars || []).map((b) => b.c);
  const signal = currentSignal(closes, BACKTEST);
  if (!bars || bars.length < SCREENER.minOhlcvBars) {
    return {
      signal: signal.state, // INSUFFICIENT_DATA
      bars: bars ? bars.length : 0,
      slideBps60: null,
      reboundBps5: signal.reboundBps5 === null ? null : Math.round(signal.reboundBps5 * 10) / 10,
      backtest: null,
      openPosition: null,
    };
  }
  const timestamps = bars.map((b) => b.t);
  const bt = backtestDipBounce(closes, BACKTEST, timestamps);
  return {
    signal: signal.state,
    bars: bars.length,
    slideBps60: signal.slideBps60 === null ? null : Math.round(signal.slideBps60 * 10) / 10,
    reboundBps5: signal.reboundBps5 === null ? null : Math.round(signal.reboundBps5 * 10) / 10,
    backtest: {
      bars: bt.bars,
      timeframe: BACKTEST.timeframe,
      ...bt.stats,
    },
    openPosition: bt.openPosition,
  };
}

async function getScreener(kind) {
  const now = Date.now();
  if (screenerCache.data && now - screenerCache.at < SCREENER_CACHE_MS && screenerCache.data.kind === kind) {
    return screenerCache.data.rows;
  }
  const pools = await client.listPools(kind);
  const rows = [];
  const barsByPool = new Map();
  for (const pool of pools) {
    if (pool.liquidityUsd < SCREENER.minLiquidityUsd) continue;
    const bars = await client.getOhlcv(pool.poolAddress, BACKTEST.timeframe);
    barsByPool.set(pool.poolAddress, {
      closes: bars.map((b) => b.c),
      timestamps: bars.map((b) => b.t),
    });
    const summary = summarizePool(bars);
    const holders = await client.getTopHolders(pool.tokenAddress);
    const top10Pct = holders.slice(0, 10).reduce((s, h) => s + h.pct, 0);
    const traders = await client.getTopTraders(pool.tokenAddress);
    const topTrader = traders[0] || null;
    rows.push({
      ...pool,
      top10HoldersPct: Math.round(top10Pct * 100) / 100,
      topTraderNetUsd: topTrader ? Math.round((topTrader.buyUsd - topTrader.sellUsd) * 100) / 100 : null,
      topTraderPnlUsd: topTrader ? Math.round(topTrader.pnlUsd * 100) / 100 : null,
      ...summary,
    });
  }
  // Best backtest first — the screener's job is to surface edge, not noise.
  // INSUFFICIENT_DATA rows (backtest null) sort to the bottom.
  rows.sort(
    (a, b) =>
      (b.backtest?.totalReturnPct ?? -Infinity) - (a.backtest?.totalReturnPct ?? -Infinity),
  );
  // Decision log (experimental): record new BUY signals and advance open
  // entries with the bars just fetched. Never blocks the screener — a log
  // failure must not fail the request.
  try {
    updateDecisions(source, rows, barsByPool);
  } catch (err) {
    console.error(`[decision-log] update failed: ${err.message}`);
  }
  screenerCache = { at: now, data: { kind, rows } };
  return rows;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const path = url.pathname;

    if (path === '/') return sendFile(res, join(PUBLIC, 'index.html'));
    if (path === '/app.js') return sendFile(res, join(PUBLIC, 'app.js'));
    if (path === '/styles.css') return sendFile(res, join(PUBLIC, 'styles.css'));

    if (path === '/api/status') {
      return sendJson(res, 200, {
        source,
        liveUpdatedAt: source === 'live' && typeof client.updatedAt === 'function' ? client.updatedAt() : null,
        track: 'Trading Tools',
        project: 'LongTail Edge',
        hackathon: 'Long Tail — CoinGecko API x Superteam',
        deadlineUtc: '2026-12-15T23:59:00Z',
        backtest: {
          strategy: 'dip-bounce mean reversion',
          timeframe: BACKTEST.timeframe,
          dipLookbackBars: BACKTEST.dipLookbackBars,
          dipThresholdBps: BACKTEST.dipThresholdBps,
          takeProfitBps: BACKTEST.takeProfitBps,
          stopLossBps: BACKTEST.stopLossBps,
          reboundLookbackBars: BACKTEST.reboundLookbackBars,
          reboundThresholdBps: BACKTEST.reboundThresholdBps,
          feeBpsPerSide: BACKTEST.feeBpsPerSide,
        },
        mockNote: source === 'mock' ? 'Mock data from data/fixtures.json — not real market data.' : null,
      });
    }

    if (path === '/api/pools') {
      const kind = url.searchParams.get('kind') === 'new' ? 'new' : 'trending';
      const rows = await getScreener(kind);
      return sendJson(res, 200, { source, kind, count: rows.length, rows });
    }

    const poolMatch = path.match(/^\/api\/pools\/([A-Za-z0-9]+)$/);
    if (poolMatch) {
      const address = poolMatch[1];
      const [trending, fresh] = await Promise.all([client.listPools('trending'), client.listPools('new')]);
      const pool = [...trending, ...fresh].find((p) => p.poolAddress === address);
      if (!pool) return sendJson(res, 404, { error: 'pool not found' });
      const [bars, traders, holders] = await Promise.all([
        client.getOhlcv(address, BACKTEST.timeframe),
        client.getTopTraders(pool.tokenAddress),
        client.getTopHolders(pool.tokenAddress),
      ]);
      const closes = bars.map((b) => b.c);
      const timestamps = bars.map((b) => b.t);
      const bt = backtestDipBounce(closes, BACKTEST, timestamps);
      const signal = currentSignal(closes, BACKTEST);
      return sendJson(res, 200, {
        source,
        pool,
        signal,
        ohlcv: bars,
        backtest: { stats: bt.stats, trades: bt.trades, equityCurve: bt.equityCurve, openPosition: bt.openPosition },
        topTraders: traders,
        topHolders: holders,
        top10HoldersPct: Math.round(holders.slice(0, 10).reduce((s, h) => s + h.pct, 0) * 100) / 100,
      });
    }

    if (path === '/api/markets') {
      const markets = await client.getMarkets();
      return sendJson(res, 200, { source, markets });
    }

    if (path === '/api/decisions') {
      const log = loadLog();
      const open = log.entries.filter((e) => e.status === 'open').length;
      const closed = log.entries.filter((e) => e.status === 'closed');
      const wins = closed.filter((e) => (e.outcome?.returnPctNet ?? 0) > 0).length;
      return sendJson(res, 200, {
        source,
        updatedAt: log.updatedAt,
        count: log.entries.length,
        open,
        closed: closed.length,
        wins,
        losses: closed.length - wins,
        entries: log.entries,
      });
    }

    return sendJson(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: String(err.message || err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`LongTail Edge running at http://${HOST}:${PORT}`);
  console.log(`Data source: ${source}${source === 'mock' ? ' (fixtures — set USE_MOCK=true to use mock; live is the default)' : ' (data/live.json — auto-synced every 60s)'}`);
});
