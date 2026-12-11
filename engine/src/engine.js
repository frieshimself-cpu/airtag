import { decide } from './strategy.js';
import { applyGuards, dayKey } from './guards.js';
import { manifest } from './wallets.js';
import { publicParams } from './config.js';

const DAY = 86_400_000;
const r6 = (x) => Math.round(x * 1e6) / 1e6;

export class Engine {
  constructor(cfg, chain, ledger, wallets, log = console) {
    this.cfg = cfg;
    this.chain = chain;
    this.ledger = ledger;
    this.wallets = wallets; // { vault, executors }
    this.log = log;
    this.prices = []; // {t, p} SOL per token
    this.balances = {}; // address -> {sol, tokens}
    this.lastDecision = null;
    this.lastClaimAt = 0;
    this.rr = 0;
    this.busy = false;
    this.virtual = cfg.dryRun ? Object.fromEntries(wallets.executors.map((w) => [w.address, { sol: Number(process.env.DRY_RUN_BUDGET_SOL || 1) / wallets.executors.length, tokens: 0 }])) : null;
    this.restore();
  }

  /** Rebuild trading memory from the ledger so restarts can't reset caps or the direction lock. */
  restore() {
    this.lastBuyAt = 0;
    this.lastDirection = null;
    this.lastDirectionAt = 0;
    this.pendingDistribution = 0;
    this.spentByDay = {};
    for (const e of this.ledger.entries) {
      if (e.type === 'buy' || e.type === 'sell') {
        this.lastDirection = e.type;
        this.lastDirectionAt = e.ts;
        if (e.type === 'buy') {
          this.lastBuyAt = e.ts;
          const k = dayKey(e.ts);
          this.spentByDay[k] = (this.spentByDay[k] || 0) + e.sol;
        }
      }
      if (e.type === 'claim') { this.pendingDistribution += e.sol; this.lastClaimAt = e.ts; }
      if (e.type === 'fund') this.pendingDistribution -= e.sol;
    }
    this.pendingDistribution = Math.max(0, this.pendingDistribution);
  }

  /** Commit the current wallet set to the chain whenever it changes, before any trade. */
  publishManifest() {
    const wallets = manifest(this.wallets);
    const prev = [...this.ledger.entries].reverse().find((e) => e.type === 'manifest');
    if (prev && JSON.stringify(prev.wallets) === JSON.stringify(wallets) && prev.mint === this.cfg.mint) return;
    this.ledger.append('manifest', { mint: this.cfg.mint, ticker: this.cfg.ticker, wallets, strategy: publicParams(this.cfg), dryRun: this.cfg.dryRun });
    this.log.info(`[ledger] published wallet manifest (${wallets.length} wallets)`);
  }

  async samplePrice() {
    const p = await this.chain.price();
    const now = Date.now();
    this.prices.push({ t: now, p });
    while (this.prices.length && this.prices[0].t < now - DAY) this.prices.shift();
    return p;
  }

  async refreshBalances() {
    const all = [this.wallets.vault, ...this.wallets.executors];
    await Promise.all(all.map(async (w) => {
      if (this.virtual?.[w.address]) { this.balances[w.address] = { ...this.virtual[w.address] }; return; }
      const [sol, tokens] = await Promise.all([this.chain.solBalance(w.address), this.chain.tokenBalance(w.address)]);
      this.balances[w.address] = { sol, tokens };
    }));
  }

  spendable(w) { return Math.max(0, (this.balances[w.address]?.sol || 0) - this.cfg.walletGasSol); }
  tokensOf(w) { return this.balances[w.address]?.tokens || 0; }

  async maybeClaim(now) {
    if (this.cfg.dryRun) return;
    if (now - this.lastClaimAt < this.cfg.claim.intervalSec * 1000) return;
    this.lastClaimAt = now;
    const { vault } = this.wallets;

    if (this.cfg.claim.mode === 'pumpportal') {
      try {
        const sig = await this.chain.claimCreatorFees(vault.kp);
        const s = await this.chain.settle(sig, vault.address);
        const claimed = r6(s.solDelta);
        if (claimed > 0) {
          this.ledger.append('claim', { wallet: vault.address, label: vault.label, sol: claimed, sig, slot: s.slot });
          this.pendingDistribution += claimed;
          this.log.info(`[claim] +${claimed} SOL creator rewards (${sig})`);
        }
      } catch (e) {
        // "nothing to claim" is normal; only surface real failures
        if (!/no.*fee|nothing|0x1771|insufficient/i.test(e.message)) this.log.warn(`[claim] ${e.message}`);
      }
    } else {
      // CLAIM_MODE=none: VAULT is a dedicated wallet that only ever receives creator rewards.
      const bal = await this.chain.solBalance(vault.address);
      const fresh = r6(bal - this.cfg.gasReserveSol - this.pendingDistribution);
      if (fresh >= this.cfg.claim.minClaimSol) {
        this.ledger.append('claim', { wallet: vault.address, label: vault.label, sol: fresh, sig: null, note: 'manual deposit to vault' });
        this.pendingDistribution += fresh;
      }
    }
    await this.distribute();
  }

