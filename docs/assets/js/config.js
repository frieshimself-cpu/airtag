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
    '2VcVuXHC2jAVmoV8coEVEkspz66LcTUnjgAJHdJxqReW',
    '2af1wof63rVd77YUTX9RMDS6ktLFMLnbaQTUegstafDi',
    '2bCVYSj411mfyC8YR3DCsTfFFbMoY75BMQ7tgJ7BSeFv',
    '2coDhfjnk734RG8H5LJyeWxDwFVcKQAd8iTJSHi31hs8',
    '3ngG72eVj6EHzAgKPpfhof1VLq5XfJz3EAHFA55MKp61',
    '3uprgFYWXpsEoMrqHvwYe1Pymr4dmGBPr7e2B2Mtwiuv',
    '3z9hKqFk6CPXVjaWiPJ7ahvQDXoAjjaxb9PR4sxY5Mha',
    '419h24L8pyfEb8XMKuXjYRWdxpuPP6A2buraeN7Ab56q',
    '41jW9JoKqxGeNSQjw7d4QqPkW1eEqUTkvmz6g6UMdYYr',
    '4CShfoEc8kLJhYMauG56qFjQhyDLxJGu3kXaqqPzE2Er',
  ],

  // Starting capital put into the wallets, in SOL.
  SEED_SOL: 500, // starting capital being added across the published wallets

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
