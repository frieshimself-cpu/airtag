// Usage: node scripts/verify-ledger.js [path-or-url]
// Anyone can run this against the public API: node scripts/verify-ledger.js https://your-engine/api/ledger
import fs from 'node:fs';
import { verifyChain } from '../src/ledger.js';

const src = process.argv[2] || './data/ledger.jsonl';
const entries = /^https?:/.test(src)
  ? await (await fetch(src)).json()
  : fs.readFileSync(src, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const v = verifyChain(entries);
console.log(v.ok ? `✓ chain intact — ${v.length} entries, head ${v.head}` : `✗ BROKEN at #${v.at}: ${v.reason}`);
process.exit(v.ok ? 0 : 1);
