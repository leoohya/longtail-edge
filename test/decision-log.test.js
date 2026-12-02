// Tests for lib/decision-log.js — the forward outcome simulation.
// Pure functions only (trackEntry, netReturnPct); the file-backed
// updateDecisions is exercised through the live server instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackEntry, netReturnPct, DECISION_RULES } from '../lib/decision-log.js';

function entry(overrides = {}) {
  return {
    id: 'POOL@1000',
    poolAddress: 'POOL',
    token: 'TEST',
    name: 'TEST / SOL',
    pair: 'TEST / SOL',
    source: 'mock',
    signalTime: 1000,
    entryPrice: 100,
    slideBps60: -150,
    backtestAtSignal: null,
    status: 'open',
    barsSinceSignal: 0,
    currentPrice: 100,
    returnPctNet: 0,
    maxFavorableBps: 0,
    maxAdverseBps: 0,
    outcome: null,
    stale: false,
    ...overrides,
  };
}

test('net return subtracts the 26 bps round-trip fee', () => {
  // +1% gross move nets about +0.74% after 13 bps per side.
  const net = netReturnPct(100, 101);
  assert.ok(net > 0.7 && net < 0.75, `net=${net}`);
  assert.equal(Math.round(netReturnPct(100, 100) * 100) / 100, -0.26);
});

test('take profit closes at +100 bps', () => {
  const out = trackEntry(entry(), [100, 100.5, 101.2], [1000, 2000, 3000]);
  assert.equal(out.status, 'closed');
  assert.equal(out.outcome.reason, 'take_profit');
  assert.equal(out.outcome.holdBars, 2);
  assert.ok(out.outcome.returnPctNet > 0.9, `net=${out.outcome.returnPctNet}`);
});

test('stop loss closes at -150 bps', () => {
  const out = trackEntry(entry(), [100, 99, 98.4], [1000, 2000, 3000]);
  assert.equal(out.status, 'closed');
  assert.equal(out.outcome.reason, 'stop_loss');
  assert.equal(out.outcome.holdBars, 2);
  assert.ok(out.outcome.returnPctNet < -1.5, `net=${out.outcome.returnPctNet}`);
});

test('rebound exit fires without hitting take profit', () => {
  // Dip to -130 bps (above the -150 stop), then a snap-back: at bar 5 the
  // trailing 5-bar return is +89.6 bps (> 80) while the price is only
  // +90 bps from entry (< 100 take-profit), so the rebound exit fires.
  const out = trackEntry(entry(), [100, 98.7, 98.9, 99.4, 100.1, 100.9], [1000, 2000, 3000, 4000, 5000, 6000]);
  assert.equal(out.status, 'closed');
  assert.equal(out.outcome.reason, 'rebound');
  assert.equal(out.outcome.holdBars, 5);
});

test('flat price expires after maxHoldBars', () => {
  const n = DECISION_RULES.maxHoldBars + 5;
  const closes = Array.from({ length: n }, () => 100);
  const times = closes.map((_, i) => 1000 + i * 900_000);
  const out = trackEntry(entry(), closes, times);
  assert.equal(out.status, 'closed');
  assert.equal(out.outcome.reason, 'expired');
  assert.ok(out.outcome.holdBars >= DECISION_RULES.maxHoldBars);
});

test('open entry tracks unrealized return and excursions', () => {
  const out = trackEntry(entry(), [100, 99.5, 100.3], [1000, 2000, 3000]);
  assert.equal(out.status, 'open');
  assert.equal(out.barsSinceSignal, 2);
  assert.ok(out.returnPctNet > 0 && out.returnPctNet < 0.1, `net=${out.returnPctNet}`);
  assert.equal(out.maxFavorableBps, 30);
  assert.equal(out.maxAdverseBps, -50);
});

test('entry whose bar left the window is stale, not deleted', () => {
  const out = trackEntry(entry(), [101, 102], [5000, 6000]);
  assert.equal(out.stale, true);
  assert.equal(out.status, 'open');
});
