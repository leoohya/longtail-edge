// LongTail Edge — dashboard frontend (vanilla JS, no build step).
// Talks to the server's /api/* routes; the server hides whether the data
// is mock fixtures or the live CoinGecko Pro API.

const $ = (s) => document.querySelector(s);
const state = { kind: 'trending', rows: [], selected: null };

const fmtUsd = (n, dp = 0) =>
  n == null ? '—' : '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: dp, minimumFractionDigits: dp });
const fmtPrice = (n) => {
  if (n == null) return '—';
  if (n >= 1) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 0.01) return '$' + n.toFixed(4);
  return '$' + n.toPrecision(3);
};
const fmtPct = (n, dp = 1) => (n == null ? '—' : (n >= 0 ? '+' : '') + n.toFixed(dp) + '%');
const pctClass = (n) => (n == null ? '' : n >= 0 ? 'num-good' : 'num-bad');
const shortAddr = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '—');
const fmtDate = (t) => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

async function loadStatus() {
  const s = await (await fetch('/api/status')).json();
  const badge = $('#source-badge');
  badge.textContent = s.source === 'mock' ? 'MOCK DATA — fixtures, no API key yet' : 'LIVE — CoinGecko Pro API';
  badge.className = 'badge ' + (s.source === 'mock' ? 'mock' : 'live');
  if (s.mockNote) $('#mock-note').textContent = ' ' + s.mockNote;
  const daysLeft = Math.max(0, Math.ceil((new Date(s.deadlineUtc) - Date.now()) / 86400000));
  $('#deadline-badge').textContent = `Deadline: 15 Dec 2026 23:59 UTC (${daysLeft} days left)`;
}

async function loadMarkets() {
  try {
    const { markets } = await (await fetch('/api/markets')).json();
    $('#markets').innerHTML = markets
      .map((m) => `<span><b>${m.symbol}</b> ${fmtPrice(m.price)} <span class="${pctClass(m.change24hPct)}">${fmtPct(m.change24hPct)}</span></span>`)
      .join('');
  } catch {
    $('#markets').textContent = 'Markets unavailable.';
  }
}

function sortedRows() {
  const minLiq = Number($('#min-liq').value || 0);
  const rows = state.rows.filter((r) => r.liquidityUsd >= minLiq);
  const sort = $('#sort').value;
  const key = {
    pnl: (r) => r.backtest?.totalReturnPct ?? -Infinity,
    winrate: (r) => r.backtest?.winRatePct ?? -Infinity,
    dd: (r) => -(r.backtest?.maxDrawdownPct ?? Infinity),
    liq: (r) => r.liquidityUsd,
    vol: (r) => r.volume24hUsd,
  }[sort];
  return [...rows].sort((a, b) => key(b) - key(a));
}

function renderTable() {
  const rows = sortedRows();
  if (!rows.length) {
    $('#table-wrap').innerHTML = '<div class="loading">No pools pass the filters.</div>';
    return;
  }
  $('#table-wrap').innerHTML = `
    <table>
      <thead><tr>
        <th>Token / Pool</th><th>Price</th><th>24h</th><th>Liquidity</th>
        <th>FDV</th><th>Vol 24h</th><th>Top-10 holders</th><th>Top trader net</th>
        <th>Signal</th><th>Backtest PnL</th><th>Win rate</th><th>Max DD</th><th>Trades</th>
      </tr></thead>
      <tbody>
        ${rows.map((r) => `
          <tr data-addr="${r.poolAddress}" class="${state.selected === r.poolAddress ? 'selected' : ''}">
            <td><span class="sym">${r.baseSymbol}</span><span class="sub">${r.name} · ${r.dex}</span></td>
            <td>${fmtPrice(r.priceUsd)}</td>
            <td class="${pctClass(r.change24hPct)}">${fmtPct(r.change24hPct)}</td>
            <td>${fmtUsd(r.liquidityUsd)}</td>
            <td>${fmtUsd(r.fdvUsd)}</td>
            <td>${fmtUsd(r.volume24hUsd)}</td>
            <td>${r.top10HoldersPct.toFixed(1)}%</td>
            <td class="${pctClass(r.topTraderNetUsd)}">${r.topTraderNetUsd == null ? '—' : fmtUsd(r.topTraderNetUsd)}</td>
            <td><span class="signal ${r.signal}">${r.signal}</span><span class="sub">${r.signal === 'INSUFFICIENT_DATA' ? `${r.bars} bars — needs 61` : r.slideBps60 == null ? '' : r.slideBps60.toFixed(0) + ' bps slide'}</span></td>
            <td class="${pctClass(r.backtest?.totalReturnPct)}">${r.backtest ? fmtPct(r.backtest.totalReturnPct) : '—'}</td>
            <td>${!r.backtest || r.backtest.winRatePct == null ? '—' : r.backtest.winRatePct.toFixed(0) + '%'}</td>
            <td class="num-bad">${r.backtest ? `−${r.backtest.maxDrawdownPct.toFixed(2)}%` : '—'}</td>
            <td>${r.backtest ? r.backtest.numTrades : '—'}</td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  document.querySelectorAll('#table-wrap tbody tr').forEach((tr) => {
    tr.addEventListener('click', () => showDetail(tr.dataset.addr));
  });
}

