// LongTail Edge — dip-bounce mean-reversion backtest engine.
//
// Faithful port of the BTC 24h race bot
// (~/workspace/makefun/btc-race-24h-20261201-0200/main.ts), adapted from a
// live bar-replay bot to a pure offline backtester over OHLCV closes:
//
//   BUY  (flat only) when the last 60 bars fell more than 110 bps in total
//        (sum of log returns). One order, all cash, long only.
//   SELL (holding)    when any of these is true on a bar's close:
//        - up 100 bps or more from the fill price (take profit)
//        - down 150 bps or more (stop loss)
//        - the last 5 bars rebounded more than 80 bps in total (snap-back)
//
// Differences vs the live bot, all deliberate and documented:
//   - Bars here are 15-minute pool bars (config BACKTEST.timeframe), not
//     1-minute bars, so a 60-bar dip is a ~15h slide instead of 1h.
//   - Fills happen at the bar close with a per-side fee (config
//     feeBpsPerSide, default 13 bps ~ the bot's ~26 bps round trip).
//   - Pure function of the closes array: no I/O, no randomness, fully
//     deterministic — the same OHLCV always gives the same result.
//
// Every trade, the equity curve and the summary stats are returned so the
// UI can show the evidence behind each signal, not just a badge.

export const DEFAULT_PARAMS = {
  dipLookbackBars: 60,
  dipThresholdBps: 110,
  reboundLookbackBars: 5,
  reboundThresholdBps: 80,
  takeProfitBps: 100,
  stopLossBps: 150,
  feeBpsPerSide: 13,
  startingCapitalUsd: 1000,
};

// Sum of log returns (bps) over the last `n` bars ending at index `end`
// (inclusive). Needs n+1 closes; returns null until there are enough.
export function trailingLogReturnBps(closes, n, end = closes.length - 1) {
  if (end < n || closes.length < n + 1) return null;
  let sum = 0;
  for (let i = end - n + 1; i <= end; i++) {
    sum += Math.log(closes[i] / closes[i - 1]) * 10_000;
  }
  return sum;
}

// Current live signal for the latest bar: how deep the trailing slide is,
// and whether the entry rule fires right now (flat) or the position would
// be exited (holding is not tracked here — the screener is flat by design).
export function currentSignal(closes, params = DEFAULT_PARAMS) {
  const slide = trailingLogReturnBps(closes, params.dipLookbackBars);
  const rebound = trailingLogReturnBps(closes, params.reboundLookbackBars);
  if (slide === null) {
    return { state: 'INSUFFICIENT_DATA', slideBps60: null, reboundBps5: rebound, bars: closes.length };
  }
  const state = slide < -params.dipThresholdBps ? 'BUY' : slide < -params.dipThresholdBps * 0.5 ? 'WATCH' : 'NEUTRAL';
  return { state, slideBps60: slide, reboundBps5: rebound, bars: closes.length };
}

