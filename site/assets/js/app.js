/* Wires the data source to the page. */
(function () {
  const C = window.GH_CONFIG, FX = window.GHFX, D = window.GHData, V = window.GHVerify;
  const $ = (s, r = document) => r.querySelector(s);
  const T = C.TOKEN.ticker.replace(/^\$/, '');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (a, n = 4) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : '—');
  const compact = (v) => FX.fmt(v, 0, 'compact');
  const ago = (ts) => {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  };
  const hhmmss = (ts) => new Date(ts).toLocaleTimeString([], { hour12: false });
  const label = (i) => 'W' + String(i + 1).padStart(2, '0');

  const source = C.API_URL ? new D.LiveSource(C.API_URL) : new D.DemoSource();
  const isDemo = source.kind === 'demo';
  const S = { state: null, seen: -1, events: new Map(), tf: 5, lastCandles: 0, rows: new Map(), verifying: false, chainW: null, offline: false };

  const MODES = {
    buyback: ['Buyback', 'Steady time-weighted buys. A fixed slice of the available budget goes into the market at a regular interval.'],
    defend: ['Defend', 'The engine holds its budget and buys pullbacks, sizing each buy by the depth of the dip. Idle budget above a threshold falls back to steady buys.'],
    mm: ['Market making', 'Two-sided quoting around a moving average. The engine buys below the band and sells small slices above it, subject to the direction lock.'],
  };

  /* ── static bindings ───────────────────────────────────────── */
  document.querySelectorAll('.tk').forEach((el) => (el.textContent = `$${T}`));
  document.querySelectorAll('.seed').forEach((el) => (el.textContent = FX.fmt(C.SEED_SOL || 0, 0)));
  $('#chartPair').textContent = `$${T} / SOL`;
  $('#year').textContent = new Date().getFullYear();
  const mint = C.TOKEN.mint;
  $('#caValue').textContent = mint || 'Not yet deployed';
  const buyHref = C.LINKS.buy || (mint ? `https://pump.fun/coin/${mint}` : '');
  ['#buyBtn', '#buyBtn2'].forEach((id) => {
    const b = $(id);
    if (buyHref) b.href = buyHref;
    else b.addEventListener('click', (e) => { e.preventDefault(); FX.toast('Launching soon'); });
  });
  $('#footLinks').insertAdjacentHTML('beforeend', [
    ['X', C.LINKS.x], ['Telegram', C.LINKS.telegram], ['GitHub', C.LINKS.github],
    ['Solscan', mint ? `${C.EXPLORER}/token/${mint}` : ''], ['DexScreener', mint ? `https://dexscreener.com/solana/${mint}` : ''],
  ].filter(([, u]) => u).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${l}</a>`).join(''));
  if (isDemo) {
    $('#demoBanner').hidden = false;
    if (C.WALLETS?.length) $('#demoBanner span:last-child').innerHTML = '<b>Preview mode.</b> Trading figures are simulated until the engine is connected. Wallet addresses and balances are live on-chain.';
  }

  const copy = async (text, msg = 'Copied') => {
    try { await navigator.clipboard.writeText(text); FX.toast(msg); } catch { FX.toast('Copy failed'); }
  };
  $('#caBtn').addEventListener('click', () => (mint ? copy(mint, 'Contract address copied') : FX.toast('Launching soon')));

  /* ── describe a ledger entry ───────────────────────────────── */
  const sigLink = (sig) => (sig && !isDemo ? ` <a class="sig" href="${C.EXPLORER}/tx/${esc(sig)}" target="_blank" rel="noopener">tx</a>` : '');
  function describe(e) {
    switch (e.type) {
      case 'manifest': return `Published ${e.wallets.length} wallets · strategy ${esc(e.strategy?.mode)}${e.dryRun ? ' · dry run' : ''}`;
      case 'claim': return `+${e.sol.toFixed(4)} SOL creator rewards${e.note ? ' · ' + esc(e.note) : ''}${sigLink(e.sig)}`;
      case 'fund': return `${e.sol.toFixed(4)} SOL → ${esc(e.label)}${sigLink(e.sig)}`;
      case 'buy': return `${e.sol.toFixed(4)} SOL → ${compact(e.tokens)} $${T} · ${esc(e.reason)}${e.dryRun ? ' · dry run' : ''}${sigLink(e.sig)}`;
      case 'sell': return `${compact(e.tokens)} $${T} → ${e.sol.toFixed(4)} SOL · ${esc(e.reason)}${e.dryRun ? ' · dry run' : ''}${sigLink(e.sig)}`;
      case 'burn': return `Burned ${compact(e.tokens)} $${T}${sigLink(e.sig)}`;
      case 'error': return `${esc(e.stage)} failed: ${esc(e.message)}`;
      default: return esc(e.type);
    }
  }

  /* ── renderers ─────────────────────────────────────────────── */
  function renderStatus(st) {
    const cls = S.offline ? 'offline' : isDemo ? 'demo' : 'live';
    const text = S.offline ? 'Engine offline' : isDemo ? 'Preview' : st.dryRun ? 'Live · dry run' : 'Live';
    $('#status').className = 'status ' + cls;
    $('#status b').textContent = text;
    $('#ecDot').className = 'ec-dot ' + cls;
    $('#ecState').textContent = text;
  }

  function lastTrade(st) {
    for (let i = st.ledger.recent.length - 1; i >= 0; i--) { const e = st.ledger.recent[i]; if (e.type === 'buy' || e.type === 'sell') return e; }
    return null;
  }

  function spentToday(st) {
    if (st.strategy.spentToday != null) return st.strategy.spentToday;
    const d = new Date(); d.setUTCHours(0, 0, 0, 0);
    return st.ledger.recent.filter((e) => e.type === 'buy' && e.ts >= d.getTime()).reduce((a, e) => a + e.sol, 0);
  }

  function renderHeroCard(st) {
    $('#ecMode').textContent = (MODES[st.strategy.mode] || [st.strategy.mode])[0];
    const d = st.strategy.lastDecision;
    $('#ecBudget').textContent = `${walletsTotal(st).toFixed(2)} SOL`;
    $('#ecToday').textContent = `${spentToday(st).toFixed(2)} SOL`;
    const lt = lastTrade(st);
    $('#ecLast').textContent = lt ? ago(lt.ts) : 'None yet';
    if (d) $('#brainChip').innerHTML = `<b class="pill ${esc(d.action)}">${esc(d.action)}</b><span>${esc(d.reason)}</span>`;
    drawSpark(st.price.samples);
  }

  function drawSpark(samples) {
    const cv = $('#spark'), dpr = Math.min(devicePixelRatio || 1, 2);
    const b = cv.getBoundingClientRect();
    cv.width = b.width * dpr; cv.height = b.height * dpr;
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pts = samples.filter((s) => s[0] >= Date.now() - 86_400_000);
    if (pts.length < 2) return;
    let lo = Infinity, hi = -Infinity;
    for (const [, p] of pts) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
    const W = b.width, H = b.height, t0 = pts[0][0], t1 = pts[pts.length - 1][0];
    const x = (t) => ((t - t0) / (t1 - t0 || 1)) * W, y = (p) => 4 + (1 - (p - lo) / (hi - lo || 1)) * (H - 8);
    const up = pts[pts.length - 1][1] >= pts[0][1];
    const col = up ? '61,220,151' : '224,85,155';
    c.beginPath(); pts.forEach(([t, p], i) => (i ? c.lineTo(x(t), y(p)) : c.moveTo(x(t), y(p))));
    c.strokeStyle = `rgb(${col})`; c.lineWidth = 1.6; c.lineJoin = 'round'; c.stroke();
    c.lineTo(W, H); c.lineTo(0, H); c.closePath();
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, `rgba(${col},.18)`); g.addColorStop(1, `rgba(${col},0)`);
    c.fillStyle = g; c.fill();
    const chg = ((pts[pts.length - 1][1] - pts[0][1]) / pts[0][1]) * 100;
    $('#ecPrice').textContent = `${window.GHfmtP(pts[pts.length - 1][1])} SOL`;
    const el = $('#ecChg'); el.textContent = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`; el.className = 'delta num ' + (up ? 'up' : 'down');
  }

  /* SOL across executor wallets: real chain balances in preview mode, engine state when live */
  function walletsTotal(st) {
    const list = isDemo && S.chainW ? S.chainW : st.wallets;
    return list.filter((w) => w.role === 'executor').reduce((a, w) => a + (w.sol || 0), 0);
  }

  function renderKpis(st) {
    const t = st.totals;
    const ready = walletsTotal(st);
    const vals = { ...t, ledger: st.ledger.length, ready };
    $('#readySub').textContent = isDemo && S.chainW ? 'Live on-chain balance' : 'Across executor wallets';
    document.querySelectorAll('[data-count]').forEach((el) => FX.count(el, vals[el.dataset.count] || 0, Number(el.dataset.dp || 0), el.dataset.fmt));
    $('#tradeSplit').textContent = `${t.buys} buys · ${t.sells} sells`;
    $('#spentSub').textContent = t.burnedTokens ? `${compact(t.burnedTokens)} $${T} burned` : 'SOL from seed and rewards';
  }

  function renderTape(st) {
    const evs = st.ledger.recent.filter((e) => ['buy', 'sell', 'claim', 'burn'].includes(e.type)).slice(-16).reverse();
    if (!evs.length) { $('#ticker').innerHTML = `<span class="tick">Engine armed. Waiting for the first creator rewards.</span>`.repeat(6); return; }
    const item = (e) => {
      const who = isDemo ? '' : ` · ${short(e.wallet)}`;
      if (e.type === 'claim') return `<span class="tick"><span class="pill claim">Claim</span><b>+${e.sol.toFixed(3)} SOL</b> creator rewards to vault <span class="ago">${ago(e.ts)}</span></span>`;
      if (e.type === 'burn') return `<span class="tick"><span class="pill">Burn</span><b>${compact(e.tokens)} $${T}</b> <span class="ago">${ago(e.ts)}</span></span>`;
      const b = e.type === 'buy';
      return `<span class="tick"><span class="pill ${e.type}">${b ? 'Buy' : 'Sell'}</span><b>${esc(e.label)}</b> ${b ? 'bought' : 'sold'} <b>${compact(e.tokens)} $${T}</b> for ${e.sol.toFixed(3)} SOL <span class="ago">${ago(e.ts)}${who}</span></span>`;
    };
    const html = evs.map(item).join('');
    $('#ticker').innerHTML = html + html;
  }

  function renderStrategy(st) {
    const P = st.strategy, d = P.lastDecision;
    const [name, desc] = MODES[P.mode] || [P.mode, ''];
    $('#brainMode').textContent = name;
    $('#modeDesc').textContent = desc;
    if (d) $('#decision').innerHTML = `<b class="pill ${esc(d.action)}">${esc(d.action)}</b><span>${esc(d.reason)} · ${ago(d.at)}</span>`;
    $('#budget').textContent = `${(d?.budgetSol ?? 0).toFixed(3)} SOL`;
    const today = spentToday(st);
    $('#daily').textContent = `${today.toFixed(2)} / ${P.maxDailySol} SOL`;
    $('#dailyMeter').style.width = Math.min(100, (today / P.maxDailySol) * 100) + '%';
    $('#ruleCooldown').textContent = P.directionCooldownSec >= 60 ? `${Math.round(P.directionCooldownSec / 60)} minutes` : `${P.directionCooldownSec} seconds`;
    const rows = [
      ['Max per trade', `${P.maxTradeSol} SOL`], ['Max per day', `${P.maxDailySol} SOL`],
      ['Min trade', `${P.minTradeSol} SOL`], ['Slippage cap', `${(P.slippageBps / 100).toFixed(1)}%`],
      ...(P.mode === 'mm'
        ? [['Band', `±${P.mmBandPct}%`], ['EMA window', `${P.mmEmaMin} min`], ['Max sell slice', `${P.mmMaxSellPct}% of inventory`]]
        : P.mode === 'defend'
          ? [['Dip trigger', `−${P.dipThresholdPct}%`], ['Dip window', `${P.dipWindowMin} min`], ['Idle overflow', `${P.idleBudgetSol} SOL`]]
          : [['Buy interval', `${P.twapIntervalSec}s`], ['Slice size', `${P.twapSliceFraction * 100}% of budget`]]),
      ['Direction lock', `${P.directionCooldownSec}s`], ['Bought tokens', P.boughtTokens === 'burn' ? 'Burned' : 'Held'],
      ['Claim interval', `${Math.round(P.claimIntervalSec / 60)} min`], ['Engine tick', `${P.tickSec}s`],
    ];
    $('#params').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  }

  /* wallets: live mode → engine state; preview mode → published list + real chain balances */
  function walletList(st) {
    if (!isDemo) return { list: st.wallets, activity: true };
    if (C.WALLETS?.length) {
      const base = [
        ...(C.VAULT ? [{ label: 'Vault', role: 'vault', address: C.VAULT }] : []),
        ...C.WALLETS.map((a, i) => ({ label: label(i), role: 'executor', address: a })),
      ];
      return { list: S.chainW || base.map((w) => ({ ...w, sol: null, tokens: null })), activity: false };
    }
    return { list: st.wallets, activity: true };
  }

  function renderWallets(st) {
    const { list, activity } = walletList(st);
    const execTokens = list.reduce((a, w) => a + (w.role === 'executor' ? w.tokens || 0 : 0), 0);
    const lastBy = {};
    if (activity) for (const e of st.ledger.recent) if (['buy', 'sell', 'fund', 'claim', 'burn'].includes(e.type)) lastBy[e.label] = e;
    const execN = list.filter((w) => w.role === 'executor').length;
    $('#walletCount').textContent = `${list.length} wallets · ${execN} executors${isDemo && C.WALLETS?.length ? ' · balances live from Solana' : ''}`;
    $('#heroWalletCount').textContent = execN;
    const body = $('#walletGrid');
    for (const w of list) {
      let tr = S.rows.get(w.address);
      if (!tr) {
        tr = document.createElement('tr');
        tr.innerHTML = `
          <td><span class="w-name">${esc(w.label)}${w.role === 'vault' ? '<span class="w-tag vault">Creator</span>' : ''}</span></td>
          <td><span class="w-addr" title="${esc(w.address)}">${short(w.address, 6)}</span></td>
          <td class="r num" data-k="sol">—</td><td class="r num" data-k="tok">—</td><td class="r num" data-k="share">—</td>
          <td><div class="w-last" data-k="last">—</div></td>
          <td><div class="w-actions"><button class="icon-btn" data-copy="${esc(w.address)}">Copy</button><a class="icon-btn" href="${C.EXPLORER}/account/${esc(w.address)}" target="_blank" rel="noopener">Solscan</a></div></td>`;
        body.appendChild(tr);
        S.rows.set(w.address, tr);
      }
      tr.querySelector('[data-k=sol]').textContent = w.sol == null ? '…' : w.sol.toFixed(3);
      tr.querySelector('[data-k=tok]').textContent = w.tokens == null ? '…' : compact(w.tokens);
      tr.querySelector('[data-k=share]').textContent = w.role === 'vault' ? '—' : execTokens ? ((w.tokens / execTokens) * 100).toFixed(1) + '%' : '—';
      const last = tr.querySelector('[data-k=last]');
      if (!activity) { last.textContent = 'Awaiting engine'; continue; }
      const e = lastBy[w.label];
      if (e) {
        const txt = e.type === 'buy' ? `<span class="buy">Bought</span> ${compact(e.tokens)} for ${e.sol.toFixed(3)} SOL`
          : e.type === 'sell' ? `<span class="sell">Sold</span> ${compact(e.tokens)} for ${e.sol.toFixed(3)} SOL`
          : e.type === 'fund' ? `Funded ${e.sol.toFixed(4)} SOL by vault`
          : e.type === 'claim' ? `Claimed ${e.sol.toFixed(4)} SOL rewards` : `Burned ${compact(e.tokens)}`;
        last.innerHTML = `${txt} · ${ago(e.ts)}`;
      }
    }
  }

  async function refreshChainWallets() {
    if (!isDemo || !C.WALLETS?.length) return;
    const base = [
      ...(C.VAULT ? [{ label: 'Vault', role: 'vault', address: C.VAULT }] : []),
      ...C.WALLETS.map((a, i) => ({ label: label(i), role: 'executor', address: a })),
    ];
    try { S.chainW = await D.chainWallets(base, mint); if (S.state) { renderWallets(S.state); renderKpis(S.state); renderHeroCard(S.state); } }
    catch (e) { console.warn('wallet balances', e.message); }
  }

  function ledgerRow(e, fresh) {
    const row = document.createElement('div');
    row.className = 'lrow' + (fresh ? ' new' : '');
    row.dataset.seq = e.seq;
    row.innerHTML = `<span class="seq">${e.seq}</span><span class="time">${hhmmss(e.ts)}</span><span class="ty ${e.type}">${e.type}</span><span class="who">${esc(e.label || (e.type === 'manifest' ? 'All' : '—'))}</span><span class="what">${describe(e)}</span><span class="hash">${e.hash.slice(0, 8)}…${e.hash.slice(-4)}</span><span class="chk">✓</span>`;
    return row;
  }

  function renderLedger(st, fresh) {
    const body = $('#ledgerBody');
    const newer = st.ledger.recent.filter((e) => e.seq > S.seen);
    const frag = document.createDocumentFragment();
    for (const e of newer.slice().reverse()) frag.appendChild(ledgerRow(e, fresh));
    body.prepend(frag);
    while (body.children.length > 200) body.lastChild.remove();
    $('#ledgerCount').textContent = st.ledger.length.toLocaleString();
    return newer;
  }

  /* ── chart ─────────────────────────────────────────────────── */
  const chart = new window.GHChart($('#chartCanvas'), $('#tip'));
  async function refreshChart(force) {
    if (!S.state) return;
    const now = Date.now();
    if (!force && !isDemo && now - S.lastCandles < 15_000) { if (S.chartData) chart.set({ ...S.chartData, events: [...S.events.values()], tf: S.tf }); return; }
    S.lastCandles = now;
    try {
      const r = await source.candles(S.tf, S.state);
      S.chartData = r;
      chart.set({ candles: r.candles, events: [...S.events.values()], unit: r.unit, tf: S.tf });
      $('#chartSrc').textContent = `Source: ${r.source}`;
      const cs = r.candles;
      if (cs.length) {
        const last = cs[cs.length - 1].c;
        const dayAgo = cs.find((k) => k.t >= now - 86_400_000) || cs[0];
        const chg = ((last - dayAgo.o) / dayAgo.o) * 100;
        $('#chartPrice').textContent = `${window.GHfmtP(last)} SOL`;
        const el = $('#chartChg');
        el.textContent = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% 24h`;
        el.className = 'delta num ' + (chg >= 0 ? 'up' : 'down');
      }
    } catch (e) { console.warn('chart', e); }
  }
  $('#tf').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $('#tf').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    S.tf = Number(b.dataset.tf);
    refreshChart(true);
  });

  const flow = new window.GHFlow($('#flow'));

  /* ── poll loop ─────────────────────────────────────────────── */
  async function poll(first) {
    try {
      const st = await source.state();
      S.state = st; S.offline = false;
      renderStatus(st);
      if (first) { try { (await source.fullLedger()).forEach((e) => S.events.set(e.seq, e)); } catch { /* recent only */ } }
      st.ledger.recent.forEach((e) => S.events.set(e.seq, e));
      renderHeroCard(st);
      renderKpis(st);
      renderStrategy(st);
      renderWallets(st);
      const newer = renderLedger(st, !first);
      if (first || newer.length) renderTape(st);
      flow.setWallets(st.wallets.filter((w) => w.role === 'executor').map((w) => w.label));
      if (!first) {
        newer.slice(-10).forEach((e, i) => setTimeout(() => {
          if (['claim', 'fund', 'buy', 'sell'].includes(e.type)) flow.burst(e.type, e.label);
          if ((e.type === 'buy' || e.type === 'sell') && !isDemo) {
            const tr = S.rows.get(e.wallet);
            if (tr) { tr.classList.remove('hit', 'sell'); void tr.offsetWidth; tr.classList.add('hit'); if (e.type === 'sell') tr.classList.add('sell'); }
          }
        }, i * 140));
      }
      S.seen = Math.max(S.seen, st.ledger.length - 1);
      refreshChart(first);
    } catch (e) {
      console.warn('poll', e);
      S.offline = true;
      renderStatus(S.state || {});
      if (first) {
        $('#ticker').innerHTML = `<span class="tick">Engine offline. Retrying.</span>`.repeat(8);
        $('#brainChip').innerHTML = '<b class="pill">offline</b><span>Engine unreachable. Retrying.</span>';
      }
    }
  }

  /* ── verify ────────────────────────────────────────────────── */
  $('#verifyBtn').addEventListener('click', async () => {
    if (S.verifying) return;
    S.verifying = true;
    const verdict = $('#verdict');
    verdict.className = 'verdict show busy';
    verdict.textContent = 'Fetching the full ledger…';
    document.querySelectorAll('.lrow').forEach((r) => r.classList.remove('v-ok', 'v-bad'));
    try {
      const entries = await source.fullLedger();
      verdict.textContent = `Recomputing ${entries.length.toLocaleString()} SHA-256 hashes in your browser…`;
      let prev = V.GENESIS, bad = null;
      const ok = new Map();
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const why = e.seq !== i ? 'sequence gap' : V.checkOne(e, prev);
        ok.set(e.seq, !why);
        if (why) { bad = { at: i, why }; break; }
        prev = e.hash;
      }
      const rows = [...document.querySelectorAll('.lrow')];
      rows.forEach((r, i) => setTimeout(() => {
        const s = Number(r.dataset.seq);
        if (ok.has(s) || bad) r.classList.add(ok.get(s) === false || (bad && s >= bad.at) ? 'v-bad' : 'v-ok');
      }, Math.min(i * 8, 1000)));
      setTimeout(() => {
        if (bad) { verdict.className = 'verdict show bad'; verdict.textContent = `Chain broken at entry ${bad.at}: ${bad.why}. Do not trust this ledger.`; }
        else { verdict.className = 'verdict show ok'; verdict.textContent = `✓ Chain intact. ${entries.length.toLocaleString()} entries verified from genesis. Head ${prev.slice(0, 16)}…${prev.slice(-6)}${isDemo ? ' (preview ledger)' : ''}`; }
        S.verifying = false;
      }, Math.min(rows.length * 8, 1000) + 150);
    } catch (e) {
      verdict.className = 'verdict show bad';
      verdict.textContent = `Could not fetch the ledger: ${e.message}`;
      S.verifying = false;
    }
  });

  /* ── wallet actions ────────────────────────────────────────── */
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (b) copy(b.dataset.copy, 'Address copied'); });
  $('#copyAll').addEventListener('click', () => S.state && copy(walletList(S.state).list.map((w) => `${w.label}\t${w.address}`).join('\n'), 'All addresses copied'));
  $('#dlManifest').addEventListener('click', () => {
    if (!S.state) return;
    const m = {
      token: { ticker: T, mint: mint || null }, generatedAt: new Date().toISOString(),
      ledgerHead: isDemo ? null : S.state.ledger.head,
      wallets: walletList(S.state).list.map(({ label: l, role, address }) => ({ label: l, role, address })),
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(m, null, 2)], { type: 'application/json' }));
    a.download = `${T.toLowerCase()}-wallets.json`;
    a.click();
  });

  /* ── go ────────────────────────────────────────────────────── */
  FX.init();
  poll(true);
  refreshChainWallets();
  setInterval(() => poll(false), C.POLL_MS);
  setInterval(refreshChainWallets, 60_000);
  setInterval(() => { if (S.state) renderTape(S.state); }, 30_000);
  addEventListener('resize', () => S.state && drawSpark(S.state.price.samples));
})();
