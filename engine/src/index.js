import { loadConfig } from './config.js';
import { Ledger } from './ledger.js';
import { loadWallets } from './wallets.js';
import { Chain } from './chain.js';
import { Engine } from './engine.js';
import { startServer } from './server.js';

const cfg = loadConfig();
if (!cfg.mint) throw new Error('TOKEN_MINT is required');

const chain = await new Chain(cfg).init();
const ledger = new Ledger(cfg.ledgerPath);
const wallets = loadWallets(cfg);
const engine = new Engine(cfg, chain, ledger, wallets);

console.info(`
  ┌─ GLASSHOUSE engine ───────────────────────────────
  │ token     ${cfg.mint} ($${cfg.ticker}, ${chain.decimals} dp)
  │ strategy  ${cfg.strategy.mode}   claim=${cfg.claim.mode}   bought=${cfg.boughtTokens}
  │ vault     ${wallets.vault.address}
  │ wallets   ${wallets.executors.length} executors
  │ ledger    ${ledger.entries.length} entries, head ${ledger.head.slice(0, 16)}…
  │ mode      ${cfg.dryRun ? 'DRY RUN — no transactions are sent' : 'LIVE — real transactions'}
  └───────────────────────────────────────────────────`);

engine.publishManifest();
startServer(cfg, engine);
await engine.tick();
setInterval(() => engine.tick(), cfg.tickSec * 1000);