// Run the strategy over `closes` (oldest first). Returns trades, an equity
// curve (one point per bar, starting capital included at index 0), and
// summary stats. `timestamps` (optional, same length as closes) is attached
// to trades and curve points for display.
export function backtestDipBounce(closes, params = DEFAULT_PARAMS, timestamps = null) {
  const p = { ...DEFAULT_PARAMS, ...params };
  const result = {
    params: p,
    bars: closes.length,
    sufficientData: closes.length >= p.dipLookbackBars + 1,
    trades: [],
    equityCurve: [],
    stats: null,
  };
  if (!result.sufficientData) {
    result.stats = emptyStats();
    return result;
  }

  const feeFactor = 1 - p.feeBpsPerSide / 10_000;
  let cash = p.startingCapitalUsd;
  let entryPrice = null; // fill price of the open position (after buy fee)
  let entryIndex = null;
  let entryEquity = null;
  let peakEquity = cash;
  let maxDrawdownPct = 0;

  const pushCurve = (i, price) => {
    const equity = entryPrice === null ? cash : entryEquity * (price / entryPrice);
    if (equity > peakEquity) peakEquity = equity;
    const dd = ((peakEquity - equity) / peakEquity) * 100;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    result.equityCurve.push({
      t: timestamps ? timestamps[i] : i,
      equity: round2(equity),
      price,
    });
  };

  for (let i = 0; i < closes.length; i++) {
    const close = closes[i];

    if (entryPrice === null) {
      pushCurve(i, close);
      const slide = trailingLogReturnBps(closes, p.dipLookbackBars, i);
      if (slide === null || slide >= -p.dipThresholdBps) continue;
      if (cash <= 0) continue;
      // Buy all cash at the close, paying the per-side fee on the fill.
      entryPrice = close / feeFactor;
      entryIndex = i;
      entryEquity = cash;
      continue;
    }

    // Holding: exit on take profit, stop loss, or completed snap-back.
    const gainBps = (close / entryPrice - 1) * 10_000;
    const rebound = trailingLogReturnBps(closes, p.reboundLookbackBars, i);
    const takeProfit = gainBps >= p.takeProfitBps;
    const stoppedOut = gainBps <= -p.stopLossBps;
    const bouncedBack = rebound !== null && rebound > p.reboundThresholdBps;
    if (!takeProfit && !stoppedOut && !bouncedBack) {
      pushCurve(i, close);
      continue;
    }
    const reason = takeProfit ? 'take_profit' : stoppedOut ? 'stop_loss' : 'rebound';
    const exitPrice = close * feeFactor;
    const pnlUsd = entryEquity * (exitPrice / entryPrice - 1);
    cash = entryEquity + pnlUsd;
    result.trades.push({
      entryIndex,
      exitIndex: i,
      entryTime: timestamps ? timestamps[entryIndex] : entryIndex,
      exitTime: timestamps ? timestamps[i] : i,
      entryPrice: round6(entryPrice),
      exitPrice: round6(exitPrice),
      reason,
      pnlUsd: round2(pnlUsd),
      pnlPct: round2((pnlUsd / entryEquity) * 100),
      holdBars: i - entryIndex,
    });
    entryPrice = null;
    entryIndex = null;
    entryEquity = null;
    pushCurve(i, close);
  }

  // Close any open position at the last bar for reporting (marked, not a trade).
  const openPosition =
    entryPrice === null
      ? null
      : {
          entryIndex,
          entryTime: timestamps ? timestamps[entryIndex] : entryIndex,
          entryPrice: round6(entryPrice),
          unrealizedPct: round2(((closes[closes.length - 1] / entryPrice - 1) * 100)),
          holdBars: closes.length - 1 - entryIndex,
        };

  result.stats = summarize(result.trades, p.startingCapitalUsd, cash, maxDrawdownPct, openPosition);
  result.openPosition = openPosition;
  return result;
}

function emptyStats() {
  return {
    totalReturnPct: 0,
    totalReturnUsd: 0,
    winRatePct: null,
    numTrades: 0,
    wins: 0,
    losses: 0,
    maxDrawdownPct: 0,
    avgWinPct: null,
    avgLossPct: null,
    profitFactor: null,
    finalEquityUsd: 0,
  };
}

function summarize(trades, startingCapital, finalCash, maxDrawdownPct, openPosition) {
  const wins = trades.filter((t) => t.pnlUsd > 0);
  const losses = trades.filter((t) => t.pnlUsd <= 0);
  const grossWin = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  return {
    totalReturnPct: round2(((finalCash - startingCapital) / startingCapital) * 100),
    totalReturnUsd: round2(finalCash - startingCapital),
    finalEquityUsd: round2(finalCash),
    winRatePct: trades.length ? round1((wins.length / trades.length) * 100) : null,
    numTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    maxDrawdownPct: round2(maxDrawdownPct),
    avgWinPct: wins.length ? round2(wins.reduce((s, t) => s + t.pnlPct, 0) / wins.length) : null,
    avgLossPct: losses.length ? round2(losses.reduce((s, t) => s + t.pnlPct, 0) / losses.length) : null,
    profitFactor: grossLoss > 0 ? round2(grossWin / grossLoss) : wins.length ? Infinity : null,
    openPosition,
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}
function round1(n) {
  return Math.round(n * 10) / 10;
}
function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}
