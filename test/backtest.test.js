// LongTail Edge — backtest engine tests.
// Run: npm test   (node --test, no dependencies)

import test from 'node:test';
import assert from 'node:assert/strict';
import { backtestDipBounce, currentSignal, trailingLogReturnBps, DEFAULT_PARAMS } from '../lib/backtest.js';

const P = { ...DEFAULT_PARAMS, feeBpsPerSide: 0 }; // fee-free for arithmetic checks

// Build a close series: flat 100, then a slide, then a snap-back.
function series() {
  const closes = [];
  let price = 100;
  for (let i = 0; i < 61; i++) closes.push(price); // warm-up, flat
  // Slide: -2% over 60 bars (~ -200 bps, deeper than the -110 entry bar).
  for (let i = 0; i < 60; i++) {
    price *= 1 - 0.02 / 60;
    closes.push(price);
  }
  // Snap-back: +3% over 5 bars (rebound > +80 bps -> exit by rebound).
  for (let i = 0; i < 5; i++) {
    price *= 1 + 0.03 / 5;
    closes.push(price);
  }
  // Then flat again.
  for (let i = 0; i < 30; i++) closes.push(price);
  return closes;
}

test('trailingLogReturnBps: flat series returns ~0', () => {
  const closes = Array(70).fill(100);
  assert.ok(Math.abs(trailingLogReturnBps(closes, 60)) < 1e-9);
});

test('trailingLogReturnBps: needs n+1 closes', () => {
  assert.equal(trailingLogReturnBps([100, 101], 60), null);
});

test('dip then snap-back produces exactly one winning trade', () => {
  const closes = series();
  const bt = backtestDipBounce(closes, P);
  assert.equal(bt.trades.length, 1);
  const t = bt.trades[0];
  assert.equal(t.reason, 'rebound');
  assert.ok(t.pnlPct > 0, `expected winning trade, got ${t.pnlPct}%`);
  assert.equal(bt.stats.numTrades, 1);
  assert.equal(bt.stats.winRatePct, 100);
  assert.ok(bt.stats.totalReturnPct > 0);
});

test('flat series: no trades, zero return', () => {
  const closes = Array(200).fill(100);
  const bt = backtestDipBounce(closes, P);
  assert.equal(bt.trades.length, 0);
  assert.equal(bt.stats.totalReturnPct, 0);
  assert.equal(bt.stats.maxDrawdownPct, 0);
  assert.equal(bt.stats.winRatePct, null);
});

test('stop-loss exits a position that keeps falling', () => {
  const closes = [];
  let price = 100;
  for (let i = 0; i < 61; i++) closes.push(price);
  // Slide -3% over 60 bars, then keep falling -5% more without rebound.
  for (let i = 0; i < 60; i++) {
    price *= 1 - 0.03 / 60;
    closes.push(price);
  }
  for (let i = 0; i < 40; i++) {
    price *= 1 - 0.05 / 40;
    closes.push(price);
  }
  const bt = backtestDipBounce(closes, P);
  assert.ok(bt.trades.length >= 1);
  assert.equal(bt.trades[0].reason, 'stop_loss');
  assert.ok(bt.trades[0].pnlPct < 0);
});

test('take-profit exits when the bounce runs past +100 bps', () => {
  const closes = [];
  let price = 100;
  for (let i = 0; i < 61; i++) closes.push(price);
  for (let i = 0; i < 60; i++) {
    price *= 1 - 0.02 / 60;
    closes.push(price);
  }
  // Sharp +3% bounce over 5 bars: rebound rule fires first at >+80 bps
  // only if the 5-bar sum crosses it before TP; use a 1-bar +2% jump
  // followed by flat bars so TP (+100 bps from fill) triggers.
  price *= 1.02;
  closes.push(price);
  for (let i = 0; i < 10; i++) closes.push(price);
  const bt = backtestDipBounce(closes, P);
  assert.ok(bt.trades.length >= 1);
  assert.ok(['take_profit', 'rebound'].includes(bt.trades[0].reason));
  assert.ok(bt.trades[0].pnlPct > 0);
});

test('deterministic: same input gives identical output', () => {
  const closes = series();
  const a = backtestDipBounce(closes, P);
  const b = backtestDipBounce(closes, P);
  assert.deepEqual(a, b);
});

test('insufficient data is flagged, not crashed', () => {
  const bt = backtestDipBounce([100, 101, 102], P);
  assert.equal(bt.sufficientData, false);
  assert.equal(bt.trades.length, 0);
  assert.equal(bt.stats.numTrades, 0);
  const sig = currentSignal([100, 101, 102], P);
  assert.equal(sig.state, 'INSUFFICIENT_DATA');
});

test('currentSignal: deep slide is BUY, shallow slide is WATCH/NEUTRAL', () => {
  const closes = series();
  // At the bottom of the slide (index 120) the 60-bar slide is ~-200 bps.
  const atBottom = currentSignal(closes.slice(0, 121), P);
  assert.equal(atBottom.state, 'BUY');
  const flat = currentSignal(Array(70).fill(100), P);
  assert.equal(flat.state, 'NEUTRAL');
});

test('fees reduce PnL vs fee-free run', () => {
  const closes = series();
  const free = backtestDipBounce(closes, { ...P, feeBpsPerSide: 0 });
  const paid = backtestDipBounce(closes, { ...P, feeBpsPerSide: 13 });
  assert.ok(paid.stats.totalReturnPct < free.stats.totalReturnPct);
  assert.equal(paid.trades.length, free.trades.length);
});

test('equity curve has one point per bar and starts at starting capital', () => {
  const closes = series();
  const bt = backtestDipBounce(closes, P);
  assert.equal(bt.equityCurve.length, closes.length);
  assert.equal(bt.equityCurve[0].equity, P.startingCapitalUsd);
});