async function loadPools() {
  $('#table-wrap').innerHTML = '<div class="loading">Loading screener…</div>';
  const { rows } = await (await fetch(`/api/pools?kind=${state.kind}`)).json();
  state.rows = rows;
  renderTable();
}

// Decision log (experimental): every BUY signal the screener fired, with
// the evidence visible at signal time and the outcome tracked forward.
// Paper only — signals, not trades; no orders, no fills.
async function loadDecisions() {
  $('#table-wrap').innerHTML = '<div class="loading">Loading decision log…</div>';
  const d = await (await fetch('/api/decisions')).json();
  if (!d.entries.length) {
    $('#table-wrap').innerHTML = `<div class="loading">No BUY signals logged yet. The log fills up as the screener
      runs — every BUY signal is recorded with its entry conditions and backtest stats at signal time,
      and its outcome is tracked forward with the same take-profit / stop-loss / rebound rules.
      Paper only: signals, not trades.</div>`;
    return;
  }
  const summary = `${d.count} signals logged · ${d.open} open · ${d.closed} closed (${d.wins} wins, ${d.losses} losses)`;
  $('#table-wrap').innerHTML = `
    <p class="decision-note"><b>Decision log — experimental.</b> ${summary}. Entries are recorded when the screener
      first sees a BUY signal; outcomes are simulated forward from the signal bar with the same exit rules
      (TP +100 bps / SL −150 bps / 5-bar rebound &gt; +80 bps). Returns are net of the 26 bps round-trip fee.
      Paper only — no orders, no fills, no money.</p>
    <table>
      <thead><tr>
        <th>Token / Pool</th><th>Signal time</th><th>Entry price</th><th>60-bar slide</th>
        <th>Backtest at signal (PnL / win / DD / trades)</th><th>Now</th><th>Return (net)</th>
        <th>Status</th><th>Outcome</th>
      </tr></thead>
      <tbody>
        ${d.entries.map((e) => `
          <tr data-addr="${e.poolAddress}" class="${state.selected === e.poolAddress ? 'selected' : ''}">
            <td><span class="sym">${e.token}</span><span class="sub">${e.pair}${e.stale ? ' · stale' : ''}</span></td>
            <td>${fmtDate(e.signalTime)}</td>
            <td>${fmtPrice(e.entryPrice)}</td>
            <td class="num-bad">${e.slideBps60 == null ? '—' : e.slideBps60.toFixed(0) + ' bps'}</td>
            <td>${e.backtestAtSignal ? `${fmtPct(e.backtestAtSignal.totalReturnPct)} / ${e.backtestAtSignal.winRatePct == null ? '—' : e.backtestAtSignal.winRatePct.toFixed(0) + '%'} / −${e.backtestAtSignal.maxDrawdownPct.toFixed(2)}% / ${e.backtestAtSignal.numTrades}` : '—'}</td>
            <td>${fmtPrice(e.currentPrice)}</td>
            <td class="${pctClass(e.returnPctNet)}">${fmtPct(e.returnPctNet)}</td>
            <td><span class="signal ${e.status === 'open' ? 'WATCH' : 'NEUTRAL'}">${e.status.toUpperCase()}</span><span class="sub">${e.barsSinceSignal} bars since signal</span></td>
            <td>${e.outcome ? `${e.outcome.reason.replace('_', ' ')} · ${fmtPct(e.outcome.returnPctNet)} · ${e.outcome.holdBars} bars` : '—'}</td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  document.querySelectorAll('#table-wrap tbody tr').forEach((tr) => {
    tr.addEventListener('click', () => showDetail(tr.dataset.addr));
  });
}

