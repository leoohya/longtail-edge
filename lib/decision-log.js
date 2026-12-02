// LongTail Edge — decision log (EXPERIMENTAL).
//
// The Builder Kit recipe for this track is "screener with a decision log":
// every BUY signal the screener fires is written down with the evidence
// that was visible at the time, and its outcome is tracked forward with
// the SAME exit rules as the strategy. This is a paper log, not trading:
// no orders, no fills, no money. It exists so a judge can check whether
// the signals were any good, instead of taking the backtest on trust.
//
// How an entry is recorded:
//   - When the screener first sees a BUY signal for a pool (60-bar slide
//     < -110 bps), an entry is opened at that bar's close: entry price,
//     slide, and the backtest stats computed over the history available
//     at that moment (PnL, win rate, max DD, trades, profit factor).
//   - One open entry per pool. A pool that signals BUY again after its
//     entry closed gets a new entry.
//
// How an outcome is tracked (forward simulation over closes since entry):
//   - take_profit: a later close >= entry * (1 + 100 bps)
//   - stop_loss:   a later close <= entry * (1 - 150 bps)
//   - rebound:     trailing 5-bar log return > +80 bps (same snap-back
//     exit as the backtest engine)
//   - expired:     still open after 96 bars (~24h of 15m bars)
//   The first rule to trigger, in bar order, closes the entry. Returns
//   are reported NET of the 26 bps round-trip fee (13 bps per side), the
//   same cost model as the backtest engine. While open, the entry shows
//   the unrealized net return and the max favourable / adverse excursion
//   in bps since the signal.
//
// Honesty notes:
//   - The log only sees what the screener saw. Bars arrive every 15
//     minutes, so an entry recorded at 07:00 only starts tracking from
//     the next screener run; intra-bar moves are invisible.
//   - If a pool leaves the trending/new lists its entry stops updating
//     and stays open until it reappears or expires by bar count — it is
//     never silently deleted.
//   - The file is generated runtime data (data/decision-log.json,
//     gitignored). A fresh clone starts with an empty log, which is the
//     honest state: no signals have been seen yet.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trailingLogReturnBps } from './backtest.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FILE = join(__dirname, '..', 'data', 'decision-log.json');

export const DECISION_RULES = {
  takeProfitBps: 100,
  stopLossBps: 150,
  reboundLookbackBars: 5,
  reboundThresholdBps: 80,
  feeBpsPerSide: 13,
  maxHoldBars: 96, // ~24h of 15-minute bars
  maxEntries: 200,
};

// Net return (%) of holding from entryPrice to price, paying the per-side
// fee on both the buy and the sell — the same math as the backtest engine.
export function netReturnPct(entryPrice, price, feeBpsPerSide = DECISION_RULES.feeBpsPerSide) {
  const f = 1 - feeBpsPerSide / 10_000;
  return (((price * f) / (entryPrice / f) - 1) * 100);
}

export function loadLog() {
  try {
    if (!existsSync(FILE)) return { updatedAt: null, entries: [] };
    const log = JSON.parse(readFileSync(FILE, 'utf8'));
    if (!Array.isArray(log.entries)) return { updatedAt: null, entries: [] };
    return log;
  } catch {
    return { updatedAt: null, entries: [] };
  }
}

export function saveLog(log) {
  log.updatedAt = new Date().toISOString();
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(log, null, 2));
}

