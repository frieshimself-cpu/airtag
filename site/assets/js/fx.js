/* Visual effects: liquid-glass shader background, cursor, magnetic buttons,
   text scramble, scroll reveals, number counters, pointer spotlights. */
(function () {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const FX = {};

  /* ── shader background ─────────────────────────────────────── */
  const FRAG = `
precision highp float;
uniform vec2 r; uniform float t; uniform vec2 m; uniform float bp; uniform float sp; uniform float sc;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y);}
float fbm(vec2 p){float v=0.,a=.5;mat2 R=mat2(.8,-.6,.6,.8);for(int i=0;i<5;i++){v+=a*n(p);p=R*p*2.03;a*=.5;}return v;}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*r)/r.y;
  uv.y+=sc;
  vec2 mm=(m-.5*r)/r.y; mm.y+=sc;
  vec2 dm=uv-mm; float d=length(dm);
  vec2 q=vec2(fbm(uv*1.3+t*.025),fbm(uv*1.3-t*.02+4.7));
  vec2 w=uv+q*1.1+.10*exp(-d*4.)*dm/(d+.001);
  float f=fbm(w*2.+t*.035);
  float bands=abs(fract(f*6.5-t*.03)-.5);
  float ridge=smoothstep(.045,0.,bands);
  float caustic=pow(1.-abs(sin(f*16.+t*.18)),14.);
  float fall=smoothstep(1.5,.1,length(uv*vec2(.8,1.)));
  vec3 col=vec3(.014,.014,.018);
  col+=vec3(.20,.26,.30)*.10*f;
  col+=vec3(.83,1.,.23)*(ridge*.075+caustic*.05)*fall;
  col+=vec3(.49,.97,1.)*caustic*.035*fall;
  col+=vec3(.83,1.,.23)*.05*exp(-d*3.5);
  float rad=(1.-bp)*1.6; float ring=smoothstep(.05,0.,abs(length(uv-vec2(0.,sc))-rad))*bp;
  col+=vec3(.83,1.,.23)*(ring*.55+bp*.10*ridge);
  float rad2=(1.-sp)*1.6; float ring2=smoothstep(.05,0.,abs(length(uv-vec2(0.,sc))-rad2))*sp;
  col+=vec3(1.,.30,.55)*(ring2*.5+sp*.08*ridge);
  gl_FragColor=vec4(col,1.);
}`;
  const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

  function shader() {
    const cv = document.getElementById('bg');
    const gl = cv.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
    if (!gl) { cv.style.background = 'radial-gradient(80% 60% at 50% 30%, #12160a, #050506)'; return; }
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, mk(gl.VERTEX_SHADER, VERT));
    gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(pr)); return; }
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = Object.fromEntries(['r', 't', 'm', 'bp', 'sp', 'sc'].map((k) => [k, gl.getUniformLocation(pr, k)]));
    const scale = Math.min(window.devicePixelRatio || 1, 2) * 0.5;
    let W = 0, H = 0;
    const resize = () => {
      W = Math.floor(innerWidth * scale); H = Math.floor(innerHeight * scale);
      cv.width = W; cv.height = H; gl.viewport(0, 0, W, H);
    };
    resize(); addEventListener('resize', resize);
    let mx = W / 2, my = H / 2, tx = mx, ty = my;
    addEventListener('pointermove', (e) => { tx = e.clientX * scale; ty = (innerHeight - e.clientY) * scale; });
    let bp = 0, sp = 0;
    FX.pulse = (kind) => { if (kind === 'sell') sp = 1; else bp = 1; };
    const t0 = performance.now();
    const frame = (now) => {
      mx += (tx - mx) * 0.06; my += (ty - my) * 0.06;
      bp *= 0.965; sp *= 0.965;
      gl.uniform2f(U.r, W, H);
      gl.uniform1f(U.t, reduce ? 12 : (now - t0) / 1000);
      gl.uniform2f(U.m, mx, my);
      gl.uniform1f(U.bp, bp); gl.uniform1f(U.sp, sp);
      gl.uniform1f(U.sc, -scrollY / innerHeight * 0.18);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!reduce) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /* ── cursor ────────────────────────────────────────────────── */
  function cursor() {
    if (!fine) return;
    const root = document.querySelector('.cursor');
    const dot = root.querySelector('.cursor-dot');
    const ring = root.querySelector('.cursor-ring');
    let x = -100, y = -100, rx = x, ry = y;
    addEventListener('pointermove', (e) => { x = e.clientX; y = e.clientY; dot.style.transform = `translate(${x}px,${y}px)`; });
    const loop = () => { rx += (x - rx) * 0.18; ry += (y - ry) * 0.18; ring.style.transform = `translate(${rx}px,${ry}px)`; requestAnimationFrame(loop); };
    loop();
    document.addEventListener('pointerover', (e) => root.classList.toggle('hover', !!e.target.closest('a,button,[data-magnetic]')));
  }

  /* ── magnetic ──────────────────────────────────────────────── */
  function magnetic() {
    if (!fine || reduce) return;
    document.querySelectorAll('[data-magnetic]').forEach((el) => {
      el.addEventListener('pointermove', (e) => {
        const b = el.getBoundingClientRect();
        const dx = e.clientX - (b.left + b.width / 2), dy = e.clientY - (b.top + b.height / 2);
        el.style.transform = `translate(${dx * 0.22}px, ${dy * 0.32}px)`;
      });
      el.addEventListener('pointerleave', () => { el.style.transform = ''; });
    });
  }

  /* ── scramble ──────────────────────────────────────────────── */
  const GLYPHS = '!<>-_\\/[]{}—=+*^?#$%&@01';
  FX.scramble = (el, to = el.dataset.text || el.textContent, dur = 520) => {
    el.dataset.text = to;
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / dur);
      const fixed = Math.floor(to.length * k);
      let s = to.slice(0, fixed);
      for (let i = fixed; i < to.length; i++) s += to[i] === ' ' ? ' ' : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      el.textContent = s;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  function scrambles() {
    if (reduce) return;
    document.querySelectorAll('[data-scramble]').forEach((el) => {
      el.dataset.text = el.textContent;
      (el.closest('a') || el).addEventListener('mouseenter', () => FX.scramble(el));
    });
  }

  /* ── reveal ────────────────────────────────────────────────── */
  FX.observe = (root = document) => {
    const io = FX._io || (FX._io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('in'); FX._io.unobserve(e.target); }
    }), { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }));
    root.querySelectorAll('.reveal:not(.in), .sec-head:not(.in)').forEach((el) => io.observe(el));
  };

  /* ── counters ──────────────────────────────────────────────── */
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
    const start = performance.now(), dur = from ? 900 : 1800;
    const step = (now) => {
      const k = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - k, 4);
      el.textContent = FX.fmt(from + (to - from) * e, dp, mode);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  /* ── spotlights ────────────────────────────────────────────── */
  function spotlights() {
    document.addEventListener('pointermove', (e) => {
      const el = e.target.closest('.stat, .wallet');
      if (!el) return;
      const b = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - b.left}px`);
      el.style.setProperty('--my', `${e.clientY - b.top}px`);
    });
  }

  FX.flash = (kind) => {
    const f = document.querySelector('.flash');
    f.classList.toggle('sell', kind === 'sell');
    f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
    FX.pulse && FX.pulse(kind);
  };

  FX.toast = (msg) => {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(FX._tt); FX._tt = setTimeout(() => t.classList.remove('show'), 1800);
  };

  FX.init = () => {
    shader(); cursor(); magnetic(); scrambles(); spotlights(); FX.observe();
    const nav = document.querySelector('.nav');
    const onScroll = () => nav.classList.toggle('scrolled', scrollY > 30);
    addEventListener('scroll', onScroll, { passive: true }); onScroll();
  };

  window.GHFX = FX;
})();