function drawLine(canvas, points, { color = '#4ade80', fill = false, min = null, max = null } = {}) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  if (!points.length) return;
  const vals = points.map((p) => p.y);
  const lo = min ?? Math.min(...vals);
  const hi = max ?? Math.max(...vals);
  const span = hi - lo || 1;
  const x = (i) => (i / (points.length - 1)) * (w - 8) + 4;
  const y = (v) => h - 6 - ((v - lo) / span) * (h - 12);
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(x(i), y(p.y)) : ctx.lineTo(x(i), y(p.y))));
  ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke();
  if (fill) {
    ctx.lineTo(x(points.length - 1), h - 6); ctx.lineTo(x(0), h - 6); ctx.closePath();
    ctx.fillStyle = color + '22'; ctx.fill();
  }
  // zero/baseline gridline
  ctx.strokeStyle = '#232a3a'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, y(lo)); ctx.lineTo(w, y(lo)); ctx.stroke();
}

async function showDetail(address) {
  state.selected = address;
  renderTable();
  const d = await (await fetch(`/api/pools/${address}`)).json();
  if (d.error) return;
  const { pool, signal, backtest, topTraders, topHolders } = d;
  const s = backtest.stats;
  const insufficient = signal.state === 'INSUFFICIENT_DATA';
  const el = $('#detail');
  el.classList.remove('hidden');
  el.innerHTML = `
    <h2>${pool.baseSymbol} <span style="color:var(--muted); font-weight:400">/ ${pool.quoteSymbol} — ${pool.name}</span></h2>
    <div class="meta">
      Pool ${shortAddr(pool.poolAddress)} · ${pool.dex} · created ${pool.createdAt ? fmtDate(pool.createdAt) : '—'}
      · Liquidity ${fmtUsd(pool.liquidityUsd)} · FDV ${fmtUsd(pool.fdvUsd)} · Vol 24h ${fmtUsd(pool.volume24hUsd)}
      · Top-10 holders ${d.top10HoldersPct.toFixed(1)}%
    </div>
    ${insufficient ? `<p style="color:var(--muted)">Not enough history for the strategy yet — this pool has ${d.ohlcv.length} fifteen-minute bars; the 60-bar dip rule needs 61. Check back as bars accumulate.</p>` : ''}
    <div class="stat-row">
      <div class="stat"><b><span class="signal ${signal.state}">${signal.state}</span></b><span>live signal (60-bar slide ${signal.slideBps60 == null ? '—' : signal.slideBps60.toFixed(0) + ' bps'})</span></div>
      <div class="stat"><b class="${pctClass(s.totalReturnPct)}">${insufficient ? '—' : fmtPct(s.totalReturnPct)}</b><span>backtest PnL · ${backtest.trades.length} trades · $1,000 start</span></div>
      <div class="stat"><b>${insufficient || s.winRatePct == null ? '—' : s.winRatePct.toFixed(0) + '%'}</b><span>win rate</span></div>
      <div class="stat"><b>${insufficient ? '—' : `−${s.maxDrawdownPct.toFixed(2)}%`}</b><span>max drawdown</span></div>
      <div class="stat"><b>${insufficient || s.profitFactor == null ? '—' : s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2)}</b><span>profit factor</span></div>
      <div class="stat"><b>${s.openPosition ? fmtPct(s.openPosition.unrealizedPct) + ' open' : 'flat'}</b><span>position now</span></div>
    </div>
    <div class="grid">
      <div class="card"><h3>Price — 15m closes, 7 days</h3><canvas id="price-chart"></canvas></div>
      <div class="card"><h3>Backtest equity — $1,000 start</h3><canvas id="equity-chart"></canvas></div>
      <div class="card"><h3>Trades (${backtest.trades.length})</h3>${tradesTable(backtest.trades)}</div>
      <div class="card"><h3>Top traders</h3>${tradersTable(topTraders)}</div>
      <div class="card" style="grid-column: 1 / -1"><h3>Top holders — concentration</h3>${holdersHtml(topHolders)}</div>
    </div>
    <p style="color:var(--muted); font-size:12px; margin: 14px 0 0">
      Strategy: buy all cash when the last 60 bars fell &gt; 110 bps; sell at +100 bps take-profit,
      −150 bps stop-loss, or a 5-bar rebound &gt; 80 bps. 13 bps fee per side. Backtest over
      ${d.ohlcv.length} 15-minute bars — past performance is not a guarantee.</p>`;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  drawLine($('#price-chart'), d.ohlcv.map((b) => ({ y: b.c })), { color: '#7dd3fc', fill: true });
  drawLine($('#equity-chart'), backtest.equityCurve.map((p) => ({ y: p.equity })), { color: '#4ade80', fill: true });
}

