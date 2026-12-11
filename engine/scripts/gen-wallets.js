// Usage: npm run wallets -- <count>      creates keys/wallets/w01.json … (skips existing)
import fs from 'node:fs';
import path from 'node:path';
import { Keypair } from '@solana/web3.js';
import { writeKeypair } from '../src/wallets.js';
import 'dotenv/config';

const n = Number(process.argv[2] || 8);
const dir = process.env.WALLETS_DIR || './keys/wallets';
fs.mkdirSync(dir, { recursive: true });
for (let i = 1; i <= n; i++) {
  const f = path.join(dir, `w${String(i).padStart(2, '0')}.json`);
  if (fs.existsSync(f)) { console.log(`exists  ${f}`); continue; }
  const kp = Keypair.generate();
  writeKeypair(f, kp);
  console.log(`W${String(i).padStart(2, '0')}  ${kp.publicKey.toBase58()}`);
}
console.log(`\nBack up ${dir} somewhere safe. These addresses get published; the files never do.`);
