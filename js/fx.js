// Canvas effects engine for Illegal mode: 60fps, retina-sharp, additive glow.
// Every power has its own choreography built from a few primitives
// (particles, rings, lightning, beams, orbs, slashes, cracks) plus custom
// drawings (eye, clock, dragon, moon, fists). Persistent states (ice, shields,
// black flames, the Spirit Bomb) are drawn every frame while they last.

const TAU = Math.PI * 2;
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    this.moveTo(x + rr, y);
    this.arcTo(x + w, y, x + w, y + h, rr);
    this.arcTo(x + w, y + h, x, y + h, rr);
    this.arcTo(x, y + h, x, y, rr);
    this.arcTo(x, y, x + w, y, rr);
    this.closePath();
  };
}
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const ease = {
  out: t => 1 - Math.pow(1 - t, 3),
  in: t => t * t * t,
  inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  back: t => 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2),
};
const clamp01 = t => Math.max(0, Math.min(1, t));

export class FxEngine {
  constructor(wrap, board, orientation, state) {
    this.wrap = wrap;
    this.board = board;
    this.orientation = orientation;
    this.state = state; // () => { frozen, shields, globalShield, own, burning, bombs }
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'fx-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    wrap.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.items = [];
    this.parts = [];
    this.sprites = new Map();
    this.running = false;
    this.last = 0;
    this.time = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    if ('ResizeObserver' in window) new ResizeObserver(() => this.resize()).observe(wrap);
  }

  resize() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = this.wrap.clientWidth;
    this.w = w;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(w * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = w + 'px';
    this.wake();
  }

  pos(sq) {
    const s = this.w / 8;
    const x = sq.charCodeAt(0) - 97;
    const y = Number(sq[1]);
    const white = this.orientation() === 'white';
    return { x: ((white ? x : 7 - x) + 0.5) * s, y: ((white ? 8 - y : y - 1) + 0.5) * s, s };
  }

  get s() {
    return this.w / 8;
  }