function tradesTable(trades) {
  if (!trades.length) return '<p style="color:var(--muted)">No completed trades in this window.</p>';
  const last = trades.slice(-8).reverse();
  return `<table class="mini-table"><thead><tr><th>Entry</th><th>Exit</th><th>Reason</th><th>PnL</th><th>Hold</th></tr></thead><tbody>
    ${last.map((t) => `<tr><td>${fmtDate(t.entryTime)}</td><td>${fmtDate(t.exitTime)}</td><td>${t.reason.replace('_', ' ')}</td>
    <td class="${pctClass(t.pnlPct)}">${fmtPct(t.pnlPct)}</td><td>${t.holdBars} bars</td></tr>`).join('')}
  </tbody></table><p style="color:var(--muted); font-size:12px">Showing last ${last.length} of ${trades.length} trades.</p>`;
}

function tradersTable(traders) {
  if (!traders.length) return '<p style="color:var(--muted)">No trader data.</p>';
  return `<table class="mini-table"><thead><tr><th>Wallet</th><th>Trades</th><th>Volume</th><th>PnL</th><th>Holding</th></tr></thead><tbody>
    ${traders.slice(0, 8).map((t) => `<tr><td style="font-family:monospace">${shortAddr(t.address)}</td><td>${t.trades}</td>
    <td>${fmtUsd(t.totalUsd)}</td><td class="${pctClass(t.pnlUsd)}">${fmtUsd(t.pnlUsd)}</td><td>${fmtUsd(t.holdingUsd)}</td></tr>`).join('')}
  </tbody></table>`;
}

function holdersHtml(holders) {
  if (!holders.length) return '<p style="color:var(--muted)">No holder data.</p>';
  const max = Math.max(...holders.map((h) => h.pct));
  return holders.slice(0, 10).map((h) => `
    <div class="bar-row"><span class="addr">${shortAddr(h.address)}${h.isContract ? ' · contract' : ''}</span>
    <div class="bar-track"><div class="bar-fill" style="width:${(h.pct / max) * 100}%"></div></div>
    <span class="pct">${h.pct.toFixed(2)}%</span></div>`).join('');
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    state.kind = tab.dataset.kind;
    state.selected = null;
    $('#detail').classList.add('hidden');
    if (state.kind === 'decisions') loadDecisions();
    else loadPools();
  });
});
$('#min-liq').addEventListener('change', renderTable);
$('#sort').addEventListener('change', renderTable);

loadStatus();
loadMarkets();
loadPools();
