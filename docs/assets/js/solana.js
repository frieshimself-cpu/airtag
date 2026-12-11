/* Minimal Solana helpers for the browser: base58 and associated-token-account
   derivation. This lets the page read token balances with a plain
   getMultipleAccounts call, which free public RPCs allow. */
(function () {
  const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const MAP = Object.fromEntries([...ALPHA].map((c, i) => [c, BigInt(i)]));

  function b58decode(s) {
    let n = 0n;
    for (const c of s) { if (!(c in MAP)) throw new Error('bad base58'); n = n * 58n + MAP[c]; }
    const bytes = [];
    while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
    for (const c of s) { if (c === '1') bytes.unshift(0); else break; }
    return Uint8Array.from(bytes);
  }
  function b58encode(b) {
    let n = 0n;
    for (const x of b) n = (n << 8n) + BigInt(x);
    let s = '';
    while (n > 0n) { s = ALPHA[Number(n % 58n)] + s; n /= 58n; }
    for (const x of b) { if (x === 0) s = '1' + s; else break; }
    return s;
  }

  // ed25519 curve membership: a valid PDA must NOT be on the curve.
  const P = 2n ** 255n - 19n;
  const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  const mod = (a) => ((a % P) + P) % P;
  const pow = (b, e) => { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; } return r; };
  function onCurve(bytes) {
    let y = 0n;
    for (let i = 31; i >= 0; i--) y = (y << 8n) + BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
    const sign = bytes[31] >> 7;
    if (y >= P) return false;
    const y2 = (y * y) % P;
    const x2 = mod((y2 - 1n) * pow(D * y2 + 1n, P - 2n));
    if (x2 === 0n) return sign === 0;
    return pow(x2, (P - 1n) / 2n) === 1n;
  }

  const enc = new TextEncoder();
  async function findPda(seeds, programId) {
    const prog = b58decode(programId);
    for (let bump = 255; bump >= 0; bump--) {
      const parts = [...seeds, Uint8Array.of(bump), prog, enc.encode('ProgramDerivedAddress')];
      const buf = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
      let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
      if (!onCurve(h)) return b58encode(h);
    }
    throw new Error('no PDA');
  }

  const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
  const ata = (owner, mint, tokenProgram) => findPda([b58decode(owner), b58decode(tokenProgram), b58decode(mint)], ATA_PROGRAM);

  window.GHSol = { b58decode, b58encode, onCurve, findPda, ata };
})();
