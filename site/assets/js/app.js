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

  const source = C.API_URL ? new D.LiveSource(C.API_URL) : new D.DemoSource();
  const isDemo = source.kind === 'demo';
  const S = { state: null, seen: -1, events: new Map(), tf: 5, lastCandles: 0, cards: new Map(), verifying: false };

  /* ── static bindings ───────────────────────────────────────── */
  document.querySelectorAll('.tk').forEach((el) => (el.textContent = `$${T}`));
  document.querySelectorAll('.tk-plain').forEach((el) => (el.textContent = `$${T}`));
  $('#chartPair').textContent = `$${T} / SOL`;
  $('#year').textContent = new Date().getFullYear();
  const mint = C.TOKEN.mint;
  $('#caValue').textContent = mint || 'launching soon';
  const buyHref = C.LINKS.buy || (mint ? `https://pump.fun/coin/${mint}` : '');
  if (buyHref) $('#buyBtn').href = buyHref; else $('#buyBtn').addEventListener('click', (e) => { e.preventDefault(); FX.toast('LAUNCHING SOON'); });
  $('#footLinks').innerHTML = [
    ['X', C.LINKS.x], ['Telegram', C.LINKS.telegram], ['GitHub', C.LINKS.github],
    ['Solscan', mint ? `${C.EXPLORER}/token/${mint}` : ''], ['DexScreener', mint ? `https://dexscreener.com/solana/${mint}` : ''],
  ].filter(([, u]) => u).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${l}</a>`).join('');
  if (isDemo) { $('#demoBanner').hidden = false; document.body.classList.add('demo'); }
  const fitGiant = () => { const n = `$${T}`.length; document.querySelector('.foot-giant').style.setProperty('--fg', Math.min(29, 108 / n) + 'vw'); };
  fitGiant();

  const copy = async (text, msg = 'COPIED') => {
    try { await navigator.clipboard.writeText(text); FX.toast(msg); } catch { FX.toast('COPY FAILED'); }
  };
  $('#caBtn').addEventListener('click', () => (mint ? copy(mint, 'CA COPIED') : FX.toast('LAUNCHING SOON')));

  setInterval(() => { $('#clock').textContent = new Date().toISOString().slice(11, 19) + ' UTC'; }, 1000);

  /* ── boot ──────────────────────────────────────────────────── */
  const bootLines = [
    ['mounting vault', 'ok'],
    ['loading public wallet manifest', 'ok'],
    ['connecting engine', isDemo ? 'demo feed' : 'ok'],
    ['loading sha-256 ledger', 'ok'],
    ['polishing glass', 'ok'],
  ];
  async function boot(ready) {
    document.body.classList.add('booting');
    const log = $('#bootLog'), bar = $('#bootBar');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let html = '';
    for (let i = 0; i < bootLines.length; i++) {
      const [l, r] = bootLines[i];
      html += `<span class="dim">&gt;</span> ${l}${'.'.repeat(36 - l.length)}`;
      log.innerHTML = html;
      await new Promise((res) => setTimeout(res, reduce ? 0 : 160 + Math.random() * 120));
      if (i === 2) await ready;
      html += ` <span class="ok">${r}</span>\n`;
      log.innerHTML = html;
      bar.style.width = ((i + 1) / bootLines.length) * 100 + '%';
    }
    await new Promise((res) => setTimeout(res, reduce ? 0 : 220));
    $('#boot').classList.add('done');
    document.body.classList.remove('booting');
    document.body.classList.add('ready');
    setTimeout(() => $('#boot').classList.add('gone'), 1200);
  }

  /* ── describe a ledger entry ───────────────────────────────── */
  const sigLink = (sig, text = 'tx') => (sig && !isDemo ? ` <a class="sig" href="${C.EXPLORER}/tx/${esc(sig)}" target="_blank" rel="noopener">${text}↗</a>` : '');
  function describe(e) {
    switch (e.type) {
      case 'manifest': return `published ${e.wallets.length} wallets · strategy ${esc(e.strategy?.mode)}${e.dryRun ? ' · dry-run' : ''}`;
      case 'claim': return `+${e.sol.toFixed(4)} SOL creator rewards${e.note ? ' · ' + esc(e.note) : ''}${sigLink(e.sig)}`;
      case 'fund': return `${e.sol.toFixed(4)} SOL → ${esc(e.label)}${sigLink(e.sig)}`;
      case 'buy': return `${e.sol.toFixed(4)} SOL → ${compact(e.tokens)} $${T} · ${esc(e.reason)}${e.dryRun ? ' · DRY-RUN' : ''}${sigLink(e.sig)}`;
      case 'sell': return `${compact(e.tokens)} $${T} → ${e.sol.toFixed(4)} SOL · ${esc(e.reason)}${e.dryRun ? ' · DRY-RUN' : ''}${sigLink(e.sig)}`;
      case 'burn': return `burned ${compact(e.tokens)} $${T}${sigLink(e.sig)}`;
      case 'error': return `${esc(e.stage)} failed: ${esc(e.message)}`;
      default: return esc(e.type);
    }
  }

  /* ── renderers ─────────────────────────────────────────────── */
  function renderStatus(st, err) {
    const el = $('#status');
    el.className = 'status ' + (err ? '' : isDemo ? 'demo' : 'live');
    el.querySelector('b').textContent = err ? 'ENGINE OFFLINE' : isDemo ? 'DEMO' : st.dryRun ? 'LIVE · DRY RUN' : 'LIVE';
  }

  function renderStats(st) {
    const t = st.totals;
    const ready = st.wallets.filter((w) => w.role === 'executor').reduce((a, w) => a + Math.max(0, w.sol - 0.006), 0);
    const vals = { ...t, wallets: st.wallets.length, ledger: st.ledger.length, ready };
    document.querySelectorAll('[data-count]').forEach((el) => FX.count(el, vals[el.dataset.count] || 0, Number(el.dataset.dp || 0), el.dataset.fmt));
    $('#tradeSplit').textContent = `${t.buys} buys · ${t.sells} sells`;
    $('#headSub').textContent = `head ${st.ledger.head.slice(0, 10)}…`;
    $('#heroWalletCount').textContent = st.wallets.filter((w) => w.role === 'executor').length;
    $('#spentSub').textContent = t.burnedTokens ? `${compact(t.burnedTokens)} $${T} burned` : 'from creator rewards only';
  }

  function renderTicker(st) {
    const evs = st.ledger.recent.filter((e) => ['buy', 'sell', 'claim', 'burn'].includes(e.type)).slice(-16).reverse();
    if (!evs.length) { $('#ticker').innerHTML = `<span class="tick">ENGINE ARMED · WAITING FOR FIRST CREATOR REWARDS ·</span>`.repeat(6); return; }
    const item = (e) => {
      if (e.type === 'claim') return `<span class="tick"><span class="s">CLAIM</span><b>+${e.sol.toFixed(3)} SOL</b> creator rewards → VAULT <span class="ago">${ago(e.ts)}</span></span>`;
      if (e.type === 'burn') return `<span class="tick"><span class="s">BURN</span><b>${compact(e.tokens)}</b> $${T} <span class="ago">${ago(e.ts)}</span></span>`;
      const b = e.type === 'buy';
      return `<span class="tick"><span class="s ${b ? '' : 'sell'}">${b ? 'BUY' : 'SELL'}</span><b>${esc(e.label)}</b> ${b ? 'bought' : 'sold'} <b>${compact(e.tokens)}</b> $${T} ${b ? 'for' : 'for'} ${e.sol.toFixed(3)} SOL <span class="ago">${short(e.wallet)} · ${ago(e.ts)}</span></span>`;
    };
    const html = evs.map(item).join('');
    $('#ticker').innerHTML = html + html;
  }

  function renderBrain(st) {
    const P = st.strategy, d = P.lastDecision;
    $('#brainMode').textContent = { buyback: 'Buyback', defend: 'Defend', mm: 'Market make' }[P.mode] || P.mode;
    const dec = $('#decision');
    if (d) {
      dec.querySelector('b').textContent = d.action.toUpperCase();
      dec.querySelector('b').className = d.action;
      dec.querySelector('span').textContent = `${d.reason} · ${ago(d.at)}`;
      $('#brainChip span').textContent = `ENGINE: ${d.action.toUpperCase()} — ${d.reason}`;
    }
    const budget = d?.budgetSol ?? st.wallets.filter((w) => w.role === 'executor').reduce((a, w) => a + Math.max(0, w.sol - 0.006), 0);
    $('#budget').textContent = `${budget.toFixed(3)} SOL`;
    const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
    const today = P.spentToday ?? st.ledger.recent.filter((e) => e.type === 'buy' && e.ts >= dayStart.getTime()).reduce((a, e) => a + e.sol, 0);
    $('#daily').textContent = `${today.toFixed(2)} / ${P.maxDailySol} SOL`;
    $('#dailyMeter').style.width = Math.min(100, (today / P.maxDailySol) * 100) + '%';
    $('#ruleCooldown').textContent = P.directionCooldownSec >= 60 ? `${Math.round(P.directionCooldownSec / 60)} min` : `${P.directionCooldownSec}s`;
    const rows = [
      ['Max per trade', `${P.maxTradeSol} SOL`], ['Max per day', `${P.maxDailySol} SOL`],
      ['Min trade', `${P.minTradeSol} SOL`], ['Slippage cap', `${(P.slippageBps / 100).toFixed(1)}%`],
      ...(P.mode === 'mm'
        ? [['Band', `±${P.mmBandPct}%`], ['EMA window', `${P.mmEmaMin}m`], ['Max sell slice', `${P.mmMaxSellPct}% inv.`]]
        : P.mode === 'defend'
          ? [['Dip trigger', `−${P.dipThresholdPct}%`], ['Dip window', `${P.dipWindowMin}m`], ['Idle overflow', `${P.idleBudgetSol} SOL`]]
          : [['TWAP every', `${P.twapIntervalSec}s`], ['Slice', `${P.twapSliceFraction * 100}% budget`]]),
      ['Direction lock', `${P.directionCooldownSec}s`], ['Bought tokens', P.boughtTokens === 'burn' ? 'BURNED' : 'HELD'],
      ['Claim every', `${Math.round(P.claimIntervalSec / 60)}m`], ['Engine tick', `${P.tickSec}s`],
    ];
    $('#params').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  }

  function renderWallets(st) {
    const grid = $('#walletGrid');
    const execTokens = st.wallets.reduce((a, w) => a + (w.role === 'executor' ? w.tokens : 0), 0) || 1;
    const lastBy = {};
    for (const e of st.ledger.recent) if (['buy', 'sell', 'fund', 'claim', 'burn'].includes(e.type)) lastBy[e.label] = e;
    for (const w of st.wallets) {
      let card = S.cards.get(w.address);
      if (!card) {
        card = document.createElement('article');
        card.className = `wallet reveal ${w.role}`;
        card.innerHTML = `
          <div class="w-top"><span class="w-label">${esc(w.label)}</span><span class="w-role">${w.role === 'vault' ? 'CREATOR' : 'EXECUTOR'}</span></div>
          <div class="w-addr"><code title="${esc(w.address)}">${esc(w.address)}</code><button data-copy="${esc(w.address)}">COPY</button>${isDemo ? '' : `<a href="${C.EXPLORER}/account/${esc(w.address)}" target="_blank" rel="noopener">SCAN↗</a>`}</div>
          <div class="w-nums"><div><span>SOL</span><b data-k="sol">0</b></div><div><span>$${T}</span><b data-k="tok">0</b></div><div><span>${w.role === 'vault' ? 'ROLE' : 'SHARE'}</span><b data-k="share">—</b></div></div>
          <div class="w-last" data-k="last">no activity yet</div>`;
        grid.appendChild(card);
        S.cards.set(w.address, card);
      }
      card.querySelector('[data-k=sol]').textContent = w.sol.toFixed(3);
      card.querySelector('[data-k=tok]').textContent = compact(w.tokens);
      card.querySelector('[data-k=share]').textContent = w.role === 'vault' ? 'CLAIM' : ((w.tokens / execTokens) * 100).toFixed(1) + '%';
      const e = lastBy[w.label];
      if (e) {
        const txt = e.type === 'buy' ? `<span class="buy">▲ bought</span> ${compact(e.tokens)} for ${e.sol.toFixed(3)} SOL`
          : e.type === 'sell' ? `<span class="sell">▼ sold</span> ${compact(e.tokens)} for ${e.sol.toFixed(3)} SOL`
          : e.type === 'fund' ? `funded ${e.sol.toFixed(4)} SOL by VAULT`
          : e.type === 'claim' ? `claimed ${e.sol.toFixed(4)} SOL rewards` : `burned ${compact(e.tokens)}`;
        card.querySelector('[data-k=last]').innerHTML = `${txt} · ${ago(e.ts)}`;
      }
    }
    FX.observe(grid.parentElement);
  }

  function ledgerRow(e, fresh) {
    const row = document.createElement('div');
    row.className = 'lrow' + (fresh ? ' new' : '');
    row.dataset.seq = e.seq;
    row.innerHTML = `<span class="seq">#${e.seq}</span><span class="time">${hhmmss(e.ts)}</span><span class="ty ${e.type}">${e.type}</span><span class="who">${esc(e.label || (e.type === 'manifest' ? 'ALL' : '—'))}</span><span class="what">${describe(e)}</span><span class="hash">${e.hash.slice(0, 8)}…${e.hash.slice(-4)}</span><span class="chk">✓</span>`;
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
    if (!force && !isDemo && now - S.lastCandles < 15_000) { chart.set({ ...S.chartData, events: [...S.events.values()], tf: S.tf }); return; }
    S.lastCandles = now;
    try {
      const r = await source.candles(S.tf, S.state);
      S.chartData = r;
      chart.set({ candles: r.candles, events: [...S.events.values()], unit: r.unit, tf: S.tf });
      $('#chartSrc').textContent = `source: ${r.source}`;
      const cs = r.candles;
      if (cs.length) {
        const last = cs[cs.length - 1].c;
        const dayAgo = cs.find((k) => k.t >= now - 86_400_000) || cs[0];
        const chg = ((last - dayAgo.o) / dayAgo.o) * 100;
        $('#chartPrice').textContent = `${window.GHfmtP(last)} SOL`;
        const el = $('#chartChg');
        el.textContent = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% 24h`;
        el.className = 'chart-chg mono ' + (chg >= 0 ? 'up' : 'down');
      }
    } catch (e) { console.warn('chart', e); }
  }
  $('#tf').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $('#tf').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    S.tf = Number(b.dataset.tf);
    refreshChart(true);
  });

  /* ── flow ──────────────────────────────────────────────────── */
  const flow = new window.GHFlow($('#flow'));

  /* ── poll loop ─────────────────────────────────────────────── */
  async function poll(first) {
    try {
      const st = await source.state();
      S.state = st;
      renderStatus(st);
      if (first) {
        // seed chart markers with the whole history
        try { (await source.fullLedger()).forEach((e) => S.events.set(e.seq, e)); } catch { /* recent only */ }
      }
      st.ledger.recent.forEach((e) => S.events.set(e.seq, e));
      renderStats(st);
      renderBrain(st);
      renderWallets(st);
      const newer = renderLedger(st, !first);
      if (!first || newer.length) renderTicker(st);
      flow.setWallets(st.wallets.filter((w) => w.role === 'executor').map((w) => w.label));
      if (!first) {
        newer.slice(-10).forEach((e, i) => setTimeout(() => {
          if (['claim', 'fund', 'buy', 'sell'].includes(e.type)) flow.burst(e.type, e.label);
          if (e.type === 'buy' || e.type === 'sell') {
            FX.flash(e.type);
            const card = S.cards.get(e.wallet);
            if (card) { card.classList.remove('hit', 'sell'); void card.offsetWidth; card.classList.add('hit'); if (e.type === 'sell') card.classList.add('sell'); }
          }
        }, i * 140));
      }
      S.seen = Math.max(S.seen, st.ledger.length - 1);
      refreshChart(first);
    } catch (e) {
      console.warn('poll', e);
      renderStatus(null, true);
      if (first) {
        $('#ticker').innerHTML = `<span class="tick">ENGINE OFFLINE · RETRYING ·</span>`.repeat(8);
        $('#brainChip span').textContent = 'ENGINE: offline — retrying';
      }
    }
  }

  /* ── verify ────────────────────────────────────────────────── */
  $('#verifyBtn').addEventListener('click', async () => {
    if (S.verifying) return;
    S.verifying = true;
    const verdict = $('#verdict');
    verdict.className = 'term-verdict mono show';
    verdict.textContent = '… fetching full ledger';
    document.querySelectorAll('.lrow').forEach((r) => r.classList.remove('v-ok', 'v-bad'));
    try {
      const entries = await source.fullLedger();
      verdict.textContent = `… recomputing ${entries.length.toLocaleString()} SHA-256 hashes in your browser`;
      let prev = V.GENESIS, bad = null;
      const results = [];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const why = e.seq !== i ? 'sequence gap' : V.checkOne(e, prev);
        results.push([e.seq, !why]);
        if (why) { bad = { at: i, why }; break; }
        prev = e.hash;
      }
      // animate rows top→bottom (newest first) as a cascade
      const rows = [...document.querySelectorAll('.lrow')];
      const ok = new Map(results);
      rows.forEach((r, i) => setTimeout(() => {
        const s = Number(r.dataset.seq);
        r.classList.add(ok.get(s) === false || (bad && s >= bad.at) ? 'v-bad' : 'v-ok');
      }, Math.min(i * 12, 1600)));
      setTimeout(() => {
        if (bad) { verdict.className = 'term-verdict mono show bad'; verdict.textContent = `✗ CHAIN BROKEN at entry #${bad.at}: ${bad.why}. Do not trust this ledger.`; }
        else { verdict.className = 'term-verdict mono show ok'; verdict.textContent = `✓ CHAIN INTACT — ${entries.length.toLocaleString()} entries verified from genesis · head ${prev.slice(0, 16)}…${prev.slice(-6)}${isDemo ? ' · (demo ledger)' : ''}`; FX.flash('buy'); }
        S.verifying = false;
      }, Math.min(rows.length * 12, 1600) + 200);
    } catch (e) {
      verdict.className = 'term-verdict mono show bad';
      verdict.textContent = `✗ could not fetch ledger: ${e.message}`;
      S.verifying = false;
    }
  });

  /* ── wallet actions ────────────────────────────────────────── */
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (b) copy(b.dataset.copy, 'ADDRESS COPIED'); });
  $('#copyAll').addEventListener('click', () => S.state && copy(S.state.wallets.map((w) => `${w.label}\t${w.address}`).join('\n'), 'ALL ADDRESSES COPIED'));
  $('#dlManifest').addEventListener('click', () => {
    if (!S.state) return;
    const m = { token: S.state.token, demo: isDemo, generatedAt: new Date().toISOString(), ledgerHead: S.state.ledger.head, wallets: S.state.wallets.map(({ label, role, address }) => ({ label, role, address })) };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(m, null, 2)], { type: 'application/json' }));
    a.download = 'glasshouse-manifest.json';
    a.click();
  });

  /* ── go ────────────────────────────────────────────────────── */
  FX.init();
  const first = poll(true);
  boot(first);
  setInterval(() => poll(false), C.POLL_MS);
  setInterval(() => { if (S.state) { renderTicker(S.state); } }, 30_000);
})();
