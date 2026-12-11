import http from 'node:http';
import { totalsFrom } from './totals.js';
import { publicParams } from './config.js';
import { dayKey } from './guards.js';

/** Read-only public API. Exposes addresses, balances, the ledger and params — never keys. */
export function startServer(cfg, engine) {
  const snapshot = () => {
    const { ledger, wallets, balances, prices } = engine;
    const all = [wallets.vault, ...wallets.executors];
    // one sample per minute is plenty for the site chart
    const samples = [];
    let lastMin = -1;
    for (const s of prices) {
      const m = Math.floor(s.t / 60_000);
      if (m !== lastMin) { samples.push([s.t, s.p]); lastMin = m; } else samples[samples.length - 1] = [s.t, s.p];
    }
    return {
      version: 1,
      live: true,
      dryRun: cfg.dryRun,
      updatedAt: Date.now(),
      token: { mint: cfg.mint, ticker: cfg.ticker, decimals: engine.chain.decimals },
      strategy: { ...publicParams(cfg), lastDecision: engine.lastDecision, spentToday: engine.spentByDay[dayKey(Date.now())] || 0 },
      price: { sol: prices.at(-1)?.p ?? null, samples },
      wallets: all.map((w) => ({ label: w.label, role: w.role, address: w.address, ...(balances[w.address] || { sol: 0, tokens: 0 }) })),
      totals: totalsFrom(ledger.entries),
      ledger: { head: ledger.head, length: ledger.entries.length, recent: ledger.entries.slice(-150) },
    };
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, {
        'content-type': type,
        'access-control-allow-origin': cfg.corsOrigin,
        'cache-control': 'no-store',
      });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') return send(204, '');
    if (req.method !== 'GET') return send(405, { error: 'read-only' });
    if (url.pathname === '/api/health') return send(200, { ok: true, head: engine.ledger.head });
    if (url.pathname === '/api/state') return send(200, snapshot());
    if (url.pathname === '/api/ledger') return send(200, engine.ledger.since(Number(url.searchParams.get('from') || 0)));
    if (url.pathname === '/api/ledger.jsonl') return send(200, engine.ledger.entries.map((e) => JSON.stringify(e)).join('\n') + '\n', 'application/x-ndjson');
    send(404, { error: 'not found' });
  });
  server.listen(cfg.port, () => console.info(`[api] public API on :${cfg.port}  (/api/state, /api/ledger)`));
  return server;
}
