import {
  Connection, PublicKey, VersionedTransaction, SystemProgram, Transaction,
  ComputeBudgetProgram, LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createBurnCheckedInstruction } from '@solana/spl-token';
import { SOL_MINT } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(url, opts = {}, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${(await res.text()).slice(0, 200)}`);
      return res;
    } catch (e) {
      err = e;
      await sleep(500 * 2 ** i);
    }
  }
  throw err;
}

export class Chain {
  constructor(cfg) {
    this.cfg = cfg;
    this.conn = new Connection(cfg.rpcUrl, 'confirmed');
    this.mint = new PublicKey(cfg.mint);
  }

  async init() {
    const info = await this.conn.getParsedAccountInfo(this.mint);
    if (!info.value) throw new Error(`mint ${this.cfg.mint} not found on ${this.cfg.rpcUrl}`);
    this.decimals = info.value.data.parsed.info.decimals;
    this.tokenProgram = info.value.owner; // classic SPL or Token-2022
    return this;
  }

  toRaw(ui) { return BigInt(Math.floor(ui * 10 ** this.decimals)); }
  fromRaw(raw) { return Number(raw) / 10 ** this.decimals; }

  async solBalance(pk) {
    return (await this.conn.getBalance(new PublicKey(pk))) / LAMPORTS_PER_SOL;
  }

  async tokenBalance(owner) {
    const res = await this.conn.getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: this.mint });
    let raw = 0n;
    for (const a of res.value) raw += BigInt(a.account.data.parsed.info.tokenAmount.amount);
    return this.fromRaw(raw);
  }

  async confirm(sig, timeoutMs = 75_000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const { value } = await this.conn.getSignatureStatuses([sig], { searchTransactionHistory: false });
      const st = value[0];
      if (st?.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(st.err)}`);
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
      await sleep(1500);
    }
    throw new Error(`tx ${sig} not confirmed within ${timeoutMs / 1000}s`);
  }

  async sendVersioned(tx) {
    const sig = await this.conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    return this.confirm(sig);
  }

  /** Real SOL / token deltas for `owner` in a confirmed tx (fees + rent included). */
  async settle(sig, owner) {
    for (let i = 0; i < 10; i++) {
      const tx = await this.conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
      if (tx?.meta) {
        const m = tx.meta;
        const solDelta = (m.postBalances[0] - m.preBalances[0]) / LAMPORTS_PER_SOL; // index 0 = fee payer = owner
        const sum = (arr) => (arr || [])
          .filter((b) => b.owner === owner && b.mint === this.cfg.mint)
          .reduce((a, b) => a + BigInt(b.uiTokenAmount.amount), 0n);
        const tokenDelta = this.fromRaw(sum(m.postTokenBalances) - sum(m.preTokenBalances));
        return { solDelta, tokenDelta, fee: m.fee / LAMPORTS_PER_SOL, slot: tx.slot };
      }
      await sleep(1500);
    }
    throw new Error(`could not fetch tx ${sig} to settle`);
  }

  priorityIx() {
    return ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 });
  }

  async transfer(fromKp, to, sol) {
    const tx = new Transaction().add(
      this.priorityIx(),
      SystemProgram.transfer({ fromPubkey: fromKp.publicKey, toPubkey: new PublicKey(to), lamports: Math.floor(sol * LAMPORTS_PER_SOL) }),
    );
    const { blockhash } = await this.conn.getLatestBlockhash();
    tx.recentBlockhash = blockhash;
    tx.feePayer = fromKp.publicKey;
    tx.sign(fromKp);
    const sig = await this.conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    return this.confirm(sig);
  }

  async quote(inputMint, outputMint, amountRaw) {
    const q = new URLSearchParams({
      inputMint, outputMint, amount: amountRaw.toString(),
      slippageBps: String(this.cfg.slippageBps), restrictIntermediateTokens: 'true',
    });
    const res = await http(`${this.cfg.jupApi}/quote?${q}`);
    const body = await res.json();
    if (!body.outAmount) throw new Error(`no route: ${JSON.stringify(body).slice(0, 200)}`);
    return body;
  }

  /** SOL per token, from a small probe quote. */
  async price() {
    const probe = 0.05;
    const q = await this.quote(SOL_MINT, this.cfg.mint, BigInt(Math.floor(probe * LAMPORTS_PER_SOL)));
    const tokens = this.fromRaw(BigInt(q.outAmount));
    return probe / tokens;
  }

  async quoteBuy(sol) { return this.quote(SOL_MINT, this.cfg.mint, BigInt(Math.floor(sol * LAMPORTS_PER_SOL))); }
  async quoteSell(tokens) { return this.quote(this.cfg.mint, SOL_MINT, this.toRaw(tokens)); }

  async swap(kp, quoteResponse) {
    const res = await http(`${this.cfg.jupApi}/swap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        quoteResponse,
        userPublicKey: kp.publicKey.toBase58(),
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        dynamicSlippage: false,
        prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: this.cfg.maxPriorityLamports, priorityLevel: 'high' } },
      }),
    }, 2);
    const { swapTransaction } = await res.json();
    const tx = VersionedTransaction.deserialize(Buffer.from(swapTransaction, 'base64'));
    tx.sign([kp]);
    return this.sendVersioned(tx);
  }

  /** Claim pump.fun creator rewards through PumpPortal's local-transaction API (we sign locally). */
  async claimCreatorFees(kp) {
    const res = await http(this.cfg.pumpPortalApi, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        publicKey: kp.publicKey.toBase58(),
        action: 'collectCreatorFee',
        priorityFee: 0.000005,
        pool: this.cfg.claim.pool,
        ...(this.cfg.claim.pool === 'meteora-dbc' ? { mint: this.cfg.mint } : {}),
      }),
    }, 2);
    const tx = VersionedTransaction.deserialize(new Uint8Array(await res.arrayBuffer()));
    tx.sign([kp]);
    return this.sendVersioned(tx);
  }

  async burn(kp, tokens) {
    const ata = getAssociatedTokenAddressSync(this.mint, kp.publicKey, false, this.tokenProgram);
    const tx = new Transaction().add(
      this.priorityIx(),
      createBurnCheckedInstruction(ata, this.mint, kp.publicKey, this.toRaw(tokens), this.decimals, [], this.tokenProgram),
    );
    const { blockhash } = await this.conn.getLatestBlockhash();
    tx.recentBlockhash = blockhash;
    tx.feePayer = kp.publicKey;
    tx.sign(kp);
    const sig = await this.conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    return this.confirm(sig);
  }
}
