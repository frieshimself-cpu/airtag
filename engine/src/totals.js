/** Aggregate public totals from ledger entries. Mirrored in the site for demo mode. */
export function totalsFrom(entries) {
  const t = { claimedSol: 0, fundedSol: 0, spentSol: 0, boughtTokens: 0, soldTokens: 0, receivedSol: 0, burnedTokens: 0, buys: 0, sells: 0, trades: 0 };
  for (const e of entries) {
    if (e.type === 'claim') t.claimedSol += e.sol;
    else if (e.type === 'fund') t.fundedSol += e.sol;
    else if (e.type === 'buy') { t.spentSol += e.sol; t.boughtTokens += e.tokens; t.buys++; t.trades++; }
    else if (e.type === 'sell') { t.soldTokens += e.tokens; t.receivedSol += e.sol; t.sells++; t.trades++; }
    else if (e.type === 'burn') t.burnedTokens += e.tokens;
  }
  return t;
}
