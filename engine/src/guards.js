/**
 * Hard limits that sit between the strategy and the chain. A decision that
 * fails any guard is dropped, never resized upward.
 *
 * The direction lock is the anti-wash-trading rule: once any of our wallets
 * buys, none of them may sell for DIRECTION_COOLDOWN_SEC (and vice versa).
 * That makes it impossible for two of our wallets to sit on both sides of the
 * same price move and fake volume.
 */
export function applyGuards(decision, st) {
  const { params: P, now, spentToday, lastDirection, lastDirectionAt } = st;
  if (decision.action === 'hold') return decision;

  if (lastDirection && lastDirection !== decision.action) {
    const left = P.directionCooldownSec * 1000 - (now - lastDirectionAt);
    if (left > 0) {
      return { action: 'hold', reason: `direction lock: last ${lastDirection}, ${Math.ceil(left / 1000)}s left`, blocked: decision };
    }
  }

  if (decision.action === 'buy') {
    const room = P.maxDailySol - spentToday;
    if (room < P.minTradeSol) return { action: 'hold', reason: 'daily cap reached', blocked: decision };
    if (decision.sol > room) decision = { ...decision, sol: room, reason: decision.reason + ' (trimmed to daily cap)' };
    if (decision.sol > P.maxTradeSol) decision = { ...decision, sol: P.maxTradeSol };
  }
  return decision;
}

export function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
