/* ── $MM site settings ──────────────────────────────────────────
   The site is fully static. Everything live on it (balances, price,
   trades) is read straight from public sources in the visitor's
   browser: Solana RPC, DexScreener and GeckoTerminal. No server.

   To change something, edit this file and re-upload it.            */
window.GH_CONFIG = {
  TOKEN: {
    ticker: 'MM',
    // Contract address (mint). Shown in the hero and footer.
    mint: '4S6EM9GHUAxa2ZVkdaAHa9cu6xrvWdwADzjjwFyRpump',
  },

  // The published market-making wallets, in order (W01 first).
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

  // Starting capital put into the wallets, in SOL.
  SEED_SOL: 300,

  // Leave buy empty to link to the coin's pump.fun page automatically.
  LINKS: {
    buy: '',
    x: '',
    telegram: '',
    github: 'https://github.com/frieshimself-cpu/airtag',
  },

  RPC_URL: 'https://solana-rpc.publicnode.com',
  EXPLORER: 'https://solscan.io',
  REFRESH_MS: 5000,    // how often the page re-reads the chain (ms)
  TX_PER_WALLET: 15,   // recent transactions read per wallet
};
