/* Candlestick chart with every engine trade pinned to its candle.
   Candles are deliberately monochrome so the only colour on the plot is the
   market maker: ▲ green = buy (below the candle), ▼ pink = sell (above). Shape and
   position carry the meaning too, so it never relies on colour alone. */
(function () {
  const ACID = '#1fb866', SELL = '#e0559b', INK = '#f1f1f3', INK2 = '#d4d4d8', DIM = '#71717a', BG = '#111114', LAST = '#f1f1f3';
  const MONO = '"Geist Mono", ui-monospace, monospace', SANS = '"Source Sans 3", system-ui, sans-serif';

  const fmtP = (p) => {
    if (!p) return '—';
    if (p >= 1) return p.toFixed(4);
    const z = -Math.floor(Math.log10(p)) - 1;
    if (z >= 4) return '0.0' + String(z).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[d]) + (p * 10 ** (z + 4)).toFixed(0).padStart(4, '0').slice(0, 4);
    return p.toPrecision(4);
  };

  class Chart {
    constructor(canvas, tip) {
      this.cv = canvas; this.tip = tip;
      this.ctx = canvas.getContext('2d');
      this.candles = []; this.events = []; this.unit = 'SOL'; this.tf = 5;
      this.hover = null;
      new ResizeObserver(() => this.resize()).observe(canvas);
      canvas.addEventListener('pointermove', (e) => { const b = canvas.getBoundingClientRect(); this.hover = { x: e.clientX - b.left, y: e.clientY - b.top }; this.draw(); });
      canvas.addEventListener('pointerleave', () => { this.hover = null; this.tip.hidden = true; this.draw(); });
      this.resize();
    }
    resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const b = this.cv.getBoundingClientRect();
      this.W = b.width; this.H = b.height;
      this.cv.width = b.width * dpr; this.cv.height = b.height * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.draw();
    }
    set({ candles, events, unit, tf, empty }) {
      this.candles = candles; this.events = events; this.unit = unit; this.tf = tf;
      if (empty) this.empty = empty;
      this.draw();
    }

    draw() {
      const c = this.ctx, { W, H } = this;
      if (!W) return;
      c.clearRect(0, 0, W, H);
      const padR = 86, padB = 30, padT = 26, padL = 12;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      // Few candles (a quiet or new market): draw a full-width line instead of a few lonely candles.
      const sparse = this.candles.length < 40;
      let slot = Math.max(7, Math.min(16, plotW / 90));
      const n = sparse ? this.candles.length : Math.min(this.candles.length, Math.floor(plotW / slot));
      const cs = this.candles.slice(-n);
      if (sparse && cs.length) slot = plotW / cs.length;
      if (!cs.length) {
        c.fillStyle = DIM; c.font = `400 15px ${SANS}`; c.textAlign = 'center';
        c.fillText(this.empty || 'Waiting for price data…', W / 2, H / 2);
        return;
      }
      const ms = this.tf * 60_000;
      // bucket events into candles
      const byT = new Map();
      for (const e of this.events) {
        if (e.type !== 'buy' && e.type !== 'sell') continue;
        const k = Math.floor(e.ts / ms) * ms;
        if (!byT.has(k)) byT.set(k, []);
        byT.get(k).push(e);
      }
      let lo = Infinity, hi = -Infinity;
      for (const k of cs) { lo = Math.min(lo, k.l); hi = Math.max(hi, k.h); }
      const span = hi - lo || hi * 0.1 || 1;
      lo = Math.max(0, lo - span * 0.12); hi += span * 0.1;
      const y = (p) => padT + (1 - (p - lo) / (hi - lo)) * plotH;
      const x = (i) => (sparse ? padL + (i + 0.5) * slot : padL + plotW - (cs.length - i - 0.5) * slot);

      // grid + axis
      c.font = `400 10.5px ${MONO}`;
      c.textAlign = 'left'; c.textBaseline = 'middle';
      for (let g = 0; g <= 4; g++) {
        const p = lo + ((hi - lo) * g) / 4, yy = Math.round(y(p)) + 0.5;
        c.strokeStyle = 'rgba(241,241,243,0.05)'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(padL, yy); c.lineTo(padL + plotW, yy); c.stroke();
        c.fillStyle = DIM; c.fillText(fmtP(p), padL + plotW + 10, yy);
      }
      c.textAlign = 'center'; c.textBaseline = 'alphabetic';
      const every = Math.max(1, Math.ceil(90 / slot));
      cs.forEach((k, i) => {
        if ((cs.length - 1 - i) % every) return;
        const d = new Date(k.t);
        const lab = this.tf >= 60 ? `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}h` : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        c.fillStyle = DIM; c.fillText(lab, x(i), H - 10);
      });

      // candles
      const bw = Math.max(3, slot * 0.62);
      if (sparse) {
        const line = () => { c.beginPath(); cs.forEach((k, i) => (i ? c.lineTo(x(i), y(k.c)) : c.moveTo(x(i), y(k.c)))); };
        const g = c.createLinearGradient(0, padT, 0, padT + plotH);
        g.addColorStop(0, 'rgba(241,241,243,0.10)'); g.addColorStop(1, 'rgba(241,241,243,0)');
        line(); c.lineTo(x(cs.length - 1), padT + plotH); c.lineTo(x(0), padT + plotH); c.closePath(); c.fillStyle = g; c.fill();
        line(); c.strokeStyle = INK2; c.lineWidth = 1.6; c.lineJoin = 'round'; c.stroke();
        cs.forEach((k, i) => { c.fillStyle = BG; c.strokeStyle = INK2; c.lineWidth = 1.2; c.beginPath(); c.arc(x(i), y(k.c), cs.length > 24 ? 1.6 : 2.6, 0, 7); c.fill(); c.stroke(); });
      }
      if (!sparse) cs.forEach((k, i) => {
        const xx = Math.round(x(i)) + 0.5;
        const up = k.c >= k.o;
        c.strokeStyle = up ? INK2 : '#52525b'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(xx, y(k.h)); c.lineTo(xx, y(k.l)); c.stroke();
        const top = y(Math.max(k.o, k.c)), bot = y(Math.min(k.o, k.c));
        const h = Math.max(1, bot - top);
        if (up) { c.fillStyle = BG; c.fillRect(xx - bw / 2, top, bw, h); c.strokeRect(xx - bw / 2, top, bw, h); }
        else { c.fillStyle = '#3f3f46'; c.fillRect(xx - bw / 2, top, bw, h); }
      });

      // engine markers
      const tri = (xx, yy, up, color, count) => {
        const s = Math.max(6, Math.min(9, slot * 0.55));
        c.save();
        
        c.beginPath();
        if (up) { c.moveTo(xx, yy - s); c.lineTo(xx + s, yy + s * 0.7); c.lineTo(xx - s, yy + s * 0.7); }
        else { c.moveTo(xx, yy + s); c.lineTo(xx + s, yy - s * 0.7); c.lineTo(xx - s, yy - s * 0.7); }
        c.closePath();
        c.fillStyle = color; c.fill();
        c.shadowBlur = 0; c.lineWidth = 2; c.strokeStyle = BG; c.stroke();
        if (count > 1) { c.fillStyle = color; c.font = `500 9px ${MONO}`; c.textAlign = 'center'; c.fillText('×' + count, xx, up ? yy + s + 12 : yy - s - 5); }
        c.restore();
      };
      cs.forEach((k, i) => {
        const evs = byT.get(k.t);
        if (!evs) return;
        const buys = evs.filter((e) => e.type === 'buy').length, sells = evs.length - buys;
        if (buys) tri(x(i), y(sparse ? k.c : k.l) + 14, true, ACID, buys);
        if (sells) tri(x(i), y(sparse ? k.c : k.h) - 14, false, SELL, sells);
      });

      // last price line
      const last = cs[cs.length - 1];
      const ly = Math.round(y(last.c)) + 0.5;
      c.setLineDash([3, 4]); c.strokeStyle = 'rgba(241,241,243,0.35)';
      c.beginPath(); c.moveTo(padL, ly); c.lineTo(padL + plotW, ly); c.stroke(); c.setLineDash([]);
      c.fillStyle = LAST; c.beginPath(); c.roundRect(padL + plotW + 4, ly - 10, padR - 8, 20, 4); c.fill();
      c.fillStyle = '#09090b'; c.font = `500 10.5px ${MONO}`; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(fmtP(last.c), padL + plotW + 10, ly);

      // hover
      if (this.hover && this.hover.x < padL + plotW) {
        const i = Math.max(0, Math.min(cs.length - 1, sparse ? Math.floor((this.hover.x - padL) / slot) : Math.round(cs.length - 0.5 - (padL + plotW - this.hover.x) / slot)));
        const k = cs[i], xx = Math.round(x(i)) + 0.5;
        c.strokeStyle = 'rgba(241,241,243,0.2)'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(xx, padT); c.lineTo(xx, padT + plotH); c.stroke();
        if (!sparse) { c.fillStyle = 'rgba(241,241,243,0.03)'; c.fillRect(xx - slot / 2, padT, slot, plotH); }
        else { c.fillStyle = INK; c.beginPath(); c.arc(xx, y(k.c), 4, 0, 7); c.fill(); }
        const evs = byT.get(k.t) || [];
        const d = new Date(k.t);
        let html = `<div class="t">${d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>`;
        html += ['Open', 'High', 'Low', 'Close'].map((l, j) => `<div class="row"><span class="dim">${l}</span><b>${fmtP([k.o, k.h, k.l, k.c][j])}</b></div>`).join('');
        if (evs.length) {
          html += '<div class="ev">' + evs.slice(0, 5).map((e) => `<div class="row"><span class="${e.type}">${e.type === 'buy' ? '▲' : '▼'} ${e.label}</span><b>${e.sol.toFixed(3)} SOL</b></div>`).join('') + (evs.length > 5 ? `<div class="dim">+${evs.length - 5} more</div>` : '') + '</div>';
        }
        this.tip.innerHTML = html;
        this.tip.hidden = false;
        const tw = this.tip.offsetWidth, th = this.tip.offsetHeight;
        let tx = xx + 16; if (tx + tw > W - 8) tx = xx - tw - 16;
        this.tip.style.left = tx + 'px';
        this.tip.style.top = Math.max(8, Math.min(H - th - 8, this.hover.y - th / 2)) + 'px';
      }
    }
  }

  window.GHChart = Chart;
  window.GHfmtP = fmtP;
})();
