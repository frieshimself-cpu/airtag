/* ─────────────────────────────────────────────────────────────
   Site config. This is the only file you need to edit.
   ───────────────────────────────────────────────────────────── */
window.GH_CONFIG = {
  // Public URL of the running engine (engine/src/server.js), no trailing slash,
  // e.g. 'https://api.yourdomain.com'. Leave empty for preview mode.
  API_URL: '',

  TOKEN: {
    ticker: 'MM',         // shown as $MM everywhere
    mint: '',             // contract address once deployed
  },

  // The published market-making wallets, in order (W01 … W10).
  // In preview mode the site reads their real balances straight from Solana.
  // Must match engine/wallets.public.json.
  WALLETS: [
    '6BBrshxQU9PoQjzwSTJci7MvkxbLDyZq7gDX1PBGfVMe',
    '6g2587SqQ8WNp7jM95QCn6TV9GMizqat2fFg7c5CxhVC',
    '6vweQoHyPHBo9REBP7Zfcz4VsFuTgYwYuH1xiWXZxP6v',
    '2jHx4334CuKWNs6YNyzDSuM2FSHn1BuBq66NLDFvYbZo',
    '6aXT3a1qTGD5SQgkPXSF59cpwN6pyrsyrEWnRzCdidrQ',
    'C25RkM5jhCYEmbdDpxMpwzbAu62nsQLNdKGP5xqtEu9C',
    '7fW8yX98VuZqFkH6YK5LgB3SPYBS84MdjhyUHLELRgGG',
    '7rDsGTDE4D9GzwB9NqaZDPTQx5APM8bBjvpc4PN3XieD',
    '8ZjyrkvWH35NXbm1Yj1Z4ziFJx14eCgSakPV3C2bFJRU',
    '7YTWeiDxqq66iW8nY6roD98Fky2nnTWEKfDoosSuKbGy',
  ],
  VAULT: '',              // the deployer / creator-rewards wallet, once known

  // Starting capital put into the wallets at launch (shown across the site).
  SEED_SOL: 300,

  LINKS: {
    buy: '',              // defaults to https://pump.fun/coin/<mint>
    x: '',
    telegram: '',
    github: 'https://github.com/frieshimself-cpu/airtag',
  },

  RPC_URL: 'https://solana-rpc.publicnode.com',
  EXPLORER: 'https://solscan.io',
  POLL_MS: 5000,
};
