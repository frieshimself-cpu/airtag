import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Append-only, hash-chained public ledger.
 *
 * hash = sha256( prevHash + canonical(entry without `hash`) )
 *
 * The website re-computes this chain in the browser (site/assets/js/verify.js
 * uses the exact same canonical() rules), so anyone can check that history was
 * never edited or reordered. Every trade entry also carries its on-chain
 * signature, so each line can be checked against Solana itself.
 */

export const GENESIS = '0'.repeat(64);

/** Deterministic JSON: object keys sorted, no whitespace. Must match site/assets/js/verify.js */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}

export function hashEntry(prevHash, body) {
  return createHash('sha256').update(prevHash + canonical(body)).digest('hex');
}

export function verifyChain(entries) {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const { hash, ...body } = entries[i];
    if (body.seq !== i) return { ok: false, at: i, reason: 'sequence gap' };
    if (body.prevHash !== prev) return { ok: false, at: i, reason: 'prevHash mismatch' };
    if (hashEntry(prev, body) !== hash) return { ok: false, at: i, reason: 'hash mismatch' };
    prev = hash;
  }
  return { ok: true, head: prev, length: entries.length };
}

export class Ledger {
  constructor(file) {
    this.file = file;
    this.entries = [];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      this.entries = lines.map((l) => JSON.parse(l));
      const v = verifyChain(this.entries);
      if (!v.ok) throw new Error(`ledger ${file} failed verification at #${v.at}: ${v.reason}`);
    }
  }
  get head() {
    return this.entries.length ? this.entries[this.entries.length - 1].hash : GENESIS;
  }
  append(type, data) {
    const body = { seq: this.entries.length, ts: Date.now(), type, ...data, prevHash: this.head };
    const entry = { ...body, hash: hashEntry(body.prevHash, body) };
    fs.appendFileSync(this.file, JSON.stringify(entry) + '\n');
    this.entries.push(entry);
    return entry;
  }
  since(seq = 0) {
    return this.entries.slice(Math.max(0, seq));
  }
}
