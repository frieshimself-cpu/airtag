// Usage: npm run import-creator   then paste the creator wallet's base58 secret key and press enter.
// Reads from stdin so the key never lands in shell history.
import readline from 'node:readline';
import bs58 from 'bs58';
import { Keypair } from '@solana/web3.js';
import { writeKeypair } from '../src/wallets.js';
import 'dotenv/config';

const file = process.env.CREATOR_KEYPAIR || './keys/creator.json';
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
process.stdout.write('paste base58 secret key: ');
rl.once('line', (line) => {
  const kp = Keypair.fromSecretKey(bs58.decode(line.trim()));
  writeKeypair(file, kp);
  console.log(`\nwrote ${file} for ${kp.publicKey.toBase58()}`);
  rl.close();
});
