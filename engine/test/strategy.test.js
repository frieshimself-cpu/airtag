import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../src/strategy.js';
import { applyGuards } from '../src/guards.js';

const P = {
  mode: 'defend', minTradeSol: 0.01, maxTradeSol: 0.5, maxDailySol: 5,
  twapIntervalSec: 180, twapSliceFraction: 0.1, dipThresholdPct: 6, dipWindowMin: 20,
  idleBudgetSol: 2, mmBandPct: 10, mmEmaMin: 60, mmMaxSellPct: 5, directionCooldownSec: 600,
};
const now = 10_000_000;
const series = (...ps) => ps.map((p, i) => ({ t: now - (ps.length - 1 - i) * 60_000, p }));

test('holds with no price', () => {
  assert.equal(decide({ params: P, now, budgetSol: 1, inventory: 0, prices: [], lastBuyAt: 0 }).action, 'hold');
});

test('buyback: buys a TWAP slice, then waits for the interval', () => {
  const p = { ...P, mode: 'buyback' };
  const d = decide({ params: p, now, budgetSol: 1, inventory: 0, prices: series(1), lastBuyAt: 0 });
  assert.equal(d.action, 'buy');
  assert.equal(d.sol, 0.1);
  assert.equal(decide({ params: p, now, budgetSol: 1, inventory: 0, prices: series(1), lastBuyAt: now - 10_000 }).action, 'hold');
});

test('buyback: slice clamps to min and max trade', () => {
  const p = { ...P, mode: 'buyback' };
  assert.equal(decide({ params: p, now, budgetSol: 50, inventory: 0, prices: series(1), lastBuyAt: 0 }).sol, 0.5);
  assert.equal(decide({ params: p, now, budgetSol: 0.05, inventory: 0, prices: series(1), lastBuyAt: 0 }).sol, 0.01);
  assert.equal(decide({ params: p, now, budgetSol: 0.005, inventory: 0, prices: series(1), lastBuyAt: 0 }).action, 'hold');
});

test('defend: ignores small dips, buys real ones scaled by depth', () => {
  assert.equal(decide({ params: P, now, budgetSol: 1, inventory: 0, prices: series(100, 97), lastBuyAt: 0 }).action, 'hold');
  const d1 = decide({ params: P, now, budgetSol: 1, inventory: 0, prices: series(100, 94), lastBuyAt: 0 });
  assert.equal(d1.action, 'buy');
  assert.ok(Math.abs(d1.sol - 0.25) < 1e-9);
  const d2 = decide({ params: P, now, budgetSol: 1, inventory: 0, prices: series(100, 88), lastBuyAt: 0 });
  assert.ok(Math.abs(d2.sol - 0.5) < 1e-9);
});

test('defend: dip outside the window does not count', () => {
  const prices = [{ t: now - 60 * 60_000, p: 100 }, { t: now, p: 90 }];
  assert.equal(decide({ params: P, now, budgetSol: 1, inventory: 0, prices, lastBuyAt: 0 }).action, 'hold');
});

test('defend: idle budget overflow falls back to TWAP', () => {
  const d = decide({ params: P, now, budgetSol: 3, inventory: 0, prices: series(100, 100), lastBuyAt: 0 });
  assert.equal(d.action, 'buy');
  assert.match(d.reason, /idle-overflow/);
});

test('mm: buys below band, sells above band, holds inside', () => {
  const p = { ...P, mode: 'mm' };
  const flat = Array.from({ length: 30 }, () => 100);
  assert.equal(decide({ params: p, now, budgetSol: 1, inventory: 0, prices: series(...flat, 85), lastBuyAt: 0 }).action, 'buy');
  const s = decide({ params: p, now, budgetSol: 1, inventory: 1000, prices: series(...flat, 120), lastBuyAt: 0 });
  assert.equal(s.action, 'sell');
  assert.ok(s.tokens <= 1000 * 0.05);
  assert.equal(decide({ params: p, now, budgetSol: 1, inventory: 1000, prices: series(...flat, 102), lastBuyAt: 0 }).action, 'hold');
  assert.equal(decide({ params: p, now, budgetSol: 1, inventory: 0, prices: series(...flat, 120), lastBuyAt: 0 }).action, 'hold');
});

test('guards: direction lock blocks flipping buy→sell inside cooldown', () => {
  const g = (d, lastDirection, ago) => applyGuards(d, { params: P, now, spentToday: 0, lastDirection, lastDirectionAt: now - ago });
  assert.equal(g({ action: 'sell', tokens: 10 }, 'buy', 60_000).action, 'hold');
  assert.equal(g({ action: 'sell', tokens: 10 }, 'buy', 700_000).action, 'sell');
  assert.equal(g({ action: 'buy', sol: 0.1 }, 'sell', 60_000).action, 'hold');
  assert.equal(g({ action: 'buy', sol: 0.1 }, 'buy', 1_000).action, 'buy');
});

test('guards: daily cap trims then blocks', () => {
  const g = (sol, spentToday) => applyGuards({ action: 'buy', sol }, { params: P, now, spentToday, lastDirection: null, lastDirectionAt: 0 });
  assert.equal(g(0.5, 4.8).sol.toFixed(2), '0.20');
  assert.equal(g(0.5, 4.995).action, 'hold');
});
