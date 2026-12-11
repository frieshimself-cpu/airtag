/* In-browser ledger verification. canonical() must stay byte-identical to
   engine/src/ledger.js — that is what makes the chain checkable by anyone. */
(function () {
  const GENESIS = '0'.repeat(64);
  function canonical(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  }
  function hashEntry(prev, body) { return window.sha256(prev + canonical(body)); }
  function checkOne(entry, expectedPrev) {
    const { hash, ...body } = entry;
    if (body.prevHash !== expectedPrev) return 'prevHash mismatch';
    if (hashEntry(expectedPrev, body) !== hash) return 'hash mismatch';
    return null;
  }
  window.GHVerify = { GENESIS, canonical, hashEntry, checkOne };
})();
