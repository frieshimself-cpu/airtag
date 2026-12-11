import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Ledger, verifyChain, canonical } from '../src/ledger.js';
import { totalsFrom } from '../src/totals.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')), 'ledger.jsonl');

test('canonical sorts keys and drops undefined', () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 3, c: undefined }] }), '{"a":[2,{"d":3}],"b":1}');
});

test('ledger chains, persists, reloads and verifies', () => {
  const f = tmp();
  const l = new Ledger(f);
  l.append('claim', { sol: 1.5 });
  l.append('buy', { sol: 0.2, tokens: 1000 });
  const l2 = new Ledger(f);
  assert.equal(l2.entries.length, 2);
  assert.equal(l2.head, l.head);
  assert.ok(verifyChain(l2.entries).ok);
});

test('tampering with any entry breaks verification and refuses to load', () => {
  const f = tmp();
  const l = new Ledger(f);
  l.append('buy', { sol: 0.2, tokens: 1000 });
  l.append('buy', { sol: 0.3, tokens: 1500 });
  const lines = fs.readFileSync(f, 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  lines[0].sol = 0.02;
  assert.equal(verifyChain(lines).ok, false);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join('\n') + '\n');
  assert.throws(() => new Ledger(f), /failed verification/);
});

test('totals aggregate by type', () => {
  const t = totalsFrom([
    { type: 'claim', sol: 2 }, { type: 'fund', sol: 1 }, { type: 'buy', sol: 0.5, tokens: 100 },
    { type: 'sell', sol: 0.2, tokens: 30 }, { type: 'burn', tokens: 70 },
  ]);
  assert.deepEqual(t, { claimedSol: 2, fundedSol: 1, spentSol: 0.5, boughtTokens: 100, soldTokens: 30, receivedSol: 0.2, burnedTokens: 70, buys: 1, sells: 1, trades: 2 });
});

import { checkPublished } from '../src/wallets.js';
test('published wallet list must match loaded keypairs exactly and in order', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')), 'pub.json');
  fs.writeFileSync(f, JSON.stringify({ executors: ['A', 'B'] }));
  assert.doesNotThrow(() => checkPublished(['A', 'B'], f));
  assert.throws(() => checkPublished(['B', 'A'], f), /W01: published A/);
  assert.throws(() => checkPublished(['A'], f), /published 2 wallets, found 1/);
  assert.doesNotThrow(() => checkPublished(['X'], f + '.missing'));
});
