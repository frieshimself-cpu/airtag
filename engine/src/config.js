import 'dotenv/config';

const num = (k, d) => {
  const v = process.env[k];
  if (v === undefined || v === '') return d;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`env ${k} must be a number, got "${v}"`);
  return n;
};
const str = (k, d) => (process.env[k] ?? '') || d;
const bool = (k, d) => {
  const v = process.env[k];
  if (v === undefined || v === '') return d;
  return /^(1|true|yes|on)$/i.test(v);
};

export const SOL_MINT = 'So11111111111111111111111111111111111111112';

export function loadConfig() {
  const cfg = {
    rpcUrl: str('RPC_URL', 'https://solana-rpc.publicnode.com'),
    mint: str('TOKEN_MINT', ''),
    ticker: str('TOKEN_TICKER', 'MM'),
    creatorKeypair: str('CREATOR_KEYPAIR', './keys/creator.json'),
    walletsDir: str('WALLETS_DIR', './keys/wallets'),
    publishedWallets: str('PUBLISHED_WALLETS', './wallets.public.json'),
    ledgerPath: str('LEDGER_PATH', './data/ledger.jsonl'),

    claim: {
      mode: str('CLAIM_MODE', 'pumpportal'), // pumpportal | none
      pool: str('CLAIM_POOL', 'pump'), // pump | meteora-dbc
      intervalSec: num('CLAIM_INTERVAL_SEC', 600),
      minClaimSol: num('MIN_CLAIM_SOL', 0.005),
    },

    tickSec: num('TICK_SEC', 20),
    strategy: {
      mode: str('STRATEGY', 'defend'), // buyback | defend | mm
      minTradeSol: num('MIN_TRADE_SOL', 0.01),
      maxTradeSol: num('MAX_TRADE_SOL', 0.5),
      maxDailySol: num('MAX_DAILY_SOL', 5),
      twapIntervalSec: num('TWAP_INTERVAL_SEC', 180),
      twapSliceFraction: num('TWAP_SLICE_FRACTION', 0.1),
      dipThresholdPct: num('DIP_THRESHOLD_PCT', 6),
      dipWindowMin: num('DIP_WINDOW_MIN', 20),
      idleBudgetSol: num('IDLE_BUDGET_SOL', 2),
      mmBandPct: num('MM_BAND_PCT', 10),
      mmEmaMin: num('MM_EMA_MIN', 60),
      mmMaxSellPct: num('MM_MAX_SELL_PCT', 5),
      directionCooldownSec: num('DIRECTION_COOLDOWN_SEC', 600),
    },

    gasReserveSol: num('GAS_RESERVE_SOL', 0.02),
    walletGasSol: num('WALLET_GAS_SOL', 0.006),
    slippageBps: num('SLIPPAGE_BPS', 300),
    maxPriorityLamports: num('MAX_PRIORITY_LAMPORTS', 1_000_000),
    boughtTokens: str('BOUGHT_TOKENS', 'hold'), // hold | burn
    seedSol: num('SEED_SOL', 0), // starting capital put into the executor wallets at launch

    jupApi: str('JUP_API', 'https://lite-api.jup.ag/swap/v1'),
    pumpPortalApi: str('PUMPPORTAL_API', 'https://pumpportal.fun/api/trade-local'),

    dryRun: bool('DRY_RUN', true),
    port: num('PORT', 8787),
    corsOrigin: str('CORS_ORIGIN', '*'),
  };

  if (!['buyback', 'defend', 'mm'].includes(cfg.strategy.mode)) throw new Error(`STRATEGY must be buyback|defend|mm`);
  if (!['pumpportal', 'none'].includes(cfg.claim.mode)) throw new Error(`CLAIM_MODE must be pumpportal|none`);
  if (!['hold', 'burn'].includes(cfg.boughtTokens)) throw new Error(`BOUGHT_TOKENS must be hold|burn`);
  if (cfg.strategy.mode === 'mm' && cfg.boughtTokens === 'burn') {
    throw new Error('STRATEGY=mm needs inventory to sell; it cannot be combined with BOUGHT_TOKENS=burn');
  }
  if (cfg.strategy.minTradeSol > cfg.strategy.maxTradeSol) throw new Error('MIN_TRADE_SOL > MAX_TRADE_SOL');
  return cfg;
}

/** Strategy params that are safe to publish (no paths, no keys). */
export function publicParams(cfg) {
  return {
    mode: cfg.strategy.mode,
    ...cfg.strategy,
    slippageBps: cfg.slippageBps,
    boughtTokens: cfg.boughtTokens,
    seedSol: cfg.seedSol,
    claimIntervalSec: cfg.claim.intervalSec,
    tickSec: cfg.tickSec,
    dryRun: cfg.dryRun,
  };
}
