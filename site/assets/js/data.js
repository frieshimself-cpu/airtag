/* Data sources. Both return the same `state` shape as the engine's GET /api/state.
   LiveSource  → talks to the real engine + GeckoTerminal for candles.
   DemoSource  → a simulated world, used only when no API_URL is set, and
                 labelled DEMO everywhere on the page. */
(function () {
  const C = window.GH_CONFIG;
  const V = window.GHVerify;

  function totalsFrom(entries) {
    const t = { claimedSol: 0, fundedSol: 0, spentSol: 0, boughtTokens: 0, soldTokens: 0, receivedSol: 0, burnedTokens: 0, buys: 0, sells: 0, trades: 0 };
    for (const e of entries) {
      if (e.type === 'claim') t.claimedSol += e.sol;
      else if (e.type === 'fund') t.fundedSol += e.sol;
      else if (e.type === 'buy') { t.spentSol += e.sol; t.boughtTokens += e.tokens; t.buys++; t.trades++; }
      else if (e.type === 'sell') { t.soldTokens += e.tokens; t.receivedSol += e.sol; t.sells++; t.trades++; }
      else if (e.type === 'burn') t.burnedTokens += e.tokens;
    }
    return t;
  }

  function candlesFromSamples(samples, tfMin) {
    const ms = tfMin * 60_000;
    const out = [];
    for (const [t, p] of samples) {
      const b = Math.floor(t / ms) * ms;
      const last = out[out.length - 1];
      if (last && last.t === b) { last.h = Math.max(last.h, p); last.l = Math.min(last.l, p); last.c = p; }
      else out.push({ t: b, o: last ? last.c : p, h: Math.max(p, last ? last.c : p), l: Math.min(p, last ? last.c : p), c: p });
    }
    return out;
  }

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  }

  /* ── live ─────────────────────────────────────────────────── */
  class LiveSource {
    constructor(base) { this.base = base.replace(/\/$/, ''); this.kind = 'live'; this.pool = null; }
    state() { return getJSON(`${this.base}/api/state`); }
    fullLedger() { return getJSON(`${this.base}/api/ledger`); }
    async candles(tfMin, state) {
      const mint = state?.token?.mint || C.TOKEN.mint;
      if (mint) {
        try {
          if (!this.pool) {
            const pools = await getJSON(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools?page=1`);
            this.pool = pools.data?.[0]?.attributes?.address || null;
          }
          if (this.pool) {
            const [frame, agg] = tfMin >= 60 ? ['hour', tfMin / 60] : ['minute', tfMin];
            const j = await getJSON(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${this.pool}/ohlcv/${frame}?aggregate=${agg}&limit=300&currency=token&token=${mint}`);
            const list = (j.data?.attributes?.ohlcv_list || []).slice().reverse();
            if (list.length) return { unit: 'SOL', source: 'GeckoTerminal', candles: list.map(([t, o, h, l, c]) => ({ t: t * 1000, o, h, l, c })) };
          }
        } catch (e) { /* fall through to engine samples */ }
      }
      return { unit: 'SOL', source: 'engine price samples', candles: candlesFromSamples(state?.price?.samples || [], tfMin) };
    }
  }

  /* ── demo ─────────────────────────────────────────────────── */
  function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

  class DemoSource {
    constructor() {
      this.kind = 'demo';
      const r = (this.r = rng(0x9e3779b1));
      const addr = (suffix = '') => { let s = ''; for (let i = 0; i < 44 - suffix.length; i++) s += B58[Math.floor(r() * 58)]; return s + suffix; };
      this.mint = addr('pump');
      this.wallets = [{ label: 'VAULT', role: 'vault', address: addr(), sol: 0.02, tokens: 0 }];
      this.n = (C.WALLETS && C.WALLETS.length) || 8;
      for (let i = 1; i <= this.n; i++) this.wallets.push({ label: 'W' + String(i).padStart(2, '0'), role: 'executor', address: addr(), sol: 0, tokens: 0 });
      this.params = {
        mode: 'defend', minTradeSol: 0.01, maxTradeSol: 0.5, maxDailySol: 10, twapIntervalSec: 180, twapSliceFraction: 0.1,
        dipThresholdPct: 6, dipWindowMin: 20, idleBudgetSol: 2, mmBandPct: 10, mmEmaMin: 60, mmMaxSellPct: 5,
        directionCooldownSec: 600, slippageBps: 300, boughtTokens: 'hold', claimIntervalSec: 600, tickSec: 20, dryRun: false,
      };
      this.ledger = [];
      this.samples = [];
      this.rr = 0;
      this.pending = 0;
      this.lastDecision = null;
      this.seed();
    }

    sig() { let s = ''; for (let i = 0; i < 88; i++) s += B58[Math.floor(this.r() * 58)]; return s; }

    append(type, ts, data) {
      const prev = this.ledger.length ? this.ledger[this.ledger.length - 1].hash : V.GENESIS;
      const body = { seq: this.ledger.length, ts, type, ...data, prevHash: prev };
      const e = { ...body, hash: V.hashEntry(prev, body) };
      this.ledger.push(e);
      return e;
    }

    w(label) { return this.wallets.find((x) => x.label === label); }

    claim(ts) {
      const vault = this.wallets[0];
      const sol = +(0.08 + this.r() * 0.32).toFixed(6);
      this.append('claim', ts, { wallet: vault.address, label: 'VAULT', sol, sig: this.sig() });
      const per = +(sol / this.n).toFixed(6);
      for (let i = 1; i <= this.n; i++) {
        const w = this.wallets[i];
        w.sol += per;
        this.append('fund', ts + i * 900, { from: vault.address, to: w.address, label: w.label, sol: per, sig: this.sig() });
      }
    }

    buy(ts, price, reason) {
      const ex = this.wallets.slice(1);
      const budget = ex.reduce((a, w) => a + Math.max(0, w.sol - 0.006), 0);
      if (budget < 0.02) return null;
      let w = null;
      for (let i = 0; i < ex.length; i++) { const c = ex[(this.rr + i) % ex.length]; if (c.sol - 0.006 > 0.02) { w = c; this.rr = (this.rr + i + 1) % ex.length; break; } }
      if (!w) return null;
      const sol = +Math.min(w.sol - 0.006, 0.02 + this.r() * 0.12).toFixed(6);
      const tokens = (sol / price) * (0.985 - this.r() * 0.01);
      w.sol -= sol; w.tokens += tokens;
      return this.append('buy', ts, { wallet: w.address, label: w.label, sol, tokens: Math.round(tokens * 1e6) / 1e6, price: sol / tokens, sig: this.sig(), reason });
    }

    step(p) {
      // a jittery meme chart: noise + momentum + occasional dumps and sends,
      // pulled back toward a slowly rising trend so the preview never runs away
      this.trend = (this.trend || p) * 1.00018;
      const r = this.r();
      let drift = (this.r() - 0.5) * 0.028 + (this.mom || 0) + Math.log(this.trend / p) * 0.03;
      if (r < 0.012) drift -= 0.07 + this.r() * 0.08;
      else if (r < 0.022) drift += 0.06 + this.r() * 0.08;
      this.mom = (this.mom || 0) * 0.92 + drift * 0.06;
      return Math.max(4e-8, p * (1 + drift));
    }

    seed() {
      const now = Date.now();
      const start = now - 36 * 3600_000;
      this.append('manifest', start, { mint: this.mint, ticker: C.TOKEN.ticker, wallets: this.wallets.map(({ label, role, address }) => ({ label, role, address })), strategy: this.params, dryRun: false });
      let p = 2.1e-7;
      let lastBuy = 0;
      for (let t = start + 60_000; t <= now; t += 60_000) {
        p = this.step(p) * (1 + 0.00025); // slight upward drift — buy pressure
        this.samples.push([t, p]);
        if ((t - start) % (45 * 60_000) < 60_000) this.claim(t);
        const hi = Math.max(...this.samples.slice(-20).map((s) => s[1]));
        const dip = ((hi - p) / hi) * 100;
        if (dip >= this.params.dipThresholdPct && t - lastBuy > 4 * 60_000 && this.r() < 0.7) {
          if (this.buy(t, p, `defend: -${dip.toFixed(1)}% from 20m high`)) { lastBuy = t; p *= 1.01 + this.r() * 0.02; }
        }
      }
      this.price = p;
      this.lastBuy = lastBuy;
    }

    tick() {
      const now = Date.now();
      let p = this.step(this.price);
      const hi = Math.max(...this.samples.filter((s) => s[0] > now - 20 * 60_000).map((s) => s[1]), p);
      const dip = ((hi - p) / hi) * 100;
      this.samples.push([now, p]);
      while (this.samples[0][0] < now - 48 * 3600_000) this.samples.shift();
      let decision = { action: 'hold', reason: `defend: dip ${dip.toFixed(1)}% < ${this.params.dipThresholdPct}%` };
      if (this.r() < 0.06) this.claim(now);
      // in demo we buy a little more often than the real thresholds so there's something to watch
      if (dip >= 2.5 || this.r() < 0.28) {
        const reason = dip >= 2.5 ? `defend: -${dip.toFixed(1)}% from 20m high` : 'defend idle-overflow → twap slice 10% of budget';
        if (this.buy(now, p, reason)) { decision = { action: 'buy', reason }; p *= 1.004 + this.r() * 0.01; this.samples[this.samples.length - 1][1] = p; }
      }
      this.price = p;
      const budget = this.wallets.slice(1).reduce((a, w) => a + Math.max(0, w.sol - 0.006), 0);
      this.lastDecision = { at: now, ...decision, budgetSol: budget, price: p };
    }

    async state() {
      this.tick();
      return {
        version: 1, live: false, demo: true, dryRun: false, updatedAt: Date.now(),
        token: { mint: this.mint, ticker: C.TOKEN.ticker, decimals: 6 },
        strategy: { ...this.params, lastDecision: this.lastDecision },
        price: { sol: this.price, samples: this.samples },
        wallets: this.wallets.map((w) => ({ ...w })),
        totals: totalsFrom(this.ledger),
        ledger: { head: this.ledger[this.ledger.length - 1].hash, length: this.ledger.length, recent: this.ledger.slice(-150) },
      };
    }
    async fullLedger() { return this.ledger.slice(); }
    async candles(tfMin) { return { unit: 'SOL', source: 'simulated', candles: candlesFromSamples(this.samples, tfMin) }; }
  }

  /* ── real on-chain balances for the published wallets ─────── */
  async function rpc(method, params) {
    const r = await fetch(C.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  }
  async function chainWallets(list, mint) {
    const res = await rpc('getMultipleAccounts', [list.map((w) => w.address), { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
    const out = list.map((w, i) => ({ ...w, sol: (res.value[i]?.lamports || 0) / 1e9, tokens: 0 }));
    if (mint) {
      await Promise.all(out.map(async (w) => {
        try {
          const t = await rpc('getTokenAccountsByOwner', [w.address, { mint }, { encoding: 'jsonParsed' }]);
          w.tokens = t.value.reduce((a, x) => a + Number(x.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
        } catch { /* leave 0 */ }
      }));
    }
    return out;
  }

  window.GHData = { LiveSource, DemoSource, totalsFrom, candlesFromSamples, chainWallets };
})();
