/* Small UI helpers: scroll reveals, number formatting/counters, toast, nav state. */
(function () {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FX = {};

  FX.observe = (root = document) => {
    const io = FX._io || (FX._io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('in'); FX._io.unobserve(e.target); }
    }), { threshold: 0.08, rootMargin: '0px 0px -4% 0px' }));
    root.querySelectorAll('.reveal:not(.in)').forEach((el) => io.observe(el));
  };

  FX.fmt = (v, dp = 0, mode) => {
    if (mode === 'compact') {
      const a = Math.abs(v);
      if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
      if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
      if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
      return v.toFixed(0);
    }
    return v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  };

  FX.count = (el, to, dp = 0, mode) => {
    const from = Number(el.dataset.v || 0);
    el.dataset.v = to;
    if (from === to) { el.textContent = FX.fmt(to, dp, mode); return; }
    if (from && to > from) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    if (reduce) { el.textContent = FX.fmt(to, dp, mode); return; }
    const start = performance.now(), dur = from ? 700 : 1200;
    const step = (now) => {
      const k = Math.min(1, (now - start) / dur);
      el.textContent = FX.fmt(from + (to - from) * (1 - Math.pow(1 - k, 3)), dp, mode);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  FX.toast = (msg) => {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(FX._tt); FX._tt = setTimeout(() => t.classList.remove('show'), 1800);
  };

  FX.init = () => {
    FX.observe();
    const nav = document.getElementById('nav');
    const onScroll = () => nav.classList.toggle('scrolled', scrollY > 8);
    addEventListener('scroll', onScroll, { passive: true }); onScroll();
  };

  window.GHFX = FX;
})();