// Forward-simulate one open entry over the closes since its signal bar.
// `closes` and `timestamps` are the pool's full arrays (oldest first);
// the entry is located by its signal-bar timestamp so a sliding OHLCV
// window (limit 1000) cannot shift the entry. Returns an update object
// (never mutates the entry directly).
export function trackEntry(entry, closes, timestamps, rules = DECISION_RULES) {
  const idx = timestamps.indexOf(entry.signalTime);
  if (idx === -1 || closes.length === 0) {
    return { ...entry, stale: true }; // pool data no longer covers the entry
  }
  const since = closes.slice(idx);
  const times = timestamps.slice(idx);
  let maxFavBps = entry.maxFavorableBps ?? 0;
  let maxAdvBps = entry.maxAdverseBps ?? 0;
  const currentPrice = closes[closes.length - 1];
  const barsSince = closes.length - 1 - idx;

  for (let i = 1; i < since.length; i++) {
    const c = since[i];
    const grossBps = (c / entry.entryPrice - 1) * 10_000;
    if (grossBps > maxFavBps) maxFavBps = grossBps;
    if (grossBps < maxAdvBps) maxAdvBps = grossBps;
    let reason = null;
    if (grossBps >= rules.takeProfitBps) reason = 'take_profit';
    else if (grossBps <= -rules.stopLossBps) reason = 'stop_loss';
    else {
      const rebound = trailingLogReturnBps(since, rules.reboundLookbackBars, i);
      if (rebound !== null && rebound > rules.reboundThresholdBps) reason = 'rebound';
    }
    if (reason) {
      return {
        ...entry,
        stale: false,
        status: 'closed',
        barsSinceSignal: barsSince,
        currentPrice,
        returnPctNet: Math.round(netReturnPct(entry.entryPrice, c) * 100) / 100,
        maxFavorableBps: Math.round(maxFavBps * 10) / 10,
        maxAdverseBps: Math.round(maxAdvBps * 10) / 10,
        outcome: {
          reason,
          closedAt: times[i],
          exitPrice: c,
          returnPctNet: Math.round(netReturnPct(entry.entryPrice, c) * 100) / 100,
          holdBars: i,
        },
      };
    }
  }

  if (barsSince >= rules.maxHoldBars) {
    return {
      ...entry,
      stale: false,
      status: 'closed',
      barsSinceSignal: barsSince,
      currentPrice,
      returnPctNet: Math.round(netReturnPct(entry.entryPrice, currentPrice) * 100) / 100,
      maxFavorableBps: Math.round(maxFavBps * 10) / 10,
      maxAdverseBps: Math.round(maxAdvBps * 10) / 10,
      outcome: {
        reason: 'expired',
        closedAt: times[times.length - 1],
        exitPrice: currentPrice,
        returnPctNet: Math.round(netReturnPct(entry.entryPrice, currentPrice) * 100) / 100,
        holdBars: barsSince,
      },
    };
  }

  return {
    ...entry,
    stale: false,
    status: 'open',
    barsSinceSignal: barsSince,
    currentPrice,
    returnPctNet: Math.round(netReturnPct(entry.entryPrice, currentPrice) * 100) / 100,
    maxFavorableBps: Math.round(maxFavBps * 10) / 10,
    maxAdverseBps: Math.round(maxAdvBps * 10) / 10,
  };
}

// Record BUY signals from screener rows and advance open entries.
// rows: screener rows (with poolAddress, signal, slideBps60, backtest,
// priceUsd, baseSymbol, quoteSymbol, name).
// barsByPool: Map(poolAddress -> { closes, timestamps }).
// Returns the updated log. Pure except for the file write.
export function updateDecisions(source, rows, barsByPool) {
  const log = loadLog();
  const byId = new Map(log.entries.map((e) => [e.id, e]));
  const openByPool = new Map(
    log.entries.filter((e) => e.status === 'open').map((e) => [e.poolAddress, e]),
  );

  for (const row of rows) {
    const bars = barsByPool.get(row.poolAddress);
    if (!bars || !bars.closes.length) continue;
    if (row.signal === 'BUY' && !openByPool.has(row.poolAddress)) {
      const entryTime = bars.timestamps[bars.timestamps.length - 1];
      const entry = {
        id: `${row.poolAddress}@${entryTime}`,
        poolAddress: row.poolAddress,
        token: row.baseSymbol,
        name: row.name,
        pair: `${row.baseSymbol} / ${row.quoteSymbol}`,
        source,
        signalTime: entryTime,
        entryPrice: bars.closes[bars.closes.length - 1],
        slideBps60: row.slideBps60,
        backtestAtSignal: row.backtest
          ? {
              totalReturnPct: row.backtest.totalReturnPct,
              winRatePct: row.backtest.winRatePct,
              maxDrawdownPct: row.backtest.maxDrawdownPct,
              numTrades: row.backtest.numTrades,
              profitFactor: row.backtest.profitFactor,
            }
          : null,
        status: 'open',
        barsSinceSignal: 0,
        currentPrice: bars.closes[bars.closes.length - 1],
        returnPctNet: 0,
        maxFavorableBps: 0,
        maxAdverseBps: 0,
        outcome: null,
        stale: false,
      };
      log.entries.unshift(entry);
      byId.set(entry.id, entry);
      openByPool.set(row.poolAddress, entry);
    }
  }

  for (const entry of [...openByPool.values()]) {
    const bars = barsByPool.get(entry.poolAddress);
    if (!bars) continue; // pool left the lists — entry stays open, untouched
    const updated = trackEntry(entry, bars.closes, bars.timestamps);
    byId.set(entry.id, updated);
  }

  log.entries = [...byId.values()]
    .sort((a, b) => b.signalTime - a.signalTime)
    .slice(0, DECISION_RULES.maxEntries);
  saveLog(log);
  return log;
}
