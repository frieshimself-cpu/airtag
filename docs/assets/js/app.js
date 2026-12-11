/* $MM site: fully static. Every live number on the page is read in the
   visitor's browser from public sources:
     • Solana RPC     wallet balances, token supply, wallet transactions
     • DexScreener    price, market cap, volume, liquidity
     • GeckoTerminal  candles
   Nothing is simulated. Before launch, market figures show as pre-launch. */
(function () {
  const C = window.GH_CONFIG;
  const FX = window.GHFX;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const MINT = C.TOKEN.mint;
  const TK = '$' + C.TOKEN.ticker;
  const EXP = C.EXPLORER;

  const S = {
    wallets: C.WALLETS.map((address, i) => ({ label: 'W' + String(i + 1).padStart(2, '0'), address, sol: null, tok: null, last: null })),
    prelaunch: null,     // null = not known yet
    supply: 0,
    market: null,
    txs: new Map(),      // "sig:label" → entry
    seen: new Set(),     // signatures already fetched
    tf: 5,
    ticks: [],
    candles: [],
    rpcOk: null,
    firstActivity: true,
  };

  /* ── helpers ─────────────────────────────────────────────── */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (a, n = 4) => (a ? a.slice(0, n) + '…' + a.slice(-n) : '—');
  const sol = (v, dp = 2) => (v == null ? '—' : FX.fmt(v, dp));
  const compact = (v) => {
    if (v == null) return '—';
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return v.toFixed(a >= 10 ? 0 : 2);
  };
  const usd = (v) => (v == null ? '—' : '$' + compact(v));
  const rel = (ts) => {
    if (!ts) return '—';
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  };
  const copy = async (text, msg = 'Copied') => {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      t.remove();
    }
    FX.toast(msg);
  };

  // Public RPCs limit batching, so send single requests a few at a time.
  async function rpc(method, params) {
    const r = await fetch(C.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (!r.ok) throw new Error('RPC ' + r.status);
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  }
  async function rpcMany(calls, conc = 4) {
    const out = new Array(calls.length).fill(null);
    let next = 0;
    const worker = async () => {
      while (next < calls.length) {
        const i = next++;
        try { out[i] = await rpc(...calls[i]); } catch { out[i] = null; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(conc, calls.length) }, worker));
    return out;
  }
  const getJSON = async (url, tries = 2) => {
    for (let i = 0; ; i++) {
      try { const r = await fetch(url); if (r.ok) return r.json(); if (r.status !== 429 || i >= tries) throw new Error(url + ' ' + r.status); }
      catch (e) { if (i >= tries) throw e; }
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  };

  /* ── data loaders ────────────────────────────────────────── */
  async function loadMint() {
    if (!MINT) { S.prelaunch = true; return; }
    const info = await rpc('getAccountInfo', [MINT, { encoding: 'jsonParsed' }]);
    if (!info || !info.value) { S.prelaunch = true; return; }
    S.prelaunch = false;
    S.tokenProgram = info.value.owner;
    const p = info.value.data?.parsed?.info;
    if (p) S.supply = Number(p.supply) / 10 ** p.decimals;
  }

  async function loadBalances() {
    const res = await rpc('getMultipleAccounts', [C.WALLETS, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
    if (!res) throw new Error('balances');
    S.wallets.forEach((w, i) => { w.sol = (res.value[i]?.lamports || 0) / 1e9; });
    if (S.prelaunch) { S.wallets.forEach((w) => { w.tok = 0; }); return; }
    // Each wallet's token account is derived locally, then read in one call.
    if (!S.atas) S.atas = await Promise.all(C.WALLETS.map((a) => GHSol.ata(a, MINT, S.tokenProgram)));
    const toks = await rpc('getMultipleAccounts', [S.atas, { encoding: 'jsonParsed' }]);
    S.wallets.forEach((w, i) => {
      const acc = toks?.value?.[i];
      w.tok = acc ? Number(acc.data?.parsed?.info?.tokenAmount?.uiAmount || 0) : 0;
    });
  }

  async function loadMarket() {
    if (S.prelaunch) { S.market = null; return; }
    let j;
    try { j = await getJSON(`https://api.dexscreener.com/latest/dex/tokens/${MINT}`, 1); }
    catch { S.market = (await loadCurve()) || S.market; return; } // DexScreener down: read the chain
    const pairs = (j.pairs || []).filter((p) => p.chainId === 'solana' && p.baseToken?.address === MINT);
    // After graduation the pump.fun bonding-curve pair goes stale; prefer the live pool.
    const live = pairs.filter((p) => p.dexId !== 'pumpfun');
    const pool = live.length ? live : pairs;
    const tx6 = (p) => (p.txns?.h6?.buys || 0) + (p.txns?.h6?.sells || 0);
    pool.sort((a, b) => tx6(b) - tx6(a) || (b.volume?.h24 || 0) - (a.volume?.h24 || 0) || (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
    const p = pool[0];
    if (!p) { S.market = await loadCurve(); return; }
    S.market = {
      priceSol: Number(p.priceNative), priceUsd: Number(p.priceUsd),
      chg: p.priceChange?.h24 ?? null, mcap: p.marketCap ?? p.fdv ?? null,
      vol: p.volume?.h24 ?? null, liq: p.liquidity?.usd ?? null,
      buys: p.txns?.h24?.buys ?? null, sells: p.txns?.h24?.sells ?? null,
      pair: p.pairAddress, src: 'dex',
    };
  }

  // Straight from the pump.fun bonding curve on-chain, so price shows the
  // moment the coin exists, before any indexer has picked it up.
  const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
  async function solUsd() {
    if (S.solUsd && Date.now() - S.solUsdAt < 60000) return S.solUsd;
    const SOL = 'So11111111111111111111111111111111111111112';
    try { const j = await getJSON(`https://lite-api.jup.ag/price/v3?ids=${SOL}`, 0); S.solUsd = Number(j[SOL].usdPrice); }
    catch { try { const j = await getJSON('https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd', 0); S.solUsd = Number(j.solana.usd); } catch { /* keep last */ } }
    S.solUsdAt = Date.now();
    return S.solUsd;
  }
  async function loadCurve() {
    if (!S.curve) S.curve = await GHSol.findPda([new TextEncoder().encode('bonding-curve'), GHSol.b58decode(MINT)], PUMP);
    const acc = await rpc('getAccountInfo', [S.curve, { encoding: 'base64' }]);
    if (!acc?.value) return null;
    const b = Uint8Array.from(atob(acc.value.data[0]), (c) => c.charCodeAt(0));
    const dv = new DataView(b.buffer);
    const vTok = Number(dv.getBigUint64(8, true)), vSol = Number(dv.getBigUint64(16, true)), rSol = Number(dv.getBigUint64(32, true));
    if (!vTok || b[48]) return null; // empty or graduated: wait for the pool to be indexed
    const priceSol = (vSol / 1e9) / (vTok / 1e6), usdPx = await solUsd();
    const priceUsd = usdPx ? priceSol * usdPx : null;
    return { priceSol, priceUsd, chg: null, mcap: priceUsd && S.supply ? priceUsd * S.supply : null, vol: null, liq: usdPx ? (rSol / 1e9) * usdPx : null, buys: null, sells: null, pair: null, src: 'curve' };
  }

  async function loadCandles() {
    if (S.prelaunch || !S.market?.pair) { tickCandles(); return; }
    const [frame, agg] = S.tf >= 60 ? ['hour', S.tf / 60] : ['minute', S.tf];
    const j = await getJSON(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${S.market.pair}/ohlcv/${frame}?aggregate=${agg}&limit=300&currency=token&token=${MINT}`);
    S.candles = (j.data?.attributes?.ohlcv_list || []).slice().reverse().map(([t, o, h, l, c]) => ({ t: t * 1000, o: +o, h: +h, l: +l, c: +c }));
    if (S.candles.length) S.candlesAt = Date.now(); else tickCandles();
  }

  // Candles change slowly and GeckoTerminal rate-limits, so fetch them every
  // 30s; in between, move the last candle with the live DexScreener price.
  // Every price we read is kept, so the chart has a live line even before
  // GeckoTerminal has candles for a brand-new pair.
  function tickCandles() {
    const px = S.market?.priceSol;
    if (px) { S.ticks.push({ t: Date.now(), p: px }); if (S.ticks.length > 2000) S.ticks.shift(); }
    if (S.candles.length && S.market?.src === 'dex' && S.candlesAt) return;
    const by = new Map();
    for (const { t, p } of S.ticks) {
      const k = Math.floor(t / 60000) * 60000, c = by.get(k);
      if (!c) by.set(k, { t: k, o: p, h: p, l: p, c: p }); else { c.h = Math.max(c.h, p); c.l = Math.min(c.l, p); c.c = p; }
    }
    S.candles = [...by.values()];
  }

  async function refreshCandles() {
    if (S.candles.length && Date.now() - (S.candlesAt || 0) < 30000) {
      const k = S.candles[S.candles.length - 1], px = S.market?.priceSol;
      if (k && px) { k.c = px; k.h = Math.max(k.h, px); k.l = Math.min(k.l, px); }
      return;
    }
    await loadCandles();
  }

  // Turn one transaction into entries for each of our wallets it touched.
  function parseTx(tx, sig) {
    if (!tx || !tx.meta || tx.meta.err) return [];
    const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
    const m = tx.meta, ts = (tx.blockTime || 0) * 1000;
    const ours = S.wallets.filter((w) => keys.includes(w.address));
    const tokOf = (list, owner) => (list || []).filter((b) => b.owner === owner && b.mint === MINT).reduce((a, b) => a + Number(b.uiTokenAmount.uiAmount || 0), 0);
    const out = [];
    for (const w of ours) {
      const k = keys.indexOf(w.address);
      let dSol = (m.postBalances[k] - m.preBalances[k]) / 1e9;
      if (k === 0) dSol += m.fee / 1e9;
      const dTok = MINT ? tokOf(m.postTokenBalances, w.address) - tokOf(m.preTokenBalances, w.address) : 0;
      let type;
      if (dTok > 0) type = 'buy';
      else if (dTok < 0) type = 'sell';
      else if (Math.abs(dSol) >= 0.01) type = dSol > 0 ? 'in' : 'out';
      else continue; // dust and spam
      out.push({ key: sig + ':' + w.label, sig, ts, label: w.label, type, tok: Math.abs(dTok), sol: Math.abs(dSol), internal: ours.length > 1 });
    }
    return out;
  }

  async function loadActivity() {
    const lists = await rpcMany(C.WALLETS.map((a) => ['getSignaturesForAddress', [a, { limit: C.TX_PER_WALLET }]]));
    const want = [];
    lists.forEach((list, i) => {
      if (!list) return;
      const ok = list.filter((s) => !s.err);
      if (ok[0]?.blockTime) S.wallets[i].last = Math.max(S.wallets[i].last || 0, ok[0].blockTime * 1000);
      for (const s of ok) if (!S.seen.has(s.signature) && !want.includes(s.signature)) want.push(s.signature);
    });
    const fresh = [];
    const txs = await rpcMany(want.map((sig) => ['getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]]));
    want.forEach((sig, j) => {
      if (!txs[j]) return; // try again next round
      S.seen.add(sig);
      for (const e of parseTx(txs[j], sig)) { S.txs.set(e.key, e); fresh.push(e); }
    });
    if (!S.firstActivity) {
      fresh.filter((e) => e.type === 'buy' || e.type === 'sell').slice(0, 6)
        .forEach((e, i) => setTimeout(() => flow.burst(e.type, e.label), i * 350));
    }
    const first = S.firstActivity;
    S.firstActivity = false;
    return first ? [] : fresh;
  }

  const sortedTx = () => [...S.txs.values()].sort((a, b) => b.ts - a.ts);

  /* ── rendering ───────────────────────────────────────────── */
  const PILL = { buy: ['buy', 'Buy'], sell: ['sell', 'Sell'], in: ['in', 'In'], out: ['out', 'Out'] };

  function renderStatus() {
    let cls, text;
    if (S.rpcOk === false) { cls = 'offline'; text = 'Offline'; }
    else if (S.prelaunch === null) { cls = ''; text = 'Connecting'; }
    else if (S.prelaunch) { cls = 'demo'; text = 'Pre-launch'; }
    else { cls = 'live'; text = 'Live on-chain'; }
    const st = $('#status');
    st.querySelector('.dot').className = 'dot ' + cls; st.querySelector('b').textContent = text;
    $('#stripDot').className = 'dot ' + cls;
    $('#caState').hidden = S.prelaunch !== true;
  }

  function renderMarket() {
    const m = S.market;
    const cchg = $('#chartChg'), hchg = $('#hcChg');
    if (S.prelaunch || !m) {
      const label = S.prelaunch ? 'Not trading yet' : '—';
      $('#chartPrice').textContent = label;
      cchg.textContent = ''; hchg.textContent = '—'; $('#hcPrice').textContent = '—'; $('#hcCap').textContent = '—';
      const sub = S.prelaunch ? 'Starts at launch' : 'Waiting for a trading pair';
      $('#kPrice').textContent = '—'; $('#kPriceSub').textContent = sub;
      $('#kCap').textContent = '—'; $('#kCapSub').textContent = sub;
      $('#kVol').textContent = '—'; $('#kVolSub').textContent = sub;
      $('#chartSrc').textContent = S.prelaunch ? 'Chart starts at launch' : 'Source: GeckoTerminal';
      return;
    }
    const p = GHfmtP(m.priceSol) + ' SOL';
    $('#chartPrice').textContent = p;
    if (m.chg != null) {
      const t = (m.chg >= 0 ? '+' : '') + Number(m.chg).toFixed(2) + '%', c = m.chg >= 0 ? 'up' : 'down';
      cchg.textContent = t; cchg.className = 'delta num ' + c;
      hchg.textContent = t; hchg.className = 'v num ' + c;
    } else hchg.textContent = '—';
    $('#hcPrice').textContent = m.priceUsd ? '$' + GHfmtP(m.priceUsd) : '—';
    $('#hcCap').textContent = usd(m.mcap);
    $('#kPrice').textContent = m.priceUsd ? '$' + GHfmtP(m.priceUsd) : '—'; $('#kPriceSub').textContent = GHfmtP(m.priceSol) + ' SOL';
    $('#kCap').textContent = usd(m.mcap); $('#kCapSub').textContent = 'Fully diluted, USD';
    if (m.src === 'curve') {
      $('#kVol').textContent = 'Live'; $('#kVolSub').textContent = m.liq != null ? usd(m.liq) + ' in bonding curve' : 'On the bonding curve';
      $('#chartSrc').textContent = 'Source: pump.fun bonding curve, live';
    } else {
      $('#kVol').textContent = usd(m.vol); $('#kVolSub').textContent = m.liq != null ? 'Liquidity ' + usd(m.liq) : 'Last 24 hours';
      $('#chartSrc').textContent = S.candlesAt ? 'Source: GeckoTerminal' : 'Source: live price';
    }
  }

  function renderBalances() {
    const known = S.wallets.filter((w) => w.sol != null);
    const totSol = known.reduce((a, w) => a + w.sol, 0);
    const totTok = S.wallets.reduce((a, w) => a + (w.tok || 0), 0);
    const tokTxt = S.prelaunch ? '—' : S.prelaunch === false ? compact(totTok) : '—';
    $('#kTok').textContent = tokTxt;
    $('#kTokSub').textContent = S.prelaunch ? 'Starts at launch' : S.supply ? ((totTok / S.supply) * 100).toFixed(2) + '% of supply' : 'Tokens';

    $('#walletCount').textContent = known.length ? `${S.wallets.length} wallets · ${sol(totSol)} SOL total` : `${S.wallets.length} wallets`;
    $('#walletGrid').innerHTML = S.wallets.map((w) => {
      const share = S.supply && w.tok ? ((w.tok / S.supply) * 100).toFixed(2) + '%' : '—';
      return `<tr>
        <td><span class="w-name"><span class="w-badge">${w.label.slice(1)}</span>${w.label}</span></td>
        <td><a class="w-addr" href="${EXP}/account/${w.address}" target="_blank" rel="noopener" title="${w.address}">${short(w.address, 6)}</a></td>
        <td class="r num">${sol(w.sol)}</td>
        <td class="r num">${S.prelaunch === false ? compact(w.tok || 0) : '—'}</td>
        <td class="r num">${share}</td>
        <td class="w-last">${rel(w.last)}</td>
        <td><div class="w-actions"><button class="icon-btn" data-copy="${w.address}">Copy</button><a class="icon-btn" href="${EXP}/account/${w.address}" target="_blank" rel="noopener">Solscan</a></div></td>
      </tr>`;
    }).join('');
  }

  function renderActivity(fresh = []) {
    const isNew = new Set(fresh.map((e) => e.key));
    const all = sortedTx();
    const trades = all.filter((e) => e.type === 'buy' || e.type === 'sell');
    $('#txCount').textContent = `${all.length} transactions · ${trades.length} trades`;
    const body = $('#txBody');
    if (!all.length) {
      body.innerHTML = `<div class="tx-empty">${S.rpcOk === false ? "Couldn't reach Solana. Try again in a minute." : S.prelaunch === null ? 'Reading the chain…' : 'No transactions from the wallets yet.'}</div>`;
      return;
    }
    body.innerHTML = all.slice(0, 150).map((e) => {
      const [cls, lab] = PILL[e.type];
      const d = new Date(e.ts);
      const what = e.type === 'buy' || e.type === 'sell' ? `${compact(e.tok)} ${TK}` : e.internal ? 'Between MM wallets' : e.type === 'in' ? 'SOL received' : 'SOL sent';
      return `<div class="tx-row ${isNew.has(e.key) ? 'new' : ''}">
        <span class="time">${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        <span class="who">${e.label}</span>
        <span class="ty ${cls || 'out'}">${lab}</span>
        <span class="what">${what}</span>
        <span class="amt num">${sol(e.sol, 3)} SOL</span>
        <a class="sig" href="${EXP}/tx/${e.sig}" target="_blank" rel="noopener">${short(e.sig, 5)}</a>
      </div>`;
    }).join('');
  }

  function renderChart() {
    const events = sortedTx().filter((e) => e.type === 'buy' || e.type === 'sell').map((e) => ({ type: e.type, ts: e.ts, label: e.label, sol: e.sol }));
    chart.set({ candles: S.candles, events, unit: 'SOL', tf: S.tf, empty: S.prelaunch ? `Chart starts when ${TK} launches` : 'Waiting for price data…' });
    drawSpark();
    flow.setSpark(S.candles.map((k) => k.c));
  }

  function drawSpark() {
    const cv = $('#spark'); if (!cv) return;
    const c = cv.getContext('2d');
    const dpr = Math.min(devicePixelRatio || 1, 2), b = cv.getBoundingClientRect();
    if (!b.width) return;
    cv.width = b.width * dpr; cv.height = b.height * dpr; c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = b.width, H = b.height;
    c.clearRect(0, 0, W, H);
    const pts = S.candles.slice(-60).map((k) => k.c);
    if (pts.length < 2) {
      c.strokeStyle = 'rgba(241,241,243,0.14)'; c.setLineDash([3, 5]); c.beginPath(); c.moveTo(0, H / 2); c.lineTo(W, H / 2); c.stroke();
      return;
    }
    const up = pts[pts.length - 1] >= pts[0], col = up ? '61,220,151' : '224,85,155';
    const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || hi * 0.05 || 1;
    const x = (i) => 2 + (i / (pts.length - 1)) * (W - 6), y = (v) => 5 + (1 - (v - lo) / span) * (H - 10);
    const line = () => { c.beginPath(); pts.forEach((v, i) => (i ? c.lineTo(x(i), y(v)) : c.moveTo(x(i), y(v)))); };
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, `rgba(${col},0.18)`); g.addColorStop(1, `rgba(${col},0)`);
    line(); c.lineTo(x(pts.length - 1), H); c.lineTo(x(0), H); c.closePath(); c.fillStyle = g; c.fill();
    line(); c.strokeStyle = `rgb(${col})`; c.lineWidth = 1.5; c.lineJoin = 'round'; c.stroke();
    c.fillStyle = `rgb(${col})`; c.beginPath(); c.arc(x(pts.length - 1), y(pts[pts.length - 1]), 2.5, 0, 7); c.fill();
  }

  /* ── live ticker tape ────────────────────────────────────── */
  function renderTape() {
    const m = S.market;
    const last = sortedTx()[0];
    const item = (k, v, cls = '') => `<span>${k} <b class="${cls}">${esc(v)}</b></span>`;
    const items = [];
    if (m) {
      items.push(item(TK, m.priceUsd ? '$' + GHfmtP(m.priceUsd) : '—'));
      if (m.chg != null) items.push(item('24h', (m.chg >= 0 ? '+' : '') + Number(m.chg).toFixed(2) + '%', m.chg >= 0 ? 'up' : 'down'));
      items.push(item('Mkt cap', usd(m.mcap)), item('24h vol', usd(m.vol)), item('Liquidity', usd(m.liq)));
      if (m.buys != null) items.push(item('24h buys / sells', `${m.buys} / ${m.sells}`));
    } else items.push(item(TK, S.prelaunch ? 'Pre-launch' : 'Loading…'));
    items.push(item('Capital', `${FX.fmt(C.SEED_SOL, 0)} SOL`));
    items.push(item('Wallets', `${S.wallets.length} public`), item('Executes via', 'Axiom'), item('Chain', 'Solana'));
    items.push(item('Last wallet tx', last ? rel(last.ts) : '—'), item('Refresh', 'Every 5s'));
    const html = items.join('');
    $('#tape').innerHTML = html + html; // doubled for a seamless loop
  }

  function manifesto() {
    const root = $('#mfText'); if (!root) return;
    const walk = (node) => [...node.childNodes].forEach((n) => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((t) => {
          if (!t) return;
          if (/^\s+$/.test(t)) frag.appendChild(document.createTextNode(t));
          else { const sp = document.createElement('span'); sp.className = 'w'; sp.textContent = t; frag.appendChild(sp); }
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1) walk(n);
    });
    walk(root);
    const words = $$('.w', root);
    const tick = () => {
      const r = root.getBoundingClientRect(), vh = innerHeight;
      const p = Math.min(1, Math.max(0, (vh * 0.82 - r.top) / (r.height + vh * 0.3)));
      const lit = Math.round(p * words.length);
      words.forEach((w, i) => w.classList.toggle('on', i < lit));
    };
    addEventListener('scroll', tick, { passive: true }); addEventListener('resize', tick); tick();
  }

  /* ── interface: menu, card tilt, spotlight ───────────────── */
  function ui() {
    const nav = $('#nav'), mb = $('#menuBtn');
    const setOpen = (o) => { nav.classList.toggle('open', o); mb.setAttribute('aria-expanded', o); };
    mb.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
    $$('#mnav a').forEach((a) => a.addEventListener('click', () => setOpen(false)));

    const fine = matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!fine) return;
    const wrap = $('.card3d'), card = $('#heroCard');
    wrap.addEventListener('pointermove', (e) => {
      const r = wrap.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      card.style.transform = `rotateY(${(px - 0.5) * 7}deg) rotateX(${(0.5 - py) * 7}deg)`;
      card.style.setProperty('--gx', px * 100 + '%'); card.style.setProperty('--gy', py * 100 + '%');
    });
    wrap.addEventListener('pointerleave', () => { card.style.transform = ''; });
    $$('[data-spot]').forEach((el) => el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', e.clientX - r.left + 'px'); el.style.setProperty('--my', e.clientY - r.top + 'px');
    }));
  }

  /* ── static wiring ───────────────────────────────────────── */
  function wire() {
    $$('.tk').forEach((el) => { el.textContent = TK; });
    $$('.seed').forEach((el) => { el.textContent = FX.fmt(C.SEED_SOL, 0); });
    $('#heroWalletCount').textContent = S.wallets.length;
    $('#vWallets').textContent = S.wallets.length;
    $$('.wcn').forEach((el) => { el.textContent = S.wallets.length; });
    const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
    const word = WORDS[S.wallets.length] || String(S.wallets.length);
    $$('.wcw').forEach((el) => { el.textContent = el.classList.contains('cap') ? word[0].toUpperCase() + word.slice(1) : word; });
    $('#year').textContent = new Date().getFullYear();

    const buy = C.LINKS.buy || (MINT ? `https://pump.fun/coin/${MINT}` : '');
    ['#buyBtn', '#buyBtn2', '#buyBtn3'].forEach((id) => { const a = $(id); if (buy) a.href = buy; else a.hidden = true; });
    const dex = $('#dexBtn'); if (dex) { if (MINT) dex.href = `https://dexscreener.com/solana/${MINT}`; else dex.hidden = true; }

    $('#caValue').textContent = MINT || 'Announced at launch';
    $('#footCaValue').textContent = MINT ? short(MINT, 6) : 'TBA';
    const copyCa = () => MINT && copy(MINT, 'Contract address copied');
    $('#caBtn').addEventListener('click', copyCa);
    $('#footCa').addEventListener('click', copyCa);

    const links = [
      ['Buy on pump.fun', buy],
      ['DexScreener', MINT ? `https://dexscreener.com/solana/${MINT}` : ''],
      ['Solscan', MINT ? `${EXP}/token/${MINT}` : ''],
      ['X / Twitter', C.LINKS.x], ['Telegram', C.LINKS.telegram], ['GitHub', C.LINKS.github],
    ];
    $('#footLinks').insertAdjacentHTML('beforeend', links.filter(([, u]) => u).map(([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>`).join(''));

    document.addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (b) copy(b.dataset.copy, 'Address copied'); });
    $('#copyAll').addEventListener('click', () => copy(S.wallets.map((w) => `${w.label} ${w.address}`).join('\n'), 'All addresses copied'));
    $('#dlManifest').addEventListener('click', () => {
      const data = { token: { ticker: TK, mint: MINT }, seedSol: C.SEED_SOL, wallets: S.wallets.map((w) => ({ label: w.label, address: w.address })) };
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = 'mm-wallets.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $('#tf').addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      $$('#tf button').forEach((x) => x.classList.toggle('on', x === b));
      S.tf = Number(b.dataset.tf);
      try { await loadCandles(); } catch { /* keep the old candles */ }
      renderChart();
    });
    $('#txRefresh').addEventListener('click', () => refresh(true));
    addEventListener('resize', () => drawSpark());
  }

  /* ── refresh loop ────────────────────────────────────────── */
  let busy = false;
  async function refresh(manual) {
    if (busy || (document.hidden && !manual)) return; // skip while a refresh runs or the tab is hidden
    busy = true;
    const btn = $('#txRefresh');
    if (manual) btn.disabled = true;
    try { await loadMint(); S.rpcOk = true; } catch { S.rpcOk = false; }
    renderStatus();
    // Price paints as soon as it arrives; wallet history can take longer.
    const market = loadMarket().then(refreshCandles).then(() => { renderMarket(); renderChart(); renderTape(); document.body.classList.add('ready'); });
    const [, , act] = await Promise.allSettled([loadBalances(), market, loadActivity()]);
    renderStatus();
    renderBalances();
    renderMarket();
    renderActivity(act.status === 'fulfilled' ? act.value : []);
    renderChart();
    renderTape();
    document.body.classList.add('ready');
    busy = false;
    if (manual) { btn.disabled = false; FX.toast('Updated from Solana'); }
  }

  const flow = new GHFlow($('#flow'));
  flow.setWallets(S.wallets.map((w) => w.label));
  const chart = new GHChart($('#chartCanvas'), $('#tip'));

  FX.init();
  wire();
  ui();
  manifesto();
  renderTape();
  renderStatus();
  renderBalances();
  renderActivity();
  renderChart();
  refresh();
  setInterval(refresh, C.REFRESH_MS);
  // Before launch, look for the token every 1.5s so the page goes live the
  // moment it exists on-chain, without waiting for the next full refresh.
  setInterval(async () => {
    if (S.prelaunch !== true || !MINT || busy || document.hidden) return;
    try { const info = await rpc('getAccountInfo', [MINT, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]); if (info?.value) refresh(); } catch { /* next tick */ }
  }, 1500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
