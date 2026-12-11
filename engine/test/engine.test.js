import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Keypair } from '@solana/web3.js';
import { Engine } from '../src/engine.js';
import { Ledger, verifyChain } from '../src/ledger.js';

const quiet = { info() {}, warn() {} };
const mkLedger = () => new Ledger(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')), 'l.jsonl'));
const w = (label, role) => { const kp = Keypair.generate(); return { label, role, kp, address: kp.publicKey.toBase58() }; };

function fakeChain(prices) {
  let i = 0;
  return {
    decimals: 6,
    solBalance: async () => 0,
    tokenBalance: async () => 0,
    fromRaw: (r) => Number(r) / 1e6,
    price: async () => prices[Math.min(i++, prices.length - 1)],
    quoteBuy: async (sol) => ({ outAmount: String(Math.floor((sol / prices[Math.min(i - 1, prices.length - 1)]) * 1e6)) }),
    quoteSell: async (tokens) => ({ outAmount: String(Math.floor(tokens * prices[Math.min(i - 1, prices.length - 1)] * 1e9)) }),
  };
}

function cfg(over = {}) {
  return {
    mint: 'MINT', ticker: 'T', dryRun: true, gasReserveSol: 0.02, walletGasSol: 0.006, slippageBps: 300, boughtTokens: 'hold',
    tickSec: 20, claim: { mode: 'none', intervalSec: 600, minClaimSol: 0.005 },
    strategy: { mode: 'buyback', minTradeSol: 0.01, maxTradeSol: 0.5, maxDailySol: 5, twapIntervalSec: 0, twapSliceFraction: 0.1,
      dipThresholdPct: 6, dipWindowMin: 20, idleBudgetSol: 2, mmBandPct: 10, mmEmaMin: 60, mmMaxSellPct: 5, directionCooldownSec: 600 },
    ...over,
  };
}

test('dry-run engine publishes a manifest then logs buys round-robin across wallets', async () => {
  process.env.DRY_RUN_BUDGET_SOL = '3';
  const wallets = { vault: w('VAULT', 'vault'), executors: [w('W01', 'executor'), w('W02', 'executor'), w('W03', 'executor')] };
  const ledger = mkLedger();
  const e = new Engine(cfg(), fakeChain([1e-6]), ledger, wallets, quiet);
  e.publishManifest();
  e.publishManifest(); // unchanged → not duplicated
  for (let k = 0; k < 3; k++) await e.tick();
  const types = ledger.entries.map((x) => x.type);
  assert.deepEqual(types, ['manifest', 'buy', 'buy', 'buy']);
  assert.deepEqual(ledger.entries.slice(1).map((x) => x.label), ['W01', 'W02', 'W03']);
  assert.ok(ledger.entries.slice(1).every((x) => x.dryRun && x.sig === null));
  assert.ok(verifyChain(ledger.entries).ok);
  assert.equal(ledger.entries[0].wallets.length, 4);
  assert.ok(!JSON.stringify(ledger.entries).includes('secretKey'));
});

test('restart restores direction lock and daily spend from the ledger', async () => {
  const ledger = mkLedger();
  ledger.append('buy', { sol: 4.9, tokens: 1, label: 'W01' });
  const wallets = { vault: w('VAULT', 'vault'), executors: [w('W01', 'executor')] };
  const e = new Engine(cfg(), fakeChain([1e-6]), ledger, wallets, quiet);
  assert.equal(e.lastDirection, 'buy');
  await e.tick();
  // only 0.1 SOL of room left under the 5 SOL daily cap
  const last = ledger.entries.at(-1);
  assert.equal(last.type, 'buy');
  assert.ok(last.sol <= 0.1 + 1e-9);
  await e.tick();
  assert.equal(ledger.entries.at(-1), last, 'cap reached → no further buys');
  assert.match(e.lastDecision.reason, /daily cap/);
});