  /** Split claimed rewards evenly across executor wallets. Only claimed SOL is ever moved. */
  async distribute() {
    const { vault, executors } = this.wallets;
    const vaultSol = await this.chain.solBalance(vault.address);
    const amount = Math.min(this.pendingDistribution, vaultSol - this.cfg.gasReserveSol);
    if (amount < this.cfg.claim.minClaimSol) return;
    const per = r6(amount / executors.length);
    if (per <= 0.0001) return;
    for (const w of executors) {
      try {
        const sig = await this.chain.transfer(vault.kp, w.address, per);
        this.ledger.append('fund', { from: vault.address, to: w.address, label: w.label, sol: per, sig });
        this.pendingDistribution = Math.max(0, this.pendingDistribution - per);
      } catch (e) {
        this.log.warn(`[fund] ${w.label}: ${e.message}`);
      }
    }
  }

  pickBuyer(sol) {
    const ex = this.wallets.executors;
    for (let i = 0; i < ex.length; i++) {
      const w = ex[(this.rr + i) % ex.length];
      if (this.spendable(w) >= sol) { this.rr = (this.rr + i + 1) % ex.length; return { w, sol }; }
    }
    const best = [...ex].sort((a, b) => this.spendable(b) - this.spendable(a))[0];
    const s = this.spendable(best);
    return s >= this.cfg.strategy.minTradeSol ? { w: best, sol: s } : null;
  }

  pickSeller() {
    return [...this.wallets.executors].sort((a, b) => this.tokensOf(b) - this.tokensOf(a))[0];
  }

  async execute(d, price) {
    if (d.action === 'buy') {
      const pick = this.pickBuyer(d.sol);
      if (!pick) return;
      const { w, sol } = pick;
      if (this.cfg.dryRun) {
        const q = await this.chain.quoteBuy(sol);
        const tokens = this.chain.fromRaw(BigInt(q.outAmount));
        this.virtual[w.address].sol -= sol;
        this.virtual[w.address].tokens += tokens;
        this.record('buy', w, { sol: r6(sol), tokens, price: sol / tokens, sig: null, dryRun: true, reason: d.reason });
        return;
      }
      const sig = await this.chain.swap(w.kp, await this.chain.quoteBuy(sol));
      const s = await this.chain.settle(sig, w.address);
      const spent = r6(-s.solDelta);
      this.record('buy', w, { sol: spent, tokens: s.tokenDelta, price: spent / s.tokenDelta, sig, slot: s.slot, reason: d.reason });
      if (this.cfg.boughtTokens === 'burn' && s.tokenDelta > 0) {
        const bsig = await this.chain.burn(w.kp, s.tokenDelta);
        this.ledger.append('burn', { wallet: w.address, label: w.label, tokens: s.tokenDelta, sig: bsig });
      }
    } else if (d.action === 'sell') {
      const w = this.pickSeller();
      const tokens = Math.min(d.tokens, this.tokensOf(w));
      if (tokens * price < this.cfg.strategy.minTradeSol) return;
      if (this.cfg.dryRun) {
        const q = await this.chain.quoteSell(tokens);
        const sol = Number(q.outAmount) / 1e9;
        this.virtual[w.address].sol += sol;
        this.virtual[w.address].tokens -= tokens;
        this.record('sell', w, { sol: r6(sol), tokens, price: sol / tokens, sig: null, dryRun: true, reason: d.reason });
        return;
      }
      const sig = await this.chain.swap(w.kp, await this.chain.quoteSell(tokens));
      const s = await this.chain.settle(sig, w.address);
      this.record('sell', w, { sol: r6(s.solDelta), tokens: -s.tokenDelta, price: s.solDelta / -s.tokenDelta, sig, slot: s.slot, reason: d.reason });
    }
  }

  record(type, w, data) {
    const e = this.ledger.append(type, { wallet: w.address, label: w.label, ...data });
    this.lastDirection = type;
    this.lastDirectionAt = e.ts;
    if (type === 'buy') {
      this.lastBuyAt = e.ts;
      const k = dayKey(e.ts);
      this.spentByDay[k] = (this.spentByDay[k] || 0) + data.sol;
    }
    this.log.info(`[${type}] ${w.label} ${data.sol} SOL ⇄ ${Math.round(data.tokens).toLocaleString()} ${this.cfg.ticker} — ${data.reason}${data.sig ? ' ' + data.sig : ' (dry-run)'}`);
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = Date.now();
      const price = await this.samplePrice();
      await this.refreshBalances();
      await this.maybeClaim(now);

      const budgetSol = this.wallets.executors.reduce((a, w) => a + this.spendable(w), 0);
      const inventory = this.wallets.executors.reduce((a, w) => a + this.tokensOf(w), 0);
      const raw = decide({ params: { ...this.cfg.strategy }, now, budgetSol, inventory, prices: this.prices, lastBuyAt: this.lastBuyAt });
      const d = applyGuards(raw, {
        params: this.cfg.strategy, now,
        spentToday: this.spentByDay[dayKey(now)] || 0,
        lastDirection: this.lastDirection, lastDirectionAt: this.lastDirectionAt,
      });
      this.lastDecision = { at: now, action: d.action, reason: d.reason, budgetSol: r6(budgetSol), price };
      if (d.action !== 'hold') {
        try {
          await this.execute(d, price);
        } catch (e) {
          this.log.warn(`[${d.action}] failed: ${e.message}`);
          this.ledger.append('error', { stage: d.action, message: String(e.message).slice(0, 240) });
        }
        await this.refreshBalances();
      }
    } catch (e) {
      this.log.warn(`[tick] ${e.message}`);
    } finally {
      this.busy = false;
    }
  }
}
