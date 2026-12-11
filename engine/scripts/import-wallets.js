// Usage: npm run import-wallets
// Paste the base58 secret keys of your market-making wallets, one per line, in the
// same order as wallets.public.json (W01 first). Finish with an empty line or Ctrl-D.
// Keys are read from stdin, so they never land in shell history.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import bs58 from 'bs58';
import { Keypair } from '@solana/web3.js';
import { writeKeypair, checkPublished } from '../src/wallets.js';
import 'dotenv/config';

const dir = process.env.WALLETS_DIR || './keys/wallets';
const published = process.env.PUBLISHED_WALLETS || './wallets.public.json';
const expected = fs.existsSync(published) ? JSON.parse(fs.readFileSync(published, 'utf8')).executors : null;

const rl = readline.createInterface({ input: process.stdin, terminal: false });
const keys = [];
console.log(`paste ${expected ? expected.length : 'your'} base58 secret keys, one per line (W01 first), then an empty line:`);
rl.on('line', (l) => { if (!l.trim()) return rl.close(); keys.push(l.trim()); });
rl.on('close', () => {
  const kps = keys.map((k, i) => {
    try { return Keypair.fromSecretKey(bs58.decode(k)); } catch { console.error(`line ${i + 1} is not a valid base58 secret key`); process.exit(1); }
  });
  try { checkPublished(kps.map((k) => k.publicKey.toBase58()), published); }
  catch (e) { console.error('\n✗ ' + e.message + '\n\nNothing written.'); process.exit(1); }
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) fs.renameSync(path.join(dir, f), path.join(dir, f + '.bak'));
  kps.forEach((kp, i) => writeKeypair(path.join(dir, `w${String(i + 1).padStart(2, '0')}.json`), kp));
  console.log(`\n✓ wrote ${kps.length} keypairs to ${dir}, matching ${expected ? published : 'no published list'}`);
  kps.forEach((kp, i) => console.log(`  W${String(i + 1).padStart(2, '0')}  ${kp.publicKey.toBase58()}`));
});
