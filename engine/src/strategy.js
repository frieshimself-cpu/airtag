/**
 * Pure decision logic. No I/O — everything it needs is passed in, so it is
 * fully unit-tested (test/strategy.test.js).
 *
 * Modes
 *  buyback – steady TWAP: spend a slice of the budget every TWAP_INTERVAL_SEC.
 *  defend  – sit on the budget and buy dips: when price falls DIP_THRESHOLD_PCT
 *            below the window high, buy, sized by how deep the dip is. If the
 *            budget piles up past IDLE_BUDGET_SOL it falls back to TWAP.
 *  mm      – two-sided band around an EMA: buy below the band, sell a small
 *            slice of inventory above it. Sells hit outside buyers only; the
 *            direction lock (guards.js) stops our wallets trading against each
 *            other.
 */

export function ema(samples, windowMs, now) {
  const pts = samples.filter((s) => s.t >= now - windowMs);
  if (!pts.length) return null;
  const alpha = 2 / (pts.length + 1);
  let e = pts[0].p;
  for (let i = 1; i < pts.length; i++) e = alpha * pts[i].p + (1 - alpha) * e;
  return e;
}

export function windowHigh(samples, windowMs, now) {
  let hi = null;
  for (const s of samples) if (s.t >= now - windowMs && (hi === null || s.p > hi)) hi = s.p;
  return hi;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/**
 * @param {object} s
 * @param {object} s.params      cfg.strategy
 * @param {number} s.now         ms
 * @param {number} s.budgetSol   spendable SOL across executor wallets
 * @param {number} s.inventory   tokens held across executor wallets (UI units)
 * @param {{t:number,p:number}[]} s.prices  price samples, SOL per token
 * @param {number} s.lastBuyAt   ms of last buy (0 if never)
 * @returns {{action:'buy',sol:number,reason:string}|{action:'sell',tokens:number,reason:string}|{action:'hold',reason:string}}
 */
export function decide(s) {
  const { params: P, now, budgetSol, inventory, prices, lastBuyAt } = s;
  const price = prices.length ? prices[prices.length - 1].p : null;
  if (price === null) return { action: 'hold', reason: 'no price yet' };

  const twap = () => {
    if (now - (lastBuyAt || 0) < P.twapIntervalSec * 1000) return { action: 'hold', reason: 'twap: waiting for next slice' };
    const sol = clamp(budgetSol * P.twapSliceFraction, P.minTradeSol, P.maxTradeSol);
    if (sol > budgetSol || sol < P.minTradeSol) return { action: 'hold', reason: 'twap: budget below min trade' };
    return { action: 'buy', sol, reason: `twap slice ${(P.twapSliceFraction * 100).toFixed(0)}% of budget` };
  };

  if (P.mode === 'buyback') return twap();

  if (P.mode === 'defend') {
    const hi = windowHigh(prices, P.dipWindowMin * 60_000, now);
    const dipPct = hi ? ((hi - price) / hi) * 100 : 0;
    if (dipPct >= P.dipThresholdPct) {
      // 1x threshold → 25% of budget, 2x → 50%, 4x+ → 100% (capped by MAX_TRADE_SOL)
      const frac = clamp(0.25 * (dipPct / P.dipThresholdPct), 0.25, 1);
      const sol = clamp(budgetSol * frac, P.minTradeSol, P.maxTradeSol);
      if (sol > budgetSol) return { action: 'hold', reason: `dip ${dipPct.toFixed(1)}% but budget too small` };
      if (now - (lastBuyAt || 0) < 30_000) return { action: 'hold', reason: 'dip: spacing buys 30s' };
      return { action: 'buy', sol, reason: `defend: -${dipPct.toFixed(1)}% from ${P.dipWindowMin}m high` };
    }
    if (budgetSol >= P.idleBudgetSol) {
      const d = twap();
      if (d.action === 'buy') d.reason = `defend idle-overflow → ${d.reason}`;
      return d;
    }
    return { action: 'hold', reason: `defend: dip ${dipPct.toFixed(1)}% < ${P.dipThresholdPct}%` };
  }

  // mm
  const mid = ema(prices, P.mmEmaMin * 60_000, now);
  if (!mid) return { action: 'hold', reason: 'mm: warming up ema' };
  const dev = ((price - mid) / mid) * 100;
  if (dev <= -P.mmBandPct) {
    const sol = clamp(budgetSol * 0.2, P.minTradeSol, P.maxTradeSol);
    if (sol > budgetSol) return { action: 'hold', reason: 'mm: below band, budget too small' };
    return { action: 'buy', sol, reason: `mm: ${dev.toFixed(1)}% below ema` };
  }
  if (dev >= P.mmBandPct && inventory > 0) {
    const tokens = inventory * (P.mmMaxSellPct / 100);
    if (tokens * price < P.minTradeSol) return { action: 'hold', reason: 'mm: sell slice below min trade' };
    const capped = Math.min(tokens, P.maxTradeSol / price);
    return { action: 'sell', tokens: capped, reason: `mm: +${dev.toFixed(1)}% above ema` };
  }
  return { action: 'hold', reason: `mm: inside band (${dev.toFixed(1)}%)` };
}