  // soft round glow sprite per colour
  sprite(color) {
    if (this.sprites.has(color)) return this.sprites.get(color);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, color);
    grd.addColorStop(0.35, color);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    this.sprites.set(color, c);
    return c;
  }

  wake() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(t => this.frame(t));
  }

  add(draw, dur, delay = 0) {
    this.items.push({ draw, dur, t: -delay });
    this.wake();
  }

  particle(p) {
    this.parts.push(Object.assign({ age: 0, life: 1, vx: 0, vy: 0, ax: 0, ay: 0, drag: 0, size: 4, size1: null, alpha: 1, shape: 'dot', add: true, rot: 0, vr: 0, delay: 0 }, p));
    this.wake();
  }

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.w);
    const persistent = this.drawPersistent(ctx, dt);
    for (const it of this.items) {
      it.t += dt;
      if (it.t < 0) continue;
      ctx.save();
      it.draw(ctx, it.t, clamp01(it.t / it.dur));
      ctx.restore();
    }
    this.items = this.items.filter(it => it.t < it.dur);
    this.drawParticles(ctx, dt);
    if (this.items.length || this.parts.length || persistent) requestAnimationFrame(t => this.frame(t));
    else {
      ctx.clearRect(0, 0, this.w, this.w);
      this.running = false;
    }
  }

  drawParticles(ctx, dt) {
    const keep = [];
    for (const p of this.parts) {
      if (p.delay > 0) {
        p.delay -= dt;
        keep.push(p);
        continue;
      }
      p.age += dt;
      if (p.age >= p.life) continue;
      p.vx += p.ax * dt;
      p.vy += p.ay * dt;
      if (p.drag) {
        p.vx *= 1 - p.drag * dt;
        p.vy *= 1 - p.drag * dt;
      }
      if (p.target) {
        // home in on a point (gathering effects)
        p.x += (p.target.x - p.x) * Math.min(1, dt * p.pull);
        p.y += (p.target.y - p.y) * Math.min(1, dt * p.pull);
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      const k = p.age / p.life;
      const size = p.size1 === null ? p.size : p.size + (p.size1 - p.size) * k;
      const a = p.alpha * (p.fadeIn ? Math.min(1, k * 5) : 1) * (1 - Math.pow(k, 2));
      ctx.globalAlpha = Math.max(0, a);
      ctx.globalCompositeOperation = p.add ? 'lighter' : 'source-over';
      switch (p.shape) {
        case 'dot': {
          const sp = this.sprite(p.color);
          ctx.drawImage(sp, p.x - size, p.y - size, size * 2, size * 2);
          break;
        }
        case 'spark': {
          const len = Math.hypot(p.vx, p.vy) * 0.04 + size;
          const ang = Math.atan2(p.vy, p.vx);
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1, size * 0.35);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - Math.cos(ang) * len, p.y - Math.sin(ang) * len);
          ctx.stroke();
          break;
        }
        case 'smoke':
        case 'dark': {
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, size);
          g.addColorStop(0, p.color);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, size, 0, TAU);
          ctx.fill();
          break;
        }
        case 'petal': {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.ellipse(0, 0, size, size * 0.55, 0, 0, TAU);
          ctx.fill();
          ctx.restore();
          break;
        }
        case 'shard': {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.moveTo(0, -size);
          ctx.lineTo(size * 0.45, size * 0.6);
          ctx.lineTo(-size * 0.45, size * 0.6);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          break;
        }
        case 'star': {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          for (let i = 0; i < 8; i++) {
            const r = i % 2 ? size * 0.25 : size;
            const ang = (i / 8) * TAU;
            ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
          }
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          break;
        }
      }
      keep.push(p);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    this.parts = keep;
  }

  // ---------------------------------------------------------------- primitives

  burst(x, y, colors, n = 24, speed = 1, opts = {}) {
    const s = this.s;
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const v = rand(0.4, 1) * s * 6 * speed;
      this.particle({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 4, life: rand(0.35, 0.8) * (opts.life || 1),
        size: rand(0.05, 0.12) * s * (opts.scale || 1), color: pick(colors), shape: opts.shape || (i % 3 ? 'dot' : 'spark'), delay: opts.delay || 0,
      });
    }
  }

  ring(x, y, { r0 = 0.2, r1 = 2, dur = 0.6, color = '#fff', width = 0.08, delay = 0, fill = false } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const e = ease.out(k);
      const r = (r0 + (r1 - r0) * e) * s;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, width * s * (1 - k * 0.6));
      ctx.shadowColor = color;
      ctx.shadowBlur = s * 0.3;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      if (fill) {
        ctx.fillStyle = color;
        ctx.globalAlpha = (1 - k) * 0.25;
        ctx.fill();
        ctx.globalAlpha = 1 - k;
      }
      ctx.stroke();
    }, dur, delay);
  }

  flash(color, { dur = 0.5, alpha = 0.8, delay = 0, add = true } = {}) {
    this.add((ctx, t, k) => {
      ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
      ctx.globalAlpha = alpha * (1 - ease.out(k));
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, this.w, this.w);
    }, dur, delay);
  }

  vignette(color, { dur = 1, alpha = 0.8, delay = 0, hold = 0.5 } = {}) {
    this.add((ctx, t, k) => {
      const a = k < hold ? Math.min(1, k / 0.15) : 1 - (k - hold) / (1 - hold);
      const g = ctx.createRadialGradient(this.w / 2, this.w / 2, this.w * 0.2, this.w / 2, this.w / 2, this.w * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, color);
      ctx.globalAlpha = alpha * a;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.w, this.w);
    }, dur, delay);
  }

  jag(x1, y1, x2, y2, rough = 0.18, segs = 10) {
    const pts = [[x1, y1]];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const nx = -dy / len;
    const ny = dx / len;
    for (let i = 1; i < segs; i++) {
      const k = i / segs;
      const off = rand(-1, 1) * len * rough * Math.sin(k * Math.PI);
      pts.push([x1 + dx * k + nx * off, y1 + dy * k + ny * off]);
    }
    pts.push([x2, y2]);
    return pts;
  }

  bolt(x1, y1, x2, y2, { core = '#fff', glow = '#6cf', width = 0.06, dur = 0.5, delay = 0, rough = 0.18, branches = 2 } = {}) {
    const s = this.s;
    let pts = this.jag(x1, y1, x2, y2, rough);
    let br = [];
    let tick = 0;
    this.add((ctx, t, k) => {
      if (t - tick > 0.045) {
        tick = t;
        pts = this.jag(x1, y1, x2, y2, rough);
        br = [];
        for (let i = 0; i < branches; i++) {
          const p = pick(pts.slice(2, -2).length ? pts.slice(2, -2) : pts);
          const a = Math.atan2(y2 - y1, x2 - x1) + rand(-1, 1);
          const l = rand(0.4, 1) * s;
          br.push(this.jag(p[0], p[1], p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l, 0.3, 4));
        }
      }
      const a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      const draw = (list, w) => {
        ctx.beginPath();
        list.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.lineWidth = w;
        ctx.stroke();
      };
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.globalAlpha = a;
      ctx.globalCompositeOperation = glow === 'dark' ? 'source-over' : 'lighter';
      ctx.shadowBlur = s * 0.45;
      ctx.shadowColor = glow === 'dark' ? '#ff1a1a' : glow;
      ctx.strokeStyle = glow === 'dark' ? '#000' : glow;
      draw(pts, width * s * 2.2);
      br.forEach(b => draw(b, width * s * 1.2));
      ctx.shadowBlur = 0;
      ctx.strokeStyle = core;
      draw(pts, width * s * 0.8);
      br.forEach(b => draw(b, width * s * 0.45));
    }, dur, delay);
  }

  beam(x1, y1, x2, y2, { colors = ['#7b5cff', '#c24dff', '#ffffff'], width = 0.7, dur = 0.9, delay = 0, grow = 0.22 } = {}) {
    const s = this.s;
    const len = Math.hypot(x2 - x1, y2 - y1) + s;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    this.add((ctx, t, k) => {
      const g = clamp01(k / grow);
      const fade = k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45;
      const w = width * s * (0.6 + 0.4 * Math.sin(t * 60) * 0.15 + 0.4) * (k < 0.55 ? 1 : fade);
      ctx.translate(x1, y1);
      ctx.rotate(ang);
      ctx.globalCompositeOperation = 'lighter';
      const L = len * ease.out(g);
      const layers = [[colors[0], w * 1.6, 0.35], [colors[1], w, 0.8], [colors[2], w * 0.38, 1]];
      for (const [c, lw, al] of layers) {
        ctx.globalAlpha = al * fade;
        ctx.fillStyle = c;
        ctx.shadowColor = c;
        ctx.shadowBlur = s * 0.6;
        ctx.beginPath();
        ctx.moveTo(0, -lw / 2);
        ctx.lineTo(L, -lw / 2);
        ctx.arc(L, 0, lw / 2, -Math.PI / 2, Math.PI / 2);
        ctx.lineTo(0, lw / 2);
        ctx.arc(0, 0, lw / 2, Math.PI / 2, -Math.PI / 2);
        ctx.fill();
      }
    }, dur, delay);
    // streaks along the beam
    for (let i = 0; i < 26; i++) {
      const k = Math.random();
      const px = x1 + (x2 - x1) * k;
      const py = y1 + (y2 - y1) * k;
      const v = rand(2, 5) * s;
      this.particle({ x: px, y: py, vx: Math.cos(ang) * v + rand(-1, 1) * s, vy: Math.sin(ang) * v + rand(-1, 1) * s, life: rand(0.3, 0.6), size: rand(0.06, 0.12) * s, color: pick(colors), shape: 'spark', delay: delay + grow * dur * k });
    }
  }

  orb(x, y, { r = 0.5, color = '#fff', core = '#fff', dur = 1, delay = 0, from = null, grow = 0.25, pulse = 0.1 } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const pk = from ? ease.inOut(clamp01(k / 0.7)) : 1;
      const cx = from ? from.x + (x - from.x) * pk : x;
      const cy = from ? from.y + (y - from.y) * pk : y;
      const rr = r * s * ease.back(clamp01(k / grow)) * (1 + Math.sin(t * 18) * pulse) * (k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1);
      if (rr <= 0) return;
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr * 2.2);
      g.addColorStop(0, core);
      g.addColorStop(0.25, color);
      g.addColorStop(0.5, color.length === 7 ? color + '66' : color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rr * 2.2, 0, TAU);
      ctx.fill();
    }, dur, delay);
  }

  slash(x1, y1, x2, y2, { color = '#ff2a2a', width = 0.06, dur = 0.35, delay = 0 } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const draw = clamp01(k / 0.3);
      const fade = k < 0.4 ? 1 : 1 - (k - 0.4) / 0.6;
      const mx = x1 + (x2 - x1) * draw;
      const my = y1 + (y2 - y1) * draw;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade;
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = s * 0.35;
      ctx.lineCap = 'round';
      ctx.lineWidth = width * s;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(mx, my);
      ctx.stroke();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = width * s * 0.35;
      ctx.stroke();
    }, dur, delay);
  }

  cracks(x, y, { n = 10, len = 4, color = '#ffffff', dur = 1.1, delay = 0 } = {}) {
    const s = this.s;
    const rays = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.2, 0.2);
      const L = rand(0.6, 1) * len * s;
      rays.push(this.jag(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, 0.12, 7));
    }
    this.add((ctx, t, k) => {
      const grow = ease.out(clamp01(k / 0.25));
      const fade = k < 0.5 ? 1 : 1 - (k - 0.5) / 0.5;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade;
      ctx.strokeStyle = color;
      ctx.shadowColor = '#bfe8ff';
      ctx.shadowBlur = s * 0.25;
      ctx.lineWidth = Math.max(1.2, s * 0.035);
      for (const r of rays) {
        const m = Math.max(2, Math.ceil(r.length * grow));
        ctx.beginPath();
        r.slice(0, m).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        ctx.stroke();
      }
    }, dur, delay);
  }

  shake(cls = 'fx-shake', dur = 600) {
    this.wrap.classList.remove('fx-shake', 'fx-quake');
    void this.wrap.offsetWidth;
    this.wrap.classList.add(cls);
    setTimeout(() => this.wrap.classList.remove(cls), dur);
  }

  invertWave(at) {
    const layer = this.wrap.querySelector('.fx-layer');
    if (!layer) return;
    const d = document.createElement('div');
    d.className = 'fx fx-screen fx-invert';
    d.style.left = '0px';
    d.style.top = '0px';
    d.style.setProperty('--bw', this.w + 'px');
    d.style.setProperty('--x', (at ? at.x : this.w / 2) + 'px');
    d.style.setProperty('--y', (at ? at.y : this.w / 2) + 'px');
    layer.appendChild(d);
    setTimeout(() => d.remove(), 1300);
  }

  // ---------------------------------------------------------------- custom drawings

  fist(ctx, x, y, size, ang, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    const s = size;
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(20,10,40,.9)';
    ctx.lineWidth = Math.max(1, s * 0.06);
    ctx.beginPath();
    ctx.roundRect(-s * 0.55, -s * 0.42, s * 0.9, s * 0.84, s * 0.22);
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(s * 0.38, -s * 0.31 + i * s * 0.21, s * 0.13, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(-s * 0.05, s * 0.36, s * 0.3, s * 0.13, 0.2, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  eye(x, y, { dur = 1.6, r = 0.7 } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const open = k < 0.2 ? ease.back(k / 0.2) : k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
      const R = r * s * open;
      if (R <= 0) return;
      ctx.translate(x, y);
      ctx.shadowColor = '#ff1a2e';
      ctx.shadowBlur = s * 0.6;
      ctx.fillStyle = '#c4001b';
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#140004';
      ctx.lineWidth = R * 0.1;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(40,0,6,.8)';
      ctx.lineWidth = R * 0.04;
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.58, 0, TAU);
      ctx.stroke();
      ctx.rotate(t * 7);
      ctx.fillStyle = '#120002';
      for (let i = 0; i < 3; i++) {
        ctx.save();
        ctx.rotate((i / 3) * TAU);
        ctx.beginPath();
        ctx.arc(0, -R * 0.58, R * 0.16, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(R * 0.12, -R * 0.62);
        ctx.quadraticCurveTo(R * 0.42, -R * 0.5, R * 0.3, -R * 0.2);
        ctx.quadraticCurveTo(R * 0.25, -R * 0.45, R * 0.02, -R * 0.45);
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.2, 0, TAU);
      ctx.fill();
    }, dur);
  }

  clock(x, y, { dur = 1.4, r = 2.2, speed = -14, color = 'rgba(255,224,160,0.95)' } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const a = k < 0.15 ? k / 0.15 : k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
      const R = r * s * (0.85 + 0.15 * ease.out(clamp01(k / 0.3)));
      ctx.translate(x, y);
      ctx.globalAlpha = a;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = s * 0.4;
      ctx.lineWidth = s * 0.06;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.stroke();
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * TAU;
        ctx.lineWidth = s * (i % 3 ? 0.03 : 0.06);
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * R * 0.86, Math.sin(ang) * R * 0.86);
        ctx.lineTo(Math.cos(ang) * R * 0.97, Math.sin(ang) * R * 0.97);
        ctx.stroke();
      }
      ctx.lineCap = 'round';
      const h1 = t * speed;
      ctx.lineWidth = s * 0.08;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(h1) * R * 0.75, Math.sin(h1) * R * 0.75);
      ctx.stroke();
      ctx.lineWidth = s * 0.06;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(h1 / 12) * R * 0.5, Math.sin(h1 / 12) * R * 0.5);
      ctx.stroke();
    }, dur);
  }

  dragon(x, y, { dur = 2 } = {}) {
    const s = this.s;
    const W = this.w;
    this.add((ctx, t, k) => {
      const head = ease.inOut(clamp01(k / 0.75));
      const fade = k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
      const pts = [];
      const n = 60;
      for (let i = 0; i <= n * head; i++) {
        const u = i / n;
        const py = y - u * W * 1.05;
        const px = x + Math.sin(u * 9 + t * 4) * s * 1.6 * (0.4 + u);
        pts.push([px, py]);
      }
      if (pts.length < 2) return;
      ctx.globalAlpha = fade;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = '#3ddc84';
      ctx.shadowBlur = s * 0.6;
      const stroke = (c, w) => {
        ctx.strokeStyle = c;
        ctx.lineWidth = w;
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        ctx.stroke();
      };
      stroke('#0d6b3a', s * 0.55);
      stroke('#2fd17a', s * 0.36);
      ctx.shadowBlur = 0;
      ctx.setLineDash([s * 0.12, s * 0.1]);
      stroke('#d7ffb8', s * 0.1);
      ctx.setLineDash([]);
      const [hx, hy] = pts[pts.length - 1];
      ctx.fillStyle = '#2fd17a';
      ctx.beginPath();
      ctx.ellipse(hx, hy, s * 0.42, s * 0.3, -0.4, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ff2a2a';
      ctx.shadowColor = '#ff2a2a';
      ctx.shadowBlur = s * 0.3;
      ctx.beginPath();
      ctx.arc(hx + s * 0.12, hy - s * 0.05, s * 0.07, 0, TAU);
      ctx.fill();
    }, dur);
  }

  // ---------------------------------------------------------------- persistent states

  drawPersistent(ctx, dt) {
    const st = this.state ? this.state() : null;
    if (!st) return false;
    const s = this.s;
    const t = this.time;
    let any = false;
    for (const sq of st.frozen || []) {
      any = true;
      const { x, y } = this.pos(sq);
      const g = ctx.createLinearGradient(x - s / 2, y - s / 2, x + s / 2, y + s / 2);
      g.addColorStop(0, 'rgba(200,245,255,0.45)');
      g.addColorStop(0.5, 'rgba(110,210,255,0.25)');
      g.addColorStop(1, 'rgba(200,245,255,0.5)');
      ctx.fillStyle = g;
      ctx.strokeStyle = 'rgba(220,250,255,0.9)';
      ctx.lineWidth = Math.max(1, s * 0.03);
      ctx.beginPath();
      ctx.roundRect(x - s * 0.44, y - s * 0.44, s * 0.88, s * 0.88, s * 0.1);
      ctx.fill();
      ctx.stroke();
      // frost lines + a moving glint
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = Math.max(0.8, s * 0.015);
      ctx.beginPath();
      ctx.moveTo(x - s * 0.3, y - s * 0.38);
      ctx.lineTo(x - s * 0.1, y - s * 0.1);
      ctx.lineTo(x - s * 0.22, y + s * 0.05);
      ctx.moveTo(x + s * 0.34, y + s * 0.3);
      ctx.lineTo(x + s * 0.12, y + s * 0.1);
      ctx.stroke();
      const gl = ((t * 0.6 + (sq.charCodeAt(0) + +sq[1]) * 0.13) % 1.6) - 0.3;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x - s * 0.44, y - s * 0.44, s * 0.88, s * 0.88, s * 0.1);
      ctx.clip();
      ctx.globalCompositeOperation = 'lighter';
      const gx = x - s / 2 + gl * s;
      const gg = ctx.createLinearGradient(gx - s * 0.2, 0, gx + s * 0.2, 0);
      gg.addColorStop(0, 'rgba(255,255,255,0)');
      gg.addColorStop(0.5, 'rgba(255,255,255,0.45)');
      gg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gg;
      ctx.fillRect(x - s / 2, y - s / 2, s, s);
      ctx.restore();
    }
    const hex = (x, y, r) => {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + Math.PI / 6;
        ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      ctx.closePath();
    };
    for (const sq of st.shields || []) {
      any = true;
      const { x, y } = this.pos(sq);
      const p = 0.5 + 0.5 * Math.sin(t * 4);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = '#ffc531';
      ctx.shadowBlur = s * 0.35;
      ctx.strokeStyle = `rgba(255,205,70,${0.65 + p * 0.35})`;
      ctx.lineWidth = s * 0.05;
      hex(x, y, s * 0.5);
      ctx.stroke();
      ctx.fillStyle = `rgba(255,205,70,${0.08 + p * 0.08})`;
      ctx.fill();
      ctx.restore();
    }
    if (st.globalShield) {
      any = true;
      for (const sq of st.own || []) {
        if (Math.random() < dt * 3) {
          const { x, y } = this.pos(sq);
          this.particle({ x: x + rand(-0.3, 0.3) * s, y: y + s * 0.3, vy: -s * rand(1, 2), life: rand(0.5, 0.9), size: rand(0.08, 0.16) * s, size1: 0.02 * s, color: pick(['#e8f4ff', '#a9d2ff', '#ffffff']) });
        }
      }
    }
    for (const sq of st.burning || []) {
      any = true;
      const { x, y } = this.pos(sq);
      if (Math.random() < dt * 40) {
        this.particle({ x: x + rand(-0.32, 0.32) * s, y: y + s * rand(0.1, 0.35), vy: -s * rand(1.2, 2.4), vx: rand(-0.3, 0.3) * s, life: rand(0.4, 0.8), size: rand(0.16, 0.28) * s, size1: 0.04 * s, color: 'rgba(8,0,12,0.95)', shape: 'dark', add: false });
        if (Math.random() < 0.4) this.particle({ x: x + rand(-0.3, 0.3) * s, y: y + s * 0.2, vy: -s * rand(1, 2), life: rand(0.3, 0.6), size: rand(0.06, 0.1) * s, color: '#8a1cff' });
      }
    }
    for (const b of st.bombs || []) {
      any = true;
      const { x, y } = this.pos(b.sq);
      const cy = y - s * 1.6;
      const R = s * (0.55 + (2 - b.turns) * 0.25) * (1 + Math.sin(t * 6) * 0.05);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(x, cy, 0, x, cy, R * 2);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.3, '#bfe6ff');
      g.addColorStop(0.55, 'rgba(90,170,255,0.55)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, cy, R * 2, 0, TAU);
      ctx.fill();
      ctx.restore();
      if (Math.random() < dt * 30) {
        const a = rand(0, TAU);
        const d = s * rand(2.5, 4);
        this.particle({ x: x + Math.cos(a) * d, y: cy + Math.sin(a) * d, target: { x, y: cy }, pull: 3, life: 0.9, size: rand(0.05, 0.1) * s, color: pick(['#ffffff', '#9fd6ff']) });
      }
    }
    if (st.aura) {
      any = true;
      const { x, y } = this.pos(st.aura);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const ph = (t * 0.6 + i / 3) % 1;
        ctx.globalAlpha = (1 - ph) * 0.6;
        ctx.strokeStyle = '#8fd8ff';
        ctx.lineWidth = s * 0.04;
        ctx.beginPath();
        ctx.arc(x, y, s * (0.6 + ph * 1.1), 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const sq of st.marks || []) {
      any = true;
      const { x, y } = this.pos(sq);
      const p = 0.5 + 0.5 * Math.sin(t * 6);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = '#ff5fb2';
      ctx.shadowBlur = s * 0.3;
      ctx.strokeStyle = `rgba(255,110,190,${0.6 + p * 0.4})`;
      ctx.lineWidth = s * 0.05;
      ctx.beginPath();
      ctx.arc(x + s * 0.3, y - s * 0.3, s * 0.13, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + s * 0.38, y - s * 0.4);
      ctx.lineTo(x + s * 0.46, y - s * 0.48);
      ctx.stroke();
      ctx.restore();
    }
    for (const sq of st.temps || []) {
      any = true;
      const { x, y } = this.pos(sq);
      ctx.save();
      ctx.setLineDash([s * 0.08, s * 0.06]);
      ctx.lineDashOffset = -t * s * 0.4;
      ctx.strokeStyle = 'rgba(210,210,230,0.8)';
      ctx.lineWidth = s * 0.035;
      ctx.beginPath();
      ctx.arc(x, y, s * 0.44, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    for (const b of st.banished || []) {
      any = true;
      const { x, y } = this.pos(b.sq);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * 2);
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = '#a07cff';
      ctx.lineWidth = s * 0.04;
      for (let i = 0; i < 3; i++) {
        ctx.rotate(TAU / 3);
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.3, 0, Math.PI * 0.8);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (st.preview) {
      any = true;
      this.drawPreview(ctx, st.preview, t);
    }
    return any;
  }

  drawPreview(ctx, pv, t) {
    const s = this.s;
    const pulse = 0.5 + 0.5 * Math.sin(t * 5);
    ctx.save();
    for (const sq of pv.area || []) {
      const { x, y } = this.pos(sq);
      ctx.fillStyle = pv.color + '38';
      ctx.fillRect(x - s / 2, y - s / 2, s, s);
      ctx.strokeStyle = pv.color;
      ctx.globalAlpha = 0.45 + pulse * 0.4;
      ctx.lineWidth = Math.max(1, s * 0.025);
      ctx.strokeRect(x - s / 2 + 1, y - s / 2 + 1, s - 2, s - 2);
      ctx.globalAlpha = 1;
    }
    const X = (sq, color) => {
      const { x, y } = this.pos(sq);
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = s * 0.2;
      ctx.lineWidth = s * 0.09;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - s * 0.28, y - s * 0.28);
      ctx.lineTo(x + s * 0.28, y + s * 0.28);
      ctx.moveTo(x + s * 0.28, y - s * 0.28);
      ctx.lineTo(x - s * 0.28, y + s * 0.28);
      ctx.stroke();
      ctx.shadowBlur = 0;
    };
    (pv.removed || []).forEach(sq => X(sq, '#ff2d3d'));
    for (const [a, b] of pv.moved || []) {
      const A = this.pos(a);
      const B = this.pos(b);
      const ang = Math.atan2(B.y - A.y, B.x - A.x);
      ctx.strokeStyle = '#ffffff';
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = '#000';
      ctx.shadowBlur = s * 0.15;
      ctx.lineWidth = s * 0.07;
      ctx.beginPath();
      ctx.moveTo(A.x, A.y);
      ctx.lineTo(B.x - Math.cos(ang) * s * 0.2, B.y - Math.sin(ang) * s * 0.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(B.x, B.y);
      ctx.lineTo(B.x - Math.cos(ang - 0.5) * s * 0.3, B.y - Math.sin(ang - 0.5) * s * 0.3);
      ctx.lineTo(B.x - Math.cos(ang + 0.5) * s * 0.3, B.y - Math.sin(ang + 0.5) * s * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    for (const sq of pv.freeze || []) {
      const { x, y } = this.pos(sq);
      ctx.strokeStyle = '#8fe3ff';
      ctx.lineWidth = s * 0.06;
      ctx.beginPath();
      ctx.roundRect(x - s * 0.42, y - s * 0.42, s * 0.84, s * 0.84, s * 0.1);
      ctx.stroke();
    }
    for (const sq of pv.shields || []) {
      const { x, y } = this.pos(sq);
      ctx.strokeStyle = '#ffc531';
      ctx.lineWidth = s * 0.06;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + Math.PI / 6;
        ctx.lineTo(x + Math.cos(a) * s * 0.48, y + Math.sin(a) * s * 0.48);
      }
      ctx.closePath();
      ctx.stroke();
    }
    for (const sq of [...(pv.converted || []), ...(pv.transformed || []), ...(pv.marks || [])]) {
      const { x, y } = this.pos(sq);
      ctx.strokeStyle = pv.color;
      ctx.lineWidth = s * 0.07;
      ctx.setLineDash([s * 0.1, s * 0.07]);
      ctx.lineDashOffset = -t * s * 0.5;
      ctx.beginPath();
      ctx.arc(x, y, s * 0.44, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- powers

  power(key, d) {
    const s = this.s;
    const P = sq => this.pos(sq);
    const W = this.w;
    const mid = { x: W / 2, y: W / 2 };
    const kingP = d.king ? P(d.king) : mid;
    switch (key) {
      case 'ora': {
        const from = P(d.from);
        const hits = (d.hits && d.hits.length ? d.hits : [d.from]).map(P);
        let i = 0;
        for (let wave = 0; wave < 16; wave++) {
          for (const h of hits) {
            const delay = wave * 0.045 + rand(0, 0.03);
            const sx = from.x + rand(-0.4, 0.4) * s;
            const sy = from.y + rand(-0.4, 0.4) * s;
            const tx = h.x + rand(-0.25, 0.25) * s;
            const ty = h.y + rand(-0.25, 0.25) * s;
            const ang = Math.atan2(ty - sy, tx - sx);
            const color = i++ % 2 ? '#8f6cff' : '#b49bff';
            this.add((ctx, t, k) => {
              const e = ease.out(k);
              const x = sx + (tx - sx) * e;
              const y = sy + (ty - sy) * e;
              ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
              ctx.strokeStyle = 'rgba(200,180,255,0.5)';
              ctx.lineWidth = s * 0.12;
              ctx.beginPath();
              ctx.moveTo(sx + (tx - sx) * Math.max(0, e - 0.35), sy + (ty - sy) * Math.max(0, e - 0.35));
              ctx.lineTo(x, y);
              ctx.stroke();
              this.fist(ctx, x, y, s * 0.42, ang, color);
            }, 0.18, delay);
            if (wave % 3 === 0) this.burst(tx, ty, ['#ffe14d', '#ffffff'], 5, 0.7, { delay: delay + 0.15, shape: 'star', scale: 1.4 });
          }
        }
        setTimeout(() => {
          hits.forEach(h => {
            this.ring(h.x, h.y, { r1: 1.6, color: '#ffe14d' });
            this.burst(h.x, h.y, ['#ffe14d', '#ffffff', '#b49bff'], 18, 1.2);
          });
          this.shake();
        }, 760);
        break;
      }
      case 'haki': {
        const p = P(d.to);
        for (let i = 0; i < 5; i++) {
          const a = rand(0, TAU);
          this.bolt(p.x, p.y, p.x + Math.cos(a) * s * 0.9, p.y + Math.sin(a) * s * 0.9, { glow: 'dark', width: 0.05, dur: 0.45, delay: i * 0.05, branches: 1 });
        }
        this.add((ctx, t, k) => {
          // metallic sheen sweeping across the hardened piece
          ctx.save();
          ctx.beginPath();
          ctx.rect(p.x - s / 2, p.y - s / 2, s, s);
          ctx.clip();
          ctx.globalCompositeOperation = 'lighter';
          const gx = p.x - s + k * s * 2;
          const g = ctx.createLinearGradient(gx - s * 0.3, p.y - s, gx + s * 0.3, p.y + s);
          g.addColorStop(0, 'rgba(255,255,255,0)');
          g.addColorStop(0.5, 'rgba(255,240,200,0.7)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
          ctx.restore();
        }, 0.7, 0.3);
        this.ring(p.x, p.y, { r1: 1.4, color: '#ffc531', delay: 0.3 });
        break;
      }
      case 'teleport': {
        const a = P(d.from);
        const b = P(d.to);
        for (const [pt, delay] of [[a, 0], [b, 0.16]]) {
          for (let i = 0; i < 7; i++) {
            const ox = rand(-0.35, 0.35) * s;
            this.add((ctx, t, k) => {
              ctx.globalCompositeOperation = 'lighter';
              ctx.globalAlpha = 1 - k;
              ctx.strokeStyle = i % 2 ? '#9ff3ff' : '#ffffff';
              ctx.shadowColor = '#9ff3ff';
              ctx.shadowBlur = s * 0.3;
              ctx.lineWidth = s * 0.05;
              ctx.beginPath();
              ctx.moveTo(pt.x + ox, pt.y + s * 0.5 - k * s * 0.3);
              ctx.lineTo(pt.x + ox, pt.y - s * 0.5 - k * s * 1.2);
              ctx.stroke();
            }, 0.35, delay + i * 0.02);
          }
          this.ring(pt.x, pt.y, { r1: 1.3, color: '#9ff3ff', delay });
        }
        this.burst(b.x, b.y, ['#ffffff', '#9ff3ff'], 14, 0.8, { delay: 0.16 });
        break;
      }
      case 'speech': {
        const p = P(d.to);
        const k0 = kingP;
        for (let i = 0; i < 5; i++) this.ring(k0.x, k0.y, { r0: 0.3, r1: 4 + i, color: '#b18cff', width: 0.05, delay: i * 0.08, dur: 0.7 });
        this.add((ctx, t, k) => {
          // the curse seal over the target
          ctx.translate(p.x, p.y);
          ctx.rotate(t * 2);
          ctx.globalAlpha = k < 0.8 ? 1 : 1 - (k - 0.8) / 0.2;
          ctx.strokeStyle = '#d6b3ff';
          ctx.shadowColor = '#9a5cff';
          ctx.shadowBlur = s * 0.4;
          ctx.lineWidth = s * 0.05;
          ctx.beginPath();
          ctx.arc(0, 0, s * 0.42, 0, TAU);
          ctx.stroke();
          for (let i = 0; i < 3; i++) {
            ctx.rotate(TAU / 3);
            ctx.beginPath();
            ctx.arc(s * 0.2, 0, s * 0.12, 0, Math.PI * 1.4);
            ctx.stroke();
          }
        }, 1, 0.3);
        break;
      }
      case 'rewind': {
        this.clock(mid.x, mid.y, { r: 2.6, speed: -16 });
        for (let i = 0; i < 70; i++) {
          const a = rand(0, TAU);
          const R = rand(1.5, 5) * s;
          this.particle({ x: mid.x + Math.cos(a) * R, y: mid.y + Math.sin(a) * R, target: mid, pull: 2.2, life: 1.2, size: rand(0.04, 0.09) * s, color: pick(['#ffd9a0', '#fff1d0']), delay: rand(0, 0.4) });
        }
        break;
      }
      case 'rocket': {
        const a = P(d.from);
        const b = P(d.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        this.add((ctx, t, k) => {
          // the stretching rubber arm and its snap back
          const ext = k < 0.45 ? ease.out(k / 0.45) : 1 - ease.in((k - 0.45) / 0.55) * 0.92;
          const L = len * ext;
          ctx.translate(a.x, a.y);
          ctx.rotate(ang);
          ctx.lineCap = 'round';
          ctx.strokeStyle = '#8a4b2a';
          ctx.lineWidth = s * 0.3;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          for (let i = 1; i <= 12; i++) ctx.lineTo((L * i) / 12, Math.sin(i * 1.3 + t * 30) * s * 0.03 * (1 - ext));
          ctx.stroke();
          ctx.strokeStyle = '#f1b98f';
          ctx.lineWidth = s * 0.2;
          ctx.stroke();
          this.fist(ctx, L, 0, s * 0.5, 0, '#f1b98f');
        }, 0.75);
        setTimeout(() => {
          this.ring(b.x, b.y, { r1: 2.2, color: '#ff5a36', width: 0.1 });
          this.burst(b.x, b.y, ['#ff5a36', '#ffd23d', '#ffffff'], 30, 1.4);
          this.shake();
        }, 320);
        break;
      }
      case 'boogie': {
        const a = P(d.from);
        const b = P(d.to);
        for (const p of [a, b]) {
          this.flashAt(p, '#ffffff');
          this.ring(p.x, p.y, { r1: 2, color: '#ffffff', width: 0.07 });
          this.ring(p.x, p.y, { r1: 1.2, color: '#9fd3ff', delay: 0.08 });
          this.burst(p.x, p.y, ['#ffffff', '#cfe8ff'], 10, 0.6, { shape: 'star' });
        }
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = '#ffffff';
          ctx.shadowColor = '#9fd3ff';
          ctx.shadowBlur = s * 0.4;
          ctx.lineWidth = s * 0.08 * (1 - k);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }, 0.35);
        this.shake();
        break;
      }
      case 'hand': {
        const a = P(d.pulledFrom);
        const b = P(d.to);
        this.add((ctx, t, k) => {
          // a tear in space that zips shut
          const open = k < 0.5 ? ease.out(k / 0.5) : 1 - ease.in((k - 0.5) / 0.5);
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          ctx.translate(a.x, a.y);
          ctx.rotate(ang);
          ctx.fillStyle = '#05000c';
          ctx.shadowColor = '#7a3cff';
          ctx.shadowBlur = s * 0.5;
          ctx.beginPath();
          ctx.ellipse(len / 2, 0, len / 2 + s * 0.3, s * 0.32 * open, 0, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = '#b48cff';
          ctx.lineWidth = s * 0.04;
          ctx.stroke();
        }, 0.7);
        for (let i = 0; i < 30; i++) this.particle({ x: a.x + rand(-1, 1) * s, y: a.y + rand(-1, 1) * s, target: b, pull: 5, life: 0.6, size: rand(0.04, 0.08) * s, color: pick(['#b48cff', '#ffffff']) });
        break;
      }
      case 'flare': {
        this.flash('#ffffff', { dur: 1.1, alpha: 1, add: false });
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 1 - k;
          ctx.translate(kingP.x, kingP.y);
          ctx.rotate(t * 0.8);
          for (let i = 0; i < 16; i++) {
            ctx.rotate(TAU / 16);
            const g = ctx.createLinearGradient(0, 0, W, 0);
            g.addColorStop(0, 'rgba(255,250,210,0.9)');
            g.addColorStop(1, 'rgba(255,250,210,0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(W, -s * 0.12);
            ctx.lineTo(W, s * 0.12);
            ctx.fill();
          }
        }, 1.2);
        break;
      }
      case 'blackflash': {
        const p = P(d.to);
        this.flash('#000000', { dur: 0.35, alpha: 0.7, add: false });
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU + rand(-0.3, 0.3);
          this.bolt(p.x, p.y, p.x + Math.cos(a) * s * rand(1.2, 2.2), p.y + Math.sin(a) * s * rand(1.2, 2.2), { glow: 'dark', width: 0.07, dur: 0.55, delay: rand(0, 0.08), branches: 2, rough: 0.25 });
        }
        this.ring(p.x, p.y, { r1: 2.6, color: '#ff1a1a', width: 0.1, delay: 0.05 });
        this.burst(p.x, p.y, ['#ff1a1a', '#ff7a00', '#ffffff'], 34, 1.6, { shape: 'spark' });
        this.shake('fx-quake');
        break;
      }
      case 'amaterasu': {
        const p = P(d.to);
        this.eye(kingP.x, kingP.y, { dur: 0.9, r: 0.5 });
        for (let i = 0; i < 60; i++) this.particle({ x: p.x + rand(-0.4, 0.4) * s, y: p.y + rand(0, 0.4) * s, vy: -s * rand(1.5, 3.5), vx: rand(-0.5, 0.5) * s, life: rand(0.5, 1), size: rand(0.18, 0.34) * s, size1: 0.05 * s, color: 'rgba(5,0,10,0.95)', shape: 'dark', add: false, delay: 0.4 + rand(0, 0.3) });
        this.burst(p.x, p.y, ['#8a1cff', '#2a003a'], 14, 0.8, { delay: 0.4 });
        break;
      }
      case 'transfig': {
        const p = P(d.to);
        for (let i = 0; i < 48; i++) {
          const a = (i / 48) * TAU * 3;
          const R = s * (2.2 - (i / 48) * 1.6);
          this.particle({ x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R, target: p, pull: 3.5, life: 0.8, size: rand(0.05, 0.1) * s, color: pick(['#38d6c9', '#a7fff6', '#2b6cff']), delay: i * 0.01 });
        }
        this.add((ctx, t, k) => {
          ctx.translate(p.x, p.y);
          ctx.rotate(-t * 9);
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 1 - k;
          for (let i = 0; i < 6; i++) {
            ctx.rotate(TAU / 6);
            ctx.strokeStyle = '#38d6c9';
            ctx.shadowColor = '#38d6c9';
            ctx.shadowBlur = s * 0.3;
            ctx.lineWidth = s * 0.04;
            ctx.beginPath();
            ctx.arc(s * 0.3 * (1 - k), 0, s * 0.35, 0, Math.PI);
            ctx.stroke();
          }
        }, 0.9, 0.25);
        this.ring(p.x, p.y, { r1: 1.6, color: '#38d6c9', delay: 0.8 });
        break;
      }
      case 'clone': {
        const p = P(d.to);
        for (let i = 0; i < 24; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x, y: p.y, vx: Math.cos(a) * s * rand(1, 3), vy: Math.sin(a) * s * rand(1, 3) - s, drag: 3, life: rand(0.6, 1), size: rand(0.25, 0.45) * s, size1: 0.6 * s, color: 'rgba(235,235,235,0.85)', shape: 'smoke', add: false });
        }
        this.ring(p.x, p.y, { r1: 1.3, color: '#ffffff', width: 0.05 });
        break;
      }
      case 'timestop':
      case 'heaven': {
        this.invertWave(kingP);
        const fast = key === 'heaven';
        this.clock(kingP.x, kingP.y, { r: fast ? 3 : 2.4, speed: fast ? 40 : 3, dur: 1.5 });
        for (let i = 0; i < 4; i++) this.ring(kingP.x, kingP.y, { r0: 0.3, r1: 10, color: '#ffd23d', width: 0.04, delay: i * 0.18, dur: 1 });
        if (fast)
          for (let i = 0; i < 40; i++) {
            const y = rand(0, W);
            this.add((ctx, t, k) => {
              ctx.globalCompositeOperation = 'lighter';
              ctx.globalAlpha = (1 - k) * 0.8;
              ctx.strokeStyle = '#fff3c4';
              ctx.lineWidth = rand(1, s * 0.04);
              ctx.beginPath();
              ctx.moveTo(-W + k * W * 2.5, y);
              ctx.lineTo(-W * 0.6 + k * W * 2.5, y);
              ctx.stroke();
            }, 0.5, rand(0, 0.8));
          }
        break;
      }
      case 'gear5': {
        const p = P(d.to);
        this.flash('#ffffff', { dur: 0.6, alpha: 0.5 });
        for (let i = 0; i < 26; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x, y: p.y, vx: Math.cos(a) * s * rand(1.5, 4), vy: Math.sin(a) * s * rand(1.5, 4) - s * 1.5, drag: 2.5, life: rand(0.7, 1.2), size: rand(0.25, 0.5) * s, size1: 0.1 * s, color: 'rgba(255,255,255,0.95)', shape: 'smoke', add: false });
        }
        for (let i = 0; i < 40; i++) this.particle({ x: p.x + rand(-0.4, 0.4) * s, y: p.y + s * 0.3, vy: -s * rand(2, 4), life: rand(0.5, 0.9), size: rand(0.12, 0.22) * s, size1: 0.02 * s, color: pick(['#ffffff', '#fff6d6', '#e6f3ff']), delay: rand(0, 0.4) });
        for (let i = 0; i < 3; i++) this.ring(p.x, p.y, { r1: 2 + i, color: '#ffffff', width: 0.09, delay: i * 0.22 });
        this.shake();
        break;
      }
      case 'domain': {
        const p = P(d.to);
        const stars = Array.from({ length: 140 }, () => ({ a: rand(0, TAU), r: rand(0, 1), v: rand(0.3, 1.2) }));
        this.add((ctx, t, k) => {
          const grow = ease.out(clamp01(k / 0.35));
          const fade = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
          const R = W * 1.5 * grow;
          ctx.globalAlpha = fade;
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R);
          g.addColorStop(0, 'rgba(0,0,0,0.98)');
          g.addColorStop(0.85, 'rgba(10,0,30,0.95)');
          g.addColorStop(0.97, 'rgba(160,140,255,0.9)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, R, 0, TAU);
          ctx.fill();
          // warp-speed starfield streaming out of the void
          ctx.globalCompositeOperation = 'lighter';
          for (const st of stars) {
            const d1 = ((st.r + t * st.v) % 1) * R;
            const d0 = Math.max(0, d1 - s * 0.6 * st.v);
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 1 + st.v;
            ctx.beginPath();
            ctx.moveTo(p.x + Math.cos(st.a) * d0, p.y + Math.sin(st.a) * d0);
            ctx.lineTo(p.x + Math.cos(st.a) * d1, p.y + Math.sin(st.a) * d1);
            ctx.stroke();
          }
        }, 1.9);
        this.ring(p.x, p.y, { r0: 0, r1: 14, color: '#ffffff', width: 0.06, dur: 0.8 });
        break;
      }
      case 'saiyan': {
        const p = P(d.to);
        this.flash('#ffd23d', { dur: 0.5, alpha: 0.35 });
        for (let i = 0; i < 90; i++) {
          this.particle({ x: p.x + rand(-0.45, 0.45) * s, y: p.y + rand(0, 0.45) * s, vy: -s * rand(2, 5), vx: rand(-0.4, 0.4) * s, life: rand(0.4, 0.8), size: rand(0.1, 0.22) * s, size1: 0.02 * s, color: pick(['#ffe14d', '#ffb01f', '#fff7c2']), delay: rand(0, 0.9) });
        }
        for (let i = 0; i < 6; i++) {
          const a = rand(0, TAU);
          this.bolt(p.x, p.y, p.x + Math.cos(a) * s * 1.1, p.y + Math.sin(a) * s * 1.1, { glow: '#6cf', width: 0.04, dur: 0.3, delay: 0.2 + i * 0.12, branches: 1 });
        }
        this.ring(p.x, p.y, { r1: 3, color: '#ffd23d', width: 0.1, delay: 0.3 });
        this.shake('fx-quake');
        break;
      }
      case 'susanoo': {
        const p = kingP;
        this.add((ctx, t, k) => {
          // spectral ribcage around the king
          const a = k < 0.2 ? k / 0.2 : k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
          ctx.globalAlpha = a * 0.9;
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = '#a66bff';
          ctx.shadowColor = '#7b2cff';
          ctx.shadowBlur = s * 0.5;
          ctx.lineCap = 'round';
          for (let i = 0; i < 5; i++) {
            const r = s * (0.8 + i * 0.28);
            ctx.lineWidth = s * 0.09;
            ctx.beginPath();
            ctx.arc(p.x, p.y - s * 0.2, r, Math.PI * 1.1, Math.PI * 1.9);
            ctx.stroke();
          }
          ctx.lineWidth = s * 0.12;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - s * 2);
          ctx.lineTo(p.x, p.y + s * 0.6);
          ctx.stroke();
        }, 1.7);
        for (let i = 0; i < 80; i++) this.particle({ x: p.x + rand(-1.6, 1.6) * s, y: p.y + rand(0, 1) * s, vy: -s * rand(1.5, 3.5), life: rand(0.6, 1.1), size: rand(0.12, 0.25) * s, size1: 0.02 * s, color: pick(['#a66bff', '#7b2cff', '#d9b8ff']), delay: rand(0, 1) });
        (d.shields || []).forEach((sq, i) => this.ring(P(sq).x, P(sq).y, { r1: 1.4, color: '#c79bff', delay: 0.3 + i * 0.05 }));
        break;
      }
      case 'bankai': {
        for (let i = 0; i < 220; i++) {
          const y0 = rand(-0.2, 1.2) * W;
          this.particle({ x: -s * rand(0, 3), y: y0, vx: s * rand(6, 11), vy: rand(-1.5, 1.5) * s, life: rand(1, 1.6), size: rand(0.06, 0.12) * s, color: pick(['#ffb3d1', '#ff7eb6', '#ffd6e7', '#ffffff']), shape: 'petal', add: false, vr: rand(-8, 8), delay: rand(0, 0.7) });
        }
        (d.hits || []).forEach((sq, i) => {
          const p = P(sq);
          this.ring(p.x, p.y, { r1: 1.2, color: '#ff7eb6', delay: 0.4 + i * 0.04 });
        });
        break;
      }
      case 'quake': {
        this.add((ctx, t, k) => {
          ctx.globalAlpha = (1 - k) * 0.5;
          ctx.fillStyle = '#d7f0ff';
          ctx.fillRect(0, 0, W, W);
        }, 0.25);
        this.cracks(mid.x, mid.y, { n: 14, len: 6 });
        this.cracks(mid.x + rand(-1, 1) * s, mid.y + rand(-1, 1) * s, { n: 8, len: 3, delay: 0.1 });
        for (let i = 0; i < 40; i++) this.particle({ x: mid.x, y: mid.y, vx: rand(-6, 6) * s, vy: rand(-6, 6) * s, drag: 2, life: rand(0.5, 1), size: rand(0.06, 0.14) * s, color: 'rgba(230,248,255,0.9)', shape: 'shard', add: false, vr: rand(-10, 10) });
        (d.hits || []).forEach(sq => {
          const p = P(sq);
          this.burst(p.x, p.y, ['#d7f0ff', '#ffffff'], 8, 0.6);
        });
        this.shake('fx-quake', 700);
        break;
      }
      case 'deathnote': {
        const p = P(d.to);
        this.add((ctx, t, k) => {
          // ink scribbles writing over the square
          ctx.globalAlpha = k < 0.8 ? 1 : 1 - (k - 0.8) / 0.2;
          ctx.strokeStyle = '#0a0a0a';
          ctx.lineWidth = s * 0.05;
          ctx.lineCap = 'round';
          ctx.beginPath();
          const n = Math.floor(30 * clamp01(k / 0.6));
          for (let i = 0; i <= n; i++) {
            const u = i / 30;
            const x = p.x - s * 0.45 + u * s * 0.9;
            const y = p.y + Math.sin(u * 28) * s * 0.18 + (i % 7 === 0 ? s * 0.05 : 0);
            i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          }
          ctx.stroke();
        }, 1.1);
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.max(0, Math.sin(k * Math.PI * 3)) * 0.7;
          ctx.fillStyle = '#ff0033';
          ctx.beginPath();
          ctx.arc(p.x, p.y, s * 0.5, 0, TAU);
          ctx.fill();
        }, 0.6, 0.7);
        for (let i = 0; i < 30; i++) this.particle({ x: p.x + rand(-0.3, 0.3) * s, y: p.y, vy: -s * rand(0.5, 1.5), vx: rand(-0.6, 0.6) * s, life: rand(0.8, 1.3), size: rand(0.04, 0.09) * s, color: 'rgba(40,40,40,0.9)', shape: 'dark', add: false, delay: 0.9 });
        break;
      }
      case 'sharingan': {
        const p = P(d.to);
        this.vignette('rgba(120,0,10,0.9)', { dur: 1.6 });
        this.eye(p.x, p.y, { dur: 1.5, r: 0.8 });
        this.ring(p.x, p.y, { r1: 2.6, color: '#e0001b', width: 0.08, delay: 0.9 });
        break;
      }
      case 'conqueror': {
        this.vignette('rgba(0,0,0,0.95)', { dur: 1.2, hold: 0.4 });
        for (let i = 0; i < 4; i++) this.ring(kingP.x, kingP.y, { r0: 0.3, r1: 12, color: '#ff2a2a', width: 0.06, delay: i * 0.12, dur: 0.8 });
        (d.freeze || []).slice(0, 16).forEach((sq, i) => {
          const p = P(sq);
          this.bolt(kingP.x, kingP.y, p.x, p.y, { glow: 'dark', width: 0.05, dur: 0.5, delay: 0.1 + i * 0.03, branches: 1, rough: 0.15 });
        });
        this.shake('fx-quake', 700);
        break;
      }
      case 'purple': {
        const a = P(d.from);
        const b = P(d.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
        const red = { x: a.x + Math.cos(ang) * s * 1.2, y: a.y + Math.sin(ang) * s * 1.2 };
        const blue = { x: a.x - Math.cos(ang) * s * 1.2, y: a.y - Math.sin(ang) * s * 1.2 };
        this.orb(a.x, a.y, { r: 0.35, color: '#ff2a4a', core: '#ffd0d8', from: red, dur: 0.6, grow: 0.3 });
        this.orb(a.x, a.y, { r: 0.35, color: '#2a6bff', core: '#d0e0ff', from: blue, dur: 0.6, grow: 0.3 });
        this.orb(a.x, a.y, { r: 0.6, color: '#b04dff', core: '#ffffff', dur: 0.7, delay: 0.5, grow: 0.3 });
        this.beam(a.x, a.y, b.x, b.y, { colors: ['#6b2cff', '#c24dff', '#ffffff'], width: 1.1, dur: 1, delay: 0.75 });
        setTimeout(() => {
          (d.removed || []).forEach(sq => {
            const p = P(sq);
            this.burst(p.x, p.y, ['#c24dff', '#ff3d6e', '#4d7bff', '#ffffff'], 18, 1.3);
          });
          this.shake('fx-quake', 700);
        }, 850);
        break;
      }
      case 'iceage': {
        const p = P(d.to);
        this.flash('rgba(160,230,255,1)', { dur: 0.6, alpha: 0.35 });
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          this.add((ctx, t, k) => {
            const L = W * ease.out(clamp01(k / 0.5));
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = k < 0.7 ? 0.9 : 0.9 * (1 - (k - 0.7) / 0.3);
            ctx.strokeStyle = '#bff0ff';
            ctx.shadowColor = '#6fd6ff';
            ctx.shadowBlur = s * 0.4;
            ctx.lineWidth = s * 0.16;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x + dx * L, p.y + dy * L);
            ctx.stroke();
          }, 1.2);
        }
        for (let i = 0; i < 70; i++) this.particle({ x: rand(0, W), y: -s * rand(0, 1), vy: s * rand(1, 2.5), vx: rand(-0.3, 0.3) * s, life: rand(1, 1.8), size: rand(0.03, 0.07) * s, color: '#ffffff', delay: rand(0, 0.6) });
        for (let i = 0; i < 30; i++) this.particle({ x: p.x, y: p.y, vx: rand(-4, 4) * s, vy: rand(-4, 4) * s, drag: 3, life: 0.8, size: rand(0.08, 0.14) * s, color: 'rgba(200,245,255,0.9)', shape: 'shard', add: false, vr: rand(-6, 6) });
        break;
      }
      case 'ger': {
        this.invertWave(kingP);
        this.add((ctx, t, k) => {
          ctx.translate(kingP.x, kingP.y);
          ctx.rotate(-t * 5);
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = k < 0.8 ? 1 : 1 - (k - 0.8) / 0.2;
          ctx.strokeStyle = '#ffd23d';
          ctx.shadowColor = '#ffd23d';
          ctx.shadowBlur = s * 0.5;
          ctx.lineWidth = s * 0.08;
          for (let i = 0; i < 3; i++) {
            ctx.rotate(TAU / 3);
            ctx.beginPath();
            ctx.arc(0, 0, s * 1.6, 0, Math.PI * 0.5);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(s * 1.6 * Math.cos(Math.PI * 0.5), s * 1.6);
            ctx.lineTo(-s * 0.25, s * 1.35);
            ctx.lineTo(s * 0.15, s * 1.85);
            ctx.closePath();
            ctx.fillStyle = '#ffd23d';
            ctx.fill();
          }
        }, 1.4);
        (d.undone || []).forEach(sq => this.ring(P(sq).x, P(sq).y, { r1: 1.6, color: '#ffd23d', delay: 0.4 }));
        break;
      }
      case 'spiritbomb': {
        const p = P(d.to);
        const top = { x: p.x, y: p.y - s * 1.6 };
        for (let i = 0; i < 160; i++) {
          this.particle({ x: rand(0, W), y: rand(0, W), target: top, pull: 1.6, life: 1.5, size: rand(0.04, 0.09) * s, color: pick(['#ffffff', '#9fd6ff', '#cfeaff']), delay: rand(0, 0.6), fadeIn: true });
        }
        this.orb(top.x, top.y, { r: 0.8, color: '#7fc4ff', core: '#ffffff', dur: 1.8, delay: 0.3, grow: 0.6 });
        break;
      }
      case 'spiritbomb-hit': {
        const p = P(d.to);
        this.orb(p.x, p.y, { r: 1.2, color: '#7fc4ff', core: '#ffffff', from: { x: p.x, y: p.y - s * 1.8 }, dur: 0.6, grow: 0.1 });
        setTimeout(() => {
          this.flash('#dff2ff', { dur: 0.8, alpha: 0.9 });
          this.ring(p.x, p.y, { r1: 5, color: '#9fd6ff', width: 0.15 });
          this.ring(p.x, p.y, { r1: 3, color: '#ffffff', width: 0.1, delay: 0.1 });
          this.burst(p.x, p.y, ['#ffffff', '#9fd6ff', '#5aaaff'], 60, 2);
          this.shake('fx-quake', 800);
        }, 420);
        break;
      }
      case 'burn-out': {
        const p = P(d.to);
        for (let i = 0; i < 40; i++) this.particle({ x: p.x + rand(-0.4, 0.4) * s, y: p.y + rand(-0.1, 0.4) * s, vy: -s * rand(1.5, 3), life: rand(0.5, 1), size: rand(0.2, 0.36) * s, size1: 0.05 * s, color: 'rgba(5,0,10,0.95)', shape: 'dark', add: false });
        this.burst(p.x, p.y, ['#8a1cff', '#ff2a6a'], 16, 0.8);
        break;
      }
      case 'observe': {
        for (let i = 0; i < 4; i++) this.ring(kingP.x, kingP.y, { r0: 0.4, r1: 9, color: '#9fd6ff', width: 0.03, delay: i * 0.2, dur: 1.1 });
        this.vignette('rgba(10,30,60,0.9)', { dur: 1.2, alpha: 0.6 });
        break;
      }
      case 'flashstep': {
        const a = P(d.from);
        const b = P(d.to);
        for (let i = 0; i < 5; i++) {
          const k = i / 5;
          const x = a.x + (b.x - a.x) * k;
          const y = a.y + (b.y - a.y) * k;
          this.add((ctx, t, kk) => {
            ctx.globalAlpha = (1 - kk) * 0.6 * (1 - k * 0.5);
            ctx.fillStyle = '#e8f0ff';
            ctx.beginPath();
            ctx.ellipse(x, y, s * 0.25, s * 0.38, 0, 0, TAU);
            ctx.fill();
          }, 0.45, i * 0.03);
        }
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = s * 0.06;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }, 0.3);
        this.burst(b.x, b.y, ['#ffffff', '#cfe0ff'], 10, 0.6, { shape: 'spark' });
        break;
      }
      case 'geass': {
        const p = P(d.to);
        this.vignette('rgba(120,0,20,0.9)', { dur: 1.3, alpha: 0.5 });
        this.add((ctx, t, k) => {
          // the winged Geass sigil
          const sc = s * 0.55 * ease.back(clamp01(k / 0.25));
          ctx.translate(p.x, p.y);
          ctx.globalAlpha = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = '#ff2a4a';
          ctx.shadowColor = '#ff2a4a';
          ctx.shadowBlur = s * 0.5;
          ctx.beginPath();
          ctx.moveTo(0, sc * 0.55);
          ctx.quadraticCurveTo(-sc * 0.2, 0, -sc * 1.2, -sc * 0.55);
          ctx.quadraticCurveTo(-sc * 0.5, -sc * 0.15, -sc * 0.12, -sc * 0.1);
          ctx.lineTo(0, -sc * 0.5);
          ctx.lineTo(sc * 0.12, -sc * 0.1);
          ctx.quadraticCurveTo(sc * 0.5, -sc * 0.15, sc * 1.2, -sc * 0.55);
          ctx.quadraticCurveTo(sc * 0.2, 0, 0, sc * 0.55);
          ctx.fill();
        }, 1.4);
        this.ring(p.x, p.y, { r1: 2.4, color: '#ff2a4a', delay: 0.3 });
        break;
      }
      case 'infinity': {
        const p = kingP;
        this.add((ctx, t, k) => {
          const R = s * 1.6 * ease.out(clamp01(k / 0.4));
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
          const g = ctx.createRadialGradient(p.x, p.y, R * 0.6, p.x, p.y, R);
          g.addColorStop(0, 'rgba(120,200,255,0)');
          g.addColorStop(0.85, 'rgba(160,220,255,0.35)');
          g.addColorStop(1, 'rgba(220,245,255,0.9)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, R, 0, TAU);
          ctx.fill();
        }, 1.4);
        for (let i = 0; i < 40; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x + Math.cos(a) * s * 3, y: p.y + Math.sin(a) * s * 3, vx: -Math.cos(a) * s * 3, vy: -Math.sin(a) * s * 3, drag: 4, life: 0.8, size: rand(0.04, 0.08) * s, color: '#bfe8ff' });
        }
        break;
      }
      case 'kamehameha': {
        const a = P(d.from);
        const b = P(d.to);
        this.orb(a.x, a.y, { r: 0.35, color: '#3fa8ff', core: '#ffffff', dur: 1.2, grow: 0.5, pulse: 0.2 });
        for (let i = 0; i < 40; i++) {
          const an = rand(0, TAU);
          this.particle({ x: a.x + Math.cos(an) * s * 1.5, y: a.y + Math.sin(an) * s * 1.5, target: a, pull: 4, life: 0.6, size: rand(0.04, 0.08) * s, color: pick(['#9fd6ff', '#ffffff']), delay: rand(0, 0.3) });
        }
        this.beam(a.x, a.y, b.x, b.y, { colors: ['#1f6bff', '#5fb6ff', '#ffffff'], width: 0.75, dur: 0.9, delay: 0.6 });
        setTimeout(() => {
          this.ring(b.x, b.y, { r1: 2.4, color: '#5fb6ff', width: 0.12 });
          this.burst(b.x, b.y, ['#ffffff', '#5fb6ff', '#1f6bff'], 30, 1.5);
          this.shake();
        }, 760);
        break;
      }
      case 'getsuga': {
        const p = P(d.to);
        const y = p.y;
        this.add((ctx, t, k) => {
          // black crescent with a red edge sweeping across the rank
          const x = -s * 2 + (W + s * 4) * ease.inOut(k);
          ctx.globalAlpha = k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
          ctx.fillStyle = '#0a0004';
          ctx.shadowColor = '#ff1a3a';
          ctx.shadowBlur = s * 0.6;
          ctx.beginPath();
          ctx.ellipse(x, y, s * 0.9, s * 1.1, 0, -Math.PI / 2, Math.PI / 2);
          ctx.ellipse(x - s * 0.35, y, s * 0.55, s * 1.0, 0, Math.PI / 2, -Math.PI / 2, true);
          ctx.fill();
          ctx.strokeStyle = '#ff2a4a';
          ctx.lineWidth = s * 0.05;
          ctx.stroke();
        }, 0.8);
        (d.removed || []).forEach(sq => {
          const q = P(sq);
          this.burst(q.x, q.y, ['#ff2a4a', '#111111', '#ffffff'], 14, 1, { delay: 0.1 + (q.x / W) * 0.6, shape: 'spark' });
        });
        this.shake();
        break;
      }
      case 'killerqueen': {
        const p = P(d.to);
        this.ring(p.x, p.y, { r1: 1.5, color: '#ff6fbf', width: 0.07 });
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = '#ff6fbf';
          ctx.beginPath();
          ctx.arc(p.x, p.y, s * 0.3 * (1 + k), 0, TAU);
          ctx.fill();
        }, 0.6);
        break;
      }
      case 'explode': {
        const p = P(d.to);
        this.flash('#ffd2a0', { dur: 0.4, alpha: 0.5 });
        this.orb(p.x, p.y, { r: 0.9, color: '#ff7a2a', core: '#fff3c0', dur: 0.6, grow: 0.15 });
        this.ring(p.x, p.y, { r1: 2.6, color: '#ff8a3d', width: 0.12 });
        this.burst(p.x, p.y, ['#ffb34d', '#ff5a2a', '#ffffff', '#ff6fbf'], 40, 1.6);
        for (let i = 0; i < 16; i++) this.particle({ x: p.x, y: p.y, vx: rand(-2, 2) * s, vy: rand(-3, -0.5) * s, drag: 2, life: rand(0.8, 1.3), size: rand(0.3, 0.5) * s, size1: 0.8 * s, color: 'rgba(60,50,50,0.7)', shape: 'smoke', add: false, delay: 0.15 });
        this.shake();
        break;
      }
      case 'titan': {
        const p = P(d.to);
        this.bolt(p.x + rand(-0.5, 0.5) * s, -s, p.x, p.y, { core: '#fffbe0', glow: '#ffd23d', width: 0.12, dur: 0.5, rough: 0.12, branches: 3 });
        this.flash('#fff6d0', { dur: 0.4, alpha: 0.7, delay: 0.05 });
        setTimeout(() => {
          for (let i = 0; i < 30; i++) this.particle({ x: p.x + rand(-0.5, 0.5) * s, y: p.y, vx: rand(-1, 1) * s, vy: -s * rand(1, 3), drag: 1.5, life: rand(0.9, 1.5), size: rand(0.3, 0.6) * s, size1: 1 * s, color: 'rgba(245,245,245,0.75)', shape: 'smoke', add: false });
          this.ring(p.x, p.y, { r1: 2.2, color: '#ffd23d', width: 0.1 });
          this.shake('fx-quake');
        }, 120);
        break;
      }
      case 'kamui':
      case 'kamui-return': {
        const p = P(d.to);
        const out = key === 'kamui';
        this.add((ctx, t, k) => {
          ctx.translate(p.x, p.y);
          ctx.rotate((out ? 1 : -1) * t * 10);
          const R = s * (out ? 0.2 + k * 0.9 : 1.1 - k * 0.9);
          ctx.globalAlpha = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
          for (let i = 0; i < 4; i++) {
            ctx.rotate(TAU / 4);
            ctx.strokeStyle = i % 2 ? '#2a0f4a' : '#8a5cff';
            ctx.lineWidth = s * 0.08;
            ctx.beginPath();
            ctx.arc(R * 0.3, 0, R * 0.7, 0, Math.PI * 1.1);
            ctx.stroke();
          }
        }, 0.9);
        for (let i = 0; i < 26; i++) {
          const a = rand(0, TAU);
          const R = s * rand(0.8, 1.6);
          if (out) this.particle({ x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R, target: p, pull: 5, life: 0.7, size: rand(0.04, 0.08) * s, color: pick(['#8a5cff', '#d0bcff']) });
          else this.particle({ x: p.x, y: p.y, vx: Math.cos(a) * s * 3, vy: Math.sin(a) * s * 3, drag: 4, life: 0.7, size: rand(0.04, 0.08) * s, color: pick(['#8a5cff', '#d0bcff']) });
        }
        break;
      }
      case 'clone-expire': {
        const p = P(d.to);
        for (let i = 0; i < 16; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x, y: p.y, vx: Math.cos(a) * s * 2, vy: Math.sin(a) * s * 2 - s * 0.6, drag: 3, life: 0.8, size: rand(0.2, 0.35) * s, size1: 0.5 * s, color: 'rgba(225,225,225,0.8)', shape: 'smoke', add: false });
        }
        break;
      }
      case 'chibaku': {
        const p = P(d.to);
        this.add((ctx, t, k) => {
          const a = k < 0.15 ? k / 0.15 : k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
          const R = s * 0.6 * (1 + Math.sin(t * 20) * 0.05);
          ctx.globalAlpha = a;
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R * 2.4);
          g.addColorStop(0, '#000000');
          g.addColorStop(0.4, '#1a0730');
          g.addColorStop(0.7, 'rgba(120,60,200,0.5)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, R * 2.4, 0, TAU);
          ctx.fill();
        }, 1.6);
        for (let i = 0; i < 4; i++) this.ring(p.x, p.y, { r0: 4, r1: 0.3, color: '#b48cff', width: 0.05, delay: i * 0.2, dur: 0.6 });
        for (let i = 0; i < 90; i++) {
          const a = rand(0, TAU);
          const R = rand(2.5, 5) * s;
          this.particle({ x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R, target: p, pull: 2.6, life: 1.2, size: rand(0.06, 0.13) * s, color: pick(['rgba(120,100,90,0.95)', 'rgba(80,70,60,0.95)', 'rgba(170,150,140,0.9)']), shape: 'shard', add: false, vr: rand(-6, 6), delay: rand(0, 0.5) });
        }
        break;
      }
      case 'ultra': {
        this.flash('#e8f4ff', { dur: 0.7, alpha: 0.45 });
        (d.own || d.area || []).forEach(sq => {
          const p = P(sq);
          for (let i = 0; i < 10; i++) this.particle({ x: p.x + rand(-0.35, 0.35) * s, y: p.y + s * 0.35, vy: -s * rand(1.5, 3), life: rand(0.5, 1), size: rand(0.1, 0.18) * s, size1: 0.02 * s, color: pick(['#ffffff', '#cfe6ff', '#9ec9ff']), delay: rand(0, 0.6) });
        });
        this.ring(kingP.x, kingP.y, { r1: 12, color: '#cfe6ff', width: 0.05, dur: 1 });
        break;
      }
      case 'rumbling': {
        const dir = d.color === 'w' ? -1 : 1; // march toward the enemy side (screen up for white)
        const startY = dir < 0 ? W + s : -s;
        for (let i = 0; i < 200; i++) {
          this.particle({ x: rand(-0.5, 8.5) * s, y: startY + rand(-1, 1) * s, vy: dir * s * rand(5, 9), vx: rand(-0.6, 0.6) * s, life: rand(1, 1.5), size: rand(0.4, 0.9) * s, size1: 1.2 * s, color: pick(['rgba(140,110,80,0.55)', 'rgba(110,90,70,0.5)', 'rgba(235,235,235,0.5)']), shape: 'smoke', add: false, delay: rand(0, 0.6) });
        }
        (d.removed || []).forEach((sq, i) => {
          const p = P(sq);
          this.burst(p.x, p.y, ['#d9b48a', '#ffffff', '#ff8a3d'], 12, 1, { delay: 0.5 + i * 0.05 });
        });
        this.shake('fx-quake', 1100);
        setTimeout(() => this.shake('fx-quake', 700), 500);
        break;
      }
      case 'shrine': {
        const p = P(d.to);
        this.add((ctx, t, k) => {
          const a = k < 0.1 ? k / 0.1 : k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
          ctx.globalAlpha = a * 0.55;
          ctx.fillStyle = '#3a0000';
          ctx.fillRect(p.x - s * 2.5, p.y - s * 2.5, s * 5, s * 5);
        }, 1.6);
        this.vignette('rgba(90,0,0,0.95)', { dur: 1.6 });
        for (let i = 0; i < 46; i++) {
          const cx = p.x + rand(-2.3, 2.3) * s;
          const cy = p.y + rand(-2.3, 2.3) * s;
          const ang = rand(0, Math.PI);
          const L = rand(0.8, 2.2) * s;
          this.slash(cx - Math.cos(ang) * L, cy - Math.sin(ang) * L, cx + Math.cos(ang) * L, cy + Math.sin(ang) * L, { color: pick(['#ff2a2a', '#ff6a3a', '#ffffff']), delay: rand(0, 1.1), width: rand(0.03, 0.07) });
        }
        (d.removed || []).forEach(sq => {
          const q = P(sq);
          this.burst(q.x, q.y, ['#ff2a2a', '#7a0000', '#ffffff'], 12, 1, { delay: rand(0.3, 1), shape: 'spark' });
        });
        this.shake('fx-quake', 900);
        setTimeout(() => this.shake('fx-quake', 600), 700);
        break;
      }
      case 'tsukuyomi': {
        this.add((ctx, t, k) => {
          const a = k < 0.2 ? k / 0.2 : k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
          ctx.globalAlpha = a * 0.55;
          ctx.fillStyle = '#5a0010';
          ctx.fillRect(0, 0, W, W);
          // the red moon with its ripple pattern
          const mx = W / 2;
          const my = W * 0.32 - ease.out(clamp01(k / 0.5)) * s * 0.6;
          const R = W * 0.26;
          ctx.globalAlpha = a;
          ctx.shadowColor = '#ff2a2a';
          ctx.shadowBlur = s * 0.8;
          ctx.fillStyle = '#d4182c';
          ctx.beginPath();
          ctx.arc(mx, my, R, 0, TAU);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.strokeStyle = 'rgba(40,0,6,0.8)';
          ctx.lineWidth = s * 0.05;
          for (let i = 1; i <= 4; i++) {
            ctx.beginPath();
            ctx.arc(mx, my, (R * i) / 5, 0, TAU);
            ctx.stroke();
          }
          ctx.fillStyle = 'rgba(40,0,6,0.9)';
          for (let ring = 2; ring <= 4; ring++)
            for (let j = 0; j < 3; j++) {
              const ang = (j / 3) * TAU + ring + t;
              ctx.beginPath();
              ctx.arc(mx + Math.cos(ang) * ((R * ring) / 5), my + Math.sin(ang) * ((R * ring) / 5), s * 0.09, 0, TAU);
              ctx.fill();
            }
        }, 2.2);
        for (let i = 0; i < 5; i++) this.ring(W / 2, W * 0.32, { r0: 1, r1: 10, color: '#ff4a5a', width: 0.04, delay: 0.3 + i * 0.2, dur: 1 });
        break;
      }
    }
  }

  flashAt(p, color) {
    const s = this.s;
    this.add((ctx, t, k) => {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 - k;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, s);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(p.x - s, p.y - s, s * 2, s * 2);
    }, 0.4);
  }
}
