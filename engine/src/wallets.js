import fs from 'node:fs';
import path from 'node:path';
import { Keypair } from '@solana/web3.js';

export function readKeypair(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

export function writeKeypair(file, kp) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
}

/**
 * Executor wallets are every *.json keypair in WALLETS_DIR, sorted by file
 * name and labelled W01, W02, ... in that order.
 */
export function loadWallets(cfg) {
  const vault = { label: 'VAULT', role: 'vault', kp: readKeypair(cfg.creatorKeypair) };
  vault.address = vault.kp.publicKey.toBase58();

  if (!fs.existsSync(cfg.walletsDir)) throw new Error(`WALLETS_DIR ${cfg.walletsDir} not found — run: npm run wallets -- 8`);
  const files = fs.readdirSync(cfg.walletsDir).filter((f) => f.endsWith('.json')).sort();
  if (!files.length) throw new Error(`no executor wallets in ${cfg.walletsDir} — run: npm run wallets -- 8`);
  const executors = files.map((f, i) => {
    const kp = readKeypair(path.join(cfg.walletsDir, f));
    return { label: 'W' + String(i + 1).padStart(2, '0'), role: 'executor', kp, address: kp.publicKey.toBase58() };
  });
  checkPublished(executors.map((w) => w.address), cfg.publishedWallets);
  return { vault, executors };
}

/**
 * If a published wallet list exists (wallets.public.json), the loaded keypairs
 * must match it exactly and in order, so the wallets on the website are the ones trading.
 */
export function checkPublished(addresses, file) {
  if (!file || !fs.existsSync(file)) return;
  const published = JSON.parse(fs.readFileSync(file, 'utf8')).executors || [];
  const problems = [];
  if (published.length !== addresses.length) problems.push(`published ${published.length} wallets, found ${addresses.length} keypairs`);
  published.forEach((a, i) => {
    if (addresses[i] !== a) problems.push(`W${String(i + 1).padStart(2, '0')}: published ${a}, keypair is ${addresses[i] || 'missing'}`);
  });
  if (problems.length) throw new Error(`wallet keys don't match ${file}:\n  ` + problems.join('\n  '));
}

/** What gets published: labels, roles and addresses. Never key material. */
export function manifest({ vault, executors }) {
  return [vault, ...executors].map(({ label, role, address }) => ({ label, role, address }));
}
