// LongTail Edge — static export for GitHub Pages.
//
// Builds a self-contained demo under docs/ that runs on a plain static
// host (no server). It reads the freshly synced data/live.json, precomputes
// exactly the screener rows + pool details the server would serve, and
// writes them into docs/data.json. The frontend copies in docs/ are the
// same dashboard code with the /api/* fetches replaced by lookups into
// that bundled snapshot.
//
//   npm run sync-live       # refresh data/live.json first
//   npm run export-static   # -> docs/{index.html, app.js, styles.css, data.json}
//
// Re-run both commands to refresh the snapshot (the page says so: the
// snapshot timestamp is shown in the header). The raw API key never
// touches this export — live.json is derived public market data.

import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BACKTEST, SCREENER } from '../config.js';
import { createClient } from '../lib/coingecko.js';
import { backtestDipBounce, currentSignal } from '../lib/backtest.js';
import { loadLog } from '../lib/decision-log.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DOCS = join(ROOT, 'docs');
const PUBLIC = join(ROOT, 'public');

const wib = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function replaceOnce(str, from, to, label) {
  const count = str.split(from).length - 1;
  if (count !== 1) throw new Error(`export-static: expected exactly 1 occurrence of ${label}, found ${count}`);
  return str.replace(from, to);
}

// Same summarizer as server.js — a pool's signal + backtest summary for
// the screener table. Pools with < 61 bars stay visible as
// INSUFFICIENT_DATA rows (signal + bar count, no backtest).
function summarizePool(bars) {
  const closes = (bars || []).map((b) => b.c);
  const signal = currentSignal(closes, BACKTEST);
  if (!bars || bars.length < SCREENER.minOhlcvBars) {
    return {
      signal: signal.state,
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
    backtest: { bars: bt.bars, timeframe: BACKTEST.timeframe, ...bt.stats },
    openPosition: bt.openPosition,
  };
}

const { source, client } = createClient({});
if (source !== 'live') {
  throw new Error('export-static: data/live.json missing — run `npm run sync-live` first (refusing to export mock fixtures as a live demo).');
}
const updatedAt = typeof client.updatedAt === 'function' ? client.updatedAt() : null;
if (!updatedAt) throw new Error('export-static: live.json has no meta.updatedAt — re-run `npm run sync-live`.');
const snapshotAt = new Date(updatedAt);
const snapshotWib = `${wib.format(snapshotAt)} WIB`;

async function buildScreener(kind) {
  const pools = await client.listPools(kind);
  const rows = [];
  for (const pool of pools) {
    if (pool.liquidityUsd < SCREENER.minLiquidityUsd) continue;
    const bars = await client.getOhlcv(pool.poolAddress, BACKTEST.timeframe);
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
  rows.sort((a, b) => (b.backtest?.totalReturnPct ?? -Infinity) - (a.backtest?.totalReturnPct ?? -Infinity));
  return rows;
}

async function buildDetail(pool) {
  const [bars, traders, holders] = await Promise.all([
    client.getOhlcv(pool.poolAddress, BACKTEST.timeframe),
    client.getTopTraders(pool.tokenAddress),
    client.getTopHolders(pool.tokenAddress),
  ]);
  const closes = bars.map((b) => b.c);
  const timestamps = bars.map((b) => b.t);
  const bt = backtestDipBounce(closes, BACKTEST, timestamps);
  const signal = currentSignal(closes, BACKTEST);
  return {
    source: 'snapshot',
    pool,
    signal,
    ohlcv: bars,
    backtest: { stats: bt.stats, trades: bt.trades, equityCurve: bt.equityCurve, openPosition: bt.openPosition },
    topTraders: traders,
    topHolders: holders,
    top10HoldersPct: Math.round(holders.slice(0, 10).reduce((s, h) => s + h.pct, 0) * 100) / 100,
  };
}

const [trending, fresh] = await Promise.all([buildScreener('trending'), buildScreener('new')]);
const markets = await client.getMarkets();

// Detail payloads for every pool in either list (same shape as
// GET /api/pools/:address). Deduplicated by pool address.
const details = {};
for (const pool of [...trending, ...fresh]) {
  if (details[pool.poolAddress]) continue;
  details[pool.poolAddress] = await buildDetail(pool);
}

// Decision log, as stored (read-only — the export does not advance it;
// the running server does that on each screener load).
const log = loadLog();
const closed = log.entries.filter((e) => e.status === 'closed');
const decisions = {
  source: 'snapshot',
  updatedAt: log.updatedAt,
  count: log.entries.length,
  open: log.entries.filter((e) => e.status === 'open').length,
  closed: closed.length,
  wins: closed.filter((e) => (e.outcome?.returnPctNet ?? 0) > 0).length,
  losses: closed.filter((e) => (e.outcome?.returnPctNet ?? 0) <= 0).length,
  entries: log.entries,
};

const snapshot = {
  generatedAt: new Date().toISOString(),
  generatedAtWib: `${wib.format(new Date())} WIB`,
  snapshotAt: updatedAt,
  snapshotAtWib: snapshotWib,
  status: {
    source: 'snapshot',
    badge: 'SNAPSHOT — CoinGecko Pro API data',
    snapshotNote: `Data per ${snapshotWib}, snapshot — refreshes daily. Backtests computed from this snapshot; live prices move on.`,
    liveUpdatedAt: updatedAt,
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
    mockNote: null,
  },
  markets,
  pools: { trending, new: fresh },
  details,
  decisions,
};

mkdirSync(DOCS, { recursive: true });
writeFileSync(join(DOCS, 'data.json'), JSON.stringify(snapshot));

// --- static frontend: same dashboard code, /api/* replaced by the snapshot ---
let html = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
html = replaceOnce(html, 'href="/styles.css"', 'href="styles.css"', 'stylesheet link');
html = replaceOnce(html, 'src="/app.js"', 'src="app.js"', 'script src');
html = replaceOnce(
  html,
  '  </div>\n</header>',
  '  </div>\n  <p class="snapshot-note" id="snapshot-note" style="color:var(--muted); font-size:13px; margin:8px 0 0"></p>\n</header>',
  'snapshot-note element',
);
html = '<!-- Generated by `npm run export-static` — do not edit by hand. Source: public/index.html. -->\n' + html;
writeFileSync(join(DOCS, 'index.html'), html);

let app = readFileSync(join(PUBLIC, 'app.js'), 'utf8');
app = replaceOnce(
  app,
  "// Talks to the server's /api/* routes; the server hides whether the data\n// is mock fixtures or the live CoinGecko Pro API.",
  '// Static export: reads the bundled snapshot (data.json) instead of /api/*;\n// otherwise identical to the live dashboard.',
  'stale api comment',
);
app = replaceOnce(
  app,
  "  const s = await (await fetch('/api/status')).json();",
  '  const s = DATA.status;',
  'status fetch',
);
app = replaceOnce(
  app,
  "  badge.textContent = s.source === 'mock' ? 'MOCK DATA — fixtures, no API key yet' : 'LIVE — CoinGecko Pro API';\n  badge.className = 'badge ' + (s.source === 'mock' ? 'mock' : 'live');",
  "  badge.textContent = s.badge;\n  badge.className = 'badge live';",
  'badge assignment',
);
app = replaceOnce(
  app,
  "  if (s.mockNote) $('#mock-note').textContent = ' ' + s.mockNote;",
  "  if (s.mockNote) $('#mock-note').textContent = ' ' + s.mockNote;\n  $('#snapshot-note').textContent = s.snapshotNote;",
  'snapshot-note setter',
);
app = replaceOnce(
  app,
  "    const { markets } = await (await fetch('/api/markets')).json();",
  '    const markets = DATA.markets;',
  'markets fetch',
);
app = replaceOnce(
  app,
  "  const { rows } = await (await fetch(`/api/pools?kind=${state.kind}`)).json();",
  '  const rows = DATA.pools[state.kind];',
  'pools fetch',
);
app = replaceOnce(
  app,
  "  const d = await (await fetch('/api/decisions')).json();",
  '  const d = DATA.decisions;',
  'decisions fetch',
);
app = replaceOnce(
  app,
  "  const d = await (await fetch(`/api/pools/${address}`)).json();",
  '  const d = DATA.details[address];',
  'detail fetch',
);
app = replaceOnce(app, '  if (d.error) return;', '  if (!d) return;', 'detail missing guard');
app = replaceOnce(
  app,
  'loadStatus();\nloadMarkets();\nloadPools();',
  `// Static export: all data comes from the bundled snapshot (data.json) —
// no server. Loaded once, then the same renderers as the live dashboard run.
let DATA;
(async () => {
  try {
    DATA = await (await fetch('data.json')).json();
  } catch (e) {
    document.querySelector('#table-wrap').innerHTML = '<div class="loading">Could not load data.json — the snapshot is missing.</div>';
    return;
  }
  loadStatus();
  loadMarkets();
  loadPools();
})();`,
  'boot sequence',
);
// Sanity: no server fetch or absolute path may survive into the static copy.
if (/fetch\(['"`]\//.test(app) || /href="\/|src="\//.test(html)) {
  throw new Error('export-static: absolute fetch/asset path survived into the static copy');
}
app = '// Generated by `npm run export-static` — do not edit by hand. Source: public/app.js.\n' + app;
writeFileSync(join(DOCS, 'app.js'), app);

copyFileSync(join(PUBLIC, 'styles.css'), join(DOCS, 'styles.css'));
writeFileSync(join(DOCS, '.nojekyll'), '');

const bytes = Buffer.byteLength(JSON.stringify(snapshot));
console.log(`export-static: snapshot ${snapshotWib} (${updatedAt})`);
console.log(`  pools: trending ${trending.length}, new ${fresh.length}, details ${Object.keys(details).length}`);
console.log(`  decisions: ${decisions.count} entries (${decisions.open} open, ${decisions.wins} wins / ${decisions.losses} losses closed)`);
console.log(`  markets: ${markets.length}, data.json: ${(bytes / 1024 / 1024).toFixed(2)} MB`);
console.log('  wrote docs/{index.html, app.js, styles.css, data.json, .nojekyll}');
