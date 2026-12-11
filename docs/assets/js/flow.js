/* "The machine": rewards → vault → executor wallets → chart, drawn live.
   Ambient particles idle along every path; real ledger events fire bright bursts
   down the exact path they took (claim, fund to Wxx, buy from Wxx). */
(function () {
  const ACID = '#3ddc97', ICE = '#a1a1aa', VIOLET = '#d4d4d8', SELL = '#e0559b', INK = '#f1f1f3', DIM = '#71717a';
  const SANS = '"Source Sans 3", system-ui, sans-serif', MONO = '"Geist Mono", ui-monospace, monospace';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  class Flow {
    constructor(canvas) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.labels = ['W01', 'W02', 'W03', 'W04', 'W05', 'W06', 'W07', 'W08'];
      this.parts = [];
      this.hits = {};
      this.spark = [];
      this.visible = true;
      new ResizeObserver(() => this.resize()).observe(canvas);
      new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; }).observe(canvas);
      this.resize();
      this.loop = this.loop.bind(this);
      requestAnimationFrame(this.loop);
    }

    setSpark(values) { this.spark = values.slice(-60); }

    setWallets(labels) {
      if (labels.length && labels.join() !== this.labels.join()) { this.labels = labels; this.layout(); }
    }

    resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const b = this.cv.getBoundingClientRect();
      this.W = b.width; this.H = b.height;
      this.cv.width = b.width * dpr; this.cv.height = b.height * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.layout();
    }

    layout() {
      const { W, H } = this;
      this.vertical = W < 640;
      const n = this.labels.length;
      const P = (x, y) => (this.vertical ? { x: y * W, y: x * H } : { x: x * W, y: y * H });
      this.src = P(0.09, 0.5);
      this.vault = P(0.33, 0.5);
      this.chart = P(0.9, 0.5);
      this.ws = this.labels.map((label, i) => ({ label, ...P(0.62, n === 1 ? 0.5 : 0.08 + (0.84 * i) / (n - 1)) }));
    }

    path(a, b) {
      // cubic bezier along the main axis
      if (this.vertical) { const my = (a.y + b.y) / 2; return [a, { x: a.x, y: my }, { x: b.x, y: my }, b]; }
      const mx = (a.x + b.x) / 2; return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b];
    }
    at([p0, p1, p2, p3], t) {
      const u = 1 - t;
      return {
        x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
      };
    }

    burst(kind, label) {
      const w = this.ws.find((x) => x.label === label) || this.ws[Math.floor(Math.random() * this.ws.length)];
      let path, color, count;
      if (kind === 'claim') { path = this.path(this.src, this.vault); color = ICE; count = 26; }
      else if (kind === 'fund') { path = this.path(this.vault, w); color = VIOLET; count = 10; }
      else if (kind === 'sell') { path = this.path(this.chart, w); color = SELL; count = 18; }
      else { path = this.path(w, this.chart); color = ACID; count = 22; }
      for (let i = 0; i < count; i++) this.parts.push({ path, t: -i * 0.018, v: 0.011 + Math.random() * 0.004, color, size: 2.2 + Math.random() * 1.8, bright: true });
      if (w && kind !== 'claim') this.hits[w.label] = { t: 1, color };
      if (kind === 'claim') this.hits.VAULT = { t: 1, color: ICE };
    }

    ambient() {
      if (this.parts.length > 260 || Math.random() > 0.35) return;
      const r = Math.random();
      const w = this.ws[Math.floor(Math.random() * this.ws.length)];
      const path = r < 0.25 ? this.path(this.src, this.vault) : r < 0.6 ? this.path(this.vault, w) : this.path(w, this.chart);
      this.parts.push({ path, t: 0, v: 0.004 + Math.random() * 0.004, color: INK, size: 1.2, bright: false });
    }

    node(x, y, w, h, label, sub, color, hit) {
      const c = this.ctx;
      const glow = hit ? hit.t : 0;
      c.save();
      c.fillStyle = '#111114';
      c.strokeStyle = glow ? hit.color : '#2e2e36';
      c.lineWidth = 1;
      if (glow) { c.shadowColor = hit.color; c.shadowBlur = 14 * glow; }
      c.beginPath(); c.roundRect(x - w / 2, y - h / 2, w, h, 4); c.fill(); c.stroke();
      c.shadowBlur = 0;
      c.fillStyle = color;
      c.font = h > 40 ? `600 15px ${SANS}` : `500 11px ${MONO}`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(label, x, sub ? y - 8 : y + 1);
      if (sub) { c.fillStyle = DIM; c.font = `400 9.5px ${MONO}`; c.fillText(sub.toUpperCase(), x, y + 11); }
      c.restore();
    }

    loop() {
      requestAnimationFrame(this.loop);
      if (!this.visible) return;
      const c = this.ctx, { W, H } = this;
      c.clearRect(0, 0, W, H);

      // wires
      c.lineWidth = 1;
      const wires = [this.path(this.src, this.vault), ...this.ws.map((w) => this.path(this.vault, w)), ...this.ws.map((w) => this.path(w, this.chart))];
      c.strokeStyle = 'rgba(241,241,243,0.07)';
      for (const p of wires) { c.beginPath(); c.moveTo(p[0].x, p[0].y); c.bezierCurveTo(p[1].x, p[1].y, p[2].x, p[2].y, p[3].x, p[3].y); c.stroke(); }

      // particles
      if (!reduce) this.ambient();
      c.globalCompositeOperation = 'lighter';
      this.parts = this.parts.filter((p) => {
        p.t += p.v;
        if (p.t < 0) return true;
        if (p.t > 1) return false;
        const q = this.at(p.path, p.t);
        c.globalAlpha = p.bright ? 0.95 : 0.28 * Math.sin(p.t * Math.PI);
        c.fillStyle = p.color;
        if (p.bright) { c.shadowColor = p.color; c.shadowBlur = 6; }
        c.beginPath(); c.arc(q.x, q.y, p.size, 0, Math.PI * 2); c.fill();
        c.shadowBlur = 0;
        return true;
      });
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';

      for (const k in this.hits) { this.hits[k].t *= 0.95; if (this.hits[k].t < 0.02) delete this.hits[k]; }

      // nodes
      const big = this.vertical ? [128, 46] : [150, 60];
      this.node(this.src.x, this.src.y, big[0], big[1], 'Creator rewards', 'from every trade', INK, null);
      this.node(this.vault.x, this.vault.y, big[0], big[1], 'Vault', 'claims and splits', INK, this.hits.VAULT);
      const ww = this.vertical ? Math.min(44, (W - 20) / this.ws.length - 4) : 64;
      for (const w of this.ws) this.node(w.x, w.y, ww, this.vertical ? 28 : 26, w.label, null, INK, this.hits[w.label]);

      // chart node with live sparkline
      const cw = big[0], ch = this.vertical ? 56 : 92;
      this.node(this.chart.x, this.chart.y, cw, ch, '', null, INK, null);
      c.save();
      c.fillStyle = INK; c.font = `600 15px ${SANS}`; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
      c.fillText('Market', this.chart.x - cw / 2 + 12, this.chart.y - ch / 2 + 22);
      const sx = this.chart.x - cw / 2 + 12, sw = cw - 24, sy = this.chart.y + ch / 2 - 12, sh = ch - 42;
      if (this.spark.length > 1) {
        // the real price line, from the same candles as the market chart
        const mn = Math.min(...this.spark), mxv = Math.max(...this.spark);
        c.beginPath();
        this.spark.forEach((v, i) => { const x = sx + (i / (this.spark.length - 1)) * sw, y = sy - ((v - mn) / (mxv - mn || 1)) * sh; i ? c.lineTo(x, y) : c.moveTo(x, y); });
        c.strokeStyle = '#d4d4d8'; c.lineWidth = 1.5; c.stroke();
      } else {
        c.setLineDash([3, 4]); c.strokeStyle = '#3f3f48'; c.beginPath(); c.moveTo(sx, sy - sh / 2); c.lineTo(sx + sw, sy - sh / 2); c.stroke(); c.setLineDash([]);
      }
      c.restore();
    }
  }

  window.GHFlow = Flow;
})();
