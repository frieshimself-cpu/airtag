/* ─────────────────────────────────────────────────────────────
   Site config. This is the only file you need to edit.
   ───────────────────────────────────────────────────────────── */
window.GH_CONFIG = {
  // Public URL of the running engine (engine/src/server.js), no trailing slash.
  // Leave empty to show the clearly-labelled DEMO feed.
  API_URL: '',

  TOKEN: {
    ticker: 'GLASS',      // shown as $GLASS everywhere
    mint: '',             // contract address once deployed
  },

  LINKS: {
    buy: '',              // defaults to https://pump.fun/coin/<mint>
    x: '',
    telegram: '',
    github: '',
  },

  EXPLORER: 'https://solscan.io',
  POLL_MS: 5000,
};
