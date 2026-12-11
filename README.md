# GLASSHOUSE

**Transparent market making for $MM.**

$MM launches with 300 SOL of starting capital across 10 published wallets. From then
on, GLASSHOUSE claims the coin's pump.fun creator rewards, adds them to the same wallets,
and trades into the chart. It publishes every wallet, every
transfer and every trade on a hash-chained ledger that anyone can verify.

```
 traders ──► creator rewards ──► VAULT ──┬─► W01 ─┐
                (pump.fun)        claim  ├─► W02 ─┤
                                  split  ├─► …   ─┼─► buys on the chart
                                         └─► W08 ─┘
                     every step ──► ledger (sha-256 chain + Solana tx sig) ──► website
```

| Folder | What it is |
|---|---|
| `engine/` | Node.js bot. Claims rewards, funds the wallets, trades through Jupiter, writes the ledger and serves a read-only public API. |
| `site/` | Static website (no build step). Reads the API and shows the live chart, wallets, ledger, strategy and rules. Deploys to Vercel as-is. |

---

## The rules (enforced in code)

| Rule | Where |
|---|---|
| **Seed, then rewards.** The wallets start with a published `SEED_SOL` (300). After that, the vault only forwards SOL it claimed as creator rewards, tracked as claimed minus distributed. | `engine/src/engine.js` → `distribute()` |
| **The published wallets are the trading wallets.** The engine refuses to start unless its keypairs match `engine/wallets.public.json` exactly and in order. | `engine/src/wallets.js` → `checkPublished()` |
| **Published before it trades.** The engine writes the full wallet set to the ledger as a `manifest` entry at boot, before any trade. Any change to the wallets writes a new manifest. | `publishManifest()` |
| **No trading against ourselves.** A direction lock: after any buy, none of the wallets may sell for `DIRECTION_COOLDOWN_SEC`, and the reverse. Our wallets can never sit on both sides of a move to fake volume. | `engine/src/guards.js` |
| **Hard caps.** Max per trade, max per day and max slippage. A restart rebuilds the caps and the lock from the ledger, so it can't reset them. | `guards.js`, `restore()` |
| **Tamper-evident.** `hash = sha256(prevHash + canonical(entry))`. Change one line of history and every hash after it breaks. Each trade also carries its Solana signature. | `engine/src/ledger.js`, `site/assets/js/verify.js` |

## Strategies

| `STRATEGY` | Behaviour |
|---|---|
| `buyback` | Steady TWAP: buys `TWAP_SLICE_FRACTION` of the budget every `TWAP_INTERVAL_SEC`. |
| `defend` *(default)* | Holds its budget and buys dips. When the price falls `DIP_THRESHOLD_PCT` below its high over `DIP_WINDOW_MIN`, it buys, sized by the depth of the dip (25% of budget at 1× the threshold, up to 100% at 4×). Once idle budget passes `IDLE_BUDGET_SOL`, it falls back to TWAP. |
| `mm` | Two-sided band around an EMA. Buys below the band and sells small slices of inventory above it. Sells only fill against outside buyers, and the direction lock still applies. Can't be combined with `BOUGHT_TOKENS=burn`. |

`BOUGHT_TOKENS=burn` burns every token right after the buy. The token-program check means this works for classic SPL and Token-2022 mints.

---

## Run the engine

Requires Node 20+.

```bash
cd engine
npm install
cp .env.example .env          # then edit TOKEN_MINT, RPC_URL, strategy…
npm run import-creator        # paste the deployer wallet's base58 secret (read from stdin, not saved in history)
npm run import-wallets        # paste the 10 market-making wallets' secret keys, W01 first (checked against wallets.public.json)
npm test                      # 16 tests: strategy, guards, ledger, wallets, engine
npm start
```

`DRY_RUN=true` is the default. In dry run the engine fetches real prices and Jupiter
quotes and logs what it *would* do, marked `dryRun`, from a virtual
`DRY_RUN_BUDGET_SOL`. It sends no transactions. Set `DRY_RUN=false` once the logs look right.

**Claiming:**
- `CLAIM_MODE=pumpportal` claims pump.fun creator rewards on a timer through
  PumpPortal's local-transaction API. The engine builds the transaction remotely and
  signs it locally, so the key never leaves the box.
- `CLAIM_MODE=none` treats any SOL that arrives in the vault as rewards. Only use this
  if the vault is a dedicated wallet you send rewards to manually.

**Ops notes:**
- Use a paid RPC (Helius, Triton, QuickNode). The public one rate-limits hard.
- Run it on a small VPS or Railway/Fly with a persistent disk for `data/ledger.jsonl`.
  Back up `keys/` and `data/`. `.gitignore` already excludes both.
- Fund each executor wallet with ~0.01 SOL first so it can pay fees and token-account rent.

### Public API (read-only, never exposes keys)

| Endpoint | Returns |
|---|---|
| `GET /api/state` | wallets + balances, totals, strategy params, last decision, price samples, last 150 ledger entries |
| `GET /api/ledger?from=N` | the full ledger (JSON) |
| `GET /api/ledger.jsonl` | the raw ledger file |
| `GET /api/health` | liveness + ledger head |

Anyone can verify the chain:

```bash
node scripts/verify-ledger.js https://your-engine.example.com/api/ledger
```

---

## Deploy the site

Edit **`site/assets/js/config.js`**:

```js
API_URL: 'https://api.yourdomain.com',   // empty = clearly-labelled preview mode
TOKEN: { ticker: 'MM', mint: '<your CA>' },
WALLETS: [ /* the 10 published addresses, already filled in */ ],
SEED_SOL: 300,
LINKS: { x: '…', telegram: '…', github: '…' },
```

Then deploy the repo to Vercel (`vercel.json` serves `site/`), or open
`site/index.html` locally. Set `CORS_ORIGIN` in the engine's `.env` to the site's origin.

With no `API_URL`, the site is in **preview mode**: trading figures are simulated and a
banner says so on every screen, but the wallet table and "SOL in wallets now" read the
10 published wallets' real balances straight from Solana. It never shows a fake contract address. If an `API_URL` is
set but the engine is down, the site shows **ENGINE OFFLINE** and never falls back
to fake data.

Price candles come from GeckoTerminal once the token has a pool. Before that, they
come from the engine's own price samples. Engine trades appear on their candles
as ▲ buys and ▼ sells.

---

*A memecoin. Not investment advice. Automated trading can lose money. Market-making
and buyback rules differ by jurisdiction; check the ones that apply to you before going live.*
