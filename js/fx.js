// Canvas effects engine for Illegal mode.
// Sharp, anime-style effects: spark streaks, angular shards, tapered flames,
// crescent slashes, layered lightning, manga speed lines and black-and-white
// impact frames. Glow is built from additive layered strokes and cached
// sprites (no shadowBlur), so it stays smooth at 60fps on phones.
// Persistent states (different freezes, shields, flames, bombs, auras) are
// drawn every frame while they last.

const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const clamp01 = t => Math.max(0, Math.min(1, t));
const ease = {
  out: t => 1 - Math.pow(1 - t, 3),
  in: t => t * t * t,
  inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  back: t => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2),
  expo: t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
};
// fade in quickly, hold, fade out
const env = (k, a = 0.12, b = 0.75) => (k < a ? k / a : k > b ? 1 - (k - b) / (1 - b) : 1);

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

// Sandevistan (Edgerunners): an echo's colour depends on how long ago it was left, as in
// the show: the newest echoes behind the runner are green, and older ones shift through
// cyan, blue, purple, magenta, red and orange to yellow at the far end of the trail
export const SANDY_COLORS = ['#3dff7f', '#1fd8ff', '#3a68ff', '#9442ff', '#ff2fb4', '#ff2b3d', '#ff8c1a', '#ffd51a'];
const SANDY_RGB = SANDY_COLORS.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
const SANDY_Q = 10; // colour steps between two palette stops (tinted copies are cached per colour)
const sandyMixCache = new Map();
// the colour blends smoothly from one palette stop to the next as an echo ages, so the trail
// is one continuous gradient rather than bands of flat colour
function sandyColor(age) {
  const q = Math.round(Math.min(Math.max(0, age), SANDY_COLORS.length - 1) * SANDY_Q);
  let c = sandyMixCache.get(q);
  if (!c) {
    const i = Math.min(Math.floor(q / SANDY_Q), SANDY_RGB.length - 2);
    const f = q / SANDY_Q - i;
    const A = SANDY_RGB[i];
    const B = SANDY_RGB[i + 1];
    c = '#' + A.map((v, j) => Math.round(v + (B[j] - v) * f).toString(16).padStart(2, '0')).join('');
    sandyMixCache.set(q, c);
  }
  return c;
}

export class FxEngine {
  constructor(wrap, board, orientation, state) {
    this.wrap = wrap;
    this.board = board;
    this.orientation = orientation;
    this.state = state;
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
    this.resize();
    if ('ResizeObserver' in window) new ResizeObserver(() => this.resize()).observe(wrap);
    // piece art for tinted copies (Sandevistan afterimages), ready before it's needed
    setTimeout(() => {
      for (const c of ['white', 'black']) for (const p of ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn']) this.pieceImg(`${c} ${p}`);
    }, 300);
  }

  resize() {
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const w = this.wrap.clientWidth;
    this.w = w;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(w * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = w + 'px';
    this.wake();
  }

  get s() {
    return this.w / 8;
  }

  pos(sq) {
    const s = this.w / 8;
    const x = sq.charCodeAt(0) - 97;
    const y = Number(sq[1]);
    const white = this.orientation() === 'white';
    return { x: ((white ? x : 7 - x) + 0.5) * s, y: ((white ? 8 - y : y - 1) + 0.5) * s, s };
  }

  // cached soft sprites: 'glow' for additive light, 'soft' for smoke/darkness
  sprite(color, kind = 'glow') {
    const key = kind + color;
    if (this.sprites.has(key)) return this.sprites.get(key);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    if (kind === 'glow') {
      grd.addColorStop(0, '#ffffff');
      grd.addColorStop(0.18, color);
      grd.addColorStop(0.5, color.length === 7 ? color + '55' : color);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      grd.addColorStop(0, color);
      grd.addColorStop(0.55, color);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
    }
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    this.sprites.set(key, c);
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
    this.parts.push(Object.assign({ age: 0, life: 1, vx: 0, vy: 0, ax: 0, ay: 0, drag: 0, size: 4, size1: null, alpha: 1, shape: 'glow', add: true, rot: 0, vr: 0, delay: 0 }, p));
    this.wake();
  }

  frame(now) {
    const dt = Math.min(0.04, (now - this.last) / 1000);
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
        const f = Math.max(0, 1 - p.drag * dt);
        p.vx *= f;
        p.vy *= f;
      }
      if (p.target) {
        p.x += (p.target.x - p.x) * Math.min(1, dt * p.pull);
        p.y += (p.target.y - p.y) * Math.min(1, dt * p.pull);
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      const k = p.age / p.life;
      const size = p.size1 === null ? p.size : p.size + (p.size1 - p.size) * k;
      const a = p.alpha * (p.fadeIn ? Math.min(1, k * 6) : 1) * (1 - k * k);
      if (a <= 0.01) {
        keep.push(p);
        continue;
      }
      ctx.globalAlpha = a;
      ctx.globalCompositeOperation = p.add ? 'lighter' : 'source-over';
      switch (p.shape) {
        case 'glow':
          ctx.drawImage(this.sprite(p.color), p.x - size, p.y - size, size * 2, size * 2);
          break;
        case 'smoke':
          ctx.drawImage(this.sprite(p.color, 'soft'), p.x - size, p.y - size, size * 2, size * 2);
          break;
        case 'spark': {
          const sp = Math.hypot(p.vx, p.vy);
          const len = Math.min(sp * 0.05, this.s * 1.4) + size;
          const ang = Math.atan2(p.vy, p.vx);
          const tx = p.x - Math.cos(ang) * len;
          const ty = p.y - Math.sin(ang) * len;
          ctx.lineCap = 'round';
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1, size * 0.5);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(0.6, size * 0.18);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - Math.cos(ang) * len * 0.5, p.y - Math.sin(ang) * len * 0.5);
          ctx.stroke();
          break;
        }
        case 'shard':
        case 'rock': {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          const pts = p.pts || [[0, -1], [0.5, 0.7], [-0.45, 0.55]];
          pts.forEach(([px, py], i) => (i ? ctx.lineTo(px * size, py * size) : ctx.moveTo(px * size, py * size)));
          ctx.closePath();
          ctx.fill();
          if (p.edge) {
            ctx.strokeStyle = p.edge;
            ctx.lineWidth = Math.max(0.8, size * 0.12);
            ctx.stroke();
          }
          ctx.restore();
          break;
        }
        case 'flame': {
          // tapered teardrop pointing along its motion (upward flames)
          const ang = Math.atan2(p.vy, p.vx) + Math.PI / 2;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(ang + Math.sin(p.age * 18 + p.x) * 0.25);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.moveTo(0, -size * 1.8);
          ctx.bezierCurveTo(size * 0.7, -size * 0.6, size * 0.9, size * 0.6, 0, size);
          ctx.bezierCurveTo(-size * 0.9, size * 0.6, -size * 0.7, -size * 0.6, 0, -size * 1.8);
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
        case 'petal': {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.moveTo(0, -size);
          ctx.quadraticCurveTo(size * 0.7, -size * 0.1, 0.1 * size, size);
          ctx.quadraticCurveTo(-size * 0.7, -size * 0.1, 0, -size);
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

  // layered additive stroke = soft glow without shadowBlur
  glowStroke(ctx, path, color, width, core = '#ffffff') {
    const base = ctx.globalAlpha;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [w, a, c] of [[width * 4, 0.1, color], [width * 2.2, 0.28, color], [width, 0.95, color], [width * 0.35, 1, core]]) {
      ctx.globalAlpha = base * a;
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      path();
      ctx.stroke();
    }
    ctx.restore();
  }

  sparks(x, y, colors, n = 20, speed = 1, opts = {}) {
    const s = this.s;
    for (let i = 0; i < n; i++) {
      const a = opts.dir !== undefined ? opts.dir + rand(-opts.spread, opts.spread) : rand(0, TAU);
      const v = rand(0.35, 1) * s * 9 * speed;
      this.particle({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: opts.drag ?? 5, life: rand(0.25, 0.6) * (opts.life || 1), ay: opts.gravity ? s * 6 : 0,
        size: rand(0.05, 0.1) * s * (opts.scale || 1), color: pick(colors), shape: 'spark', delay: opts.delay || 0,
      });
    }
  }

  embers(x, y, colors, n = 12, opts = {}) {
    const s = this.s;
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const v = rand(0.2, 1) * s * 3;
      this.particle({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (opts.rise || 0) * s, drag: 2.5, life: rand(0.5, 1.1), size: rand(0.03, 0.07) * s, color: pick(colors), delay: opts.delay || 0 });
    }
  }

  shards(x, y, colors, n = 14, opts = {}) {
    const s = this.s;
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const v = rand(0.4, 1) * s * 6 * (opts.speed || 1);
      this.particle({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 3, ay: opts.gravity ? s * 8 : 0, life: rand(0.5, 0.9), size: rand(0.06, 0.14) * s * (opts.scale || 1), color: pick(colors), shape: 'shard', add: !!opts.add, vr: rand(-12, 12), edge: opts.edge, delay: opts.delay || 0 });
    }
  }

  // thin, sharp shockwave
  shock(x, y, { r0 = 0.2, r1 = 2.2, dur = 0.5, color = '#ffffff', width = 0.05, delay = 0 } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const e = ease.expo(k);
      const r = Math.max(0.5, (r0 + (r1 - r0) * e) * s);
      const w = Math.max(1, width * s * (1 - k));
      ctx.globalAlpha = (1 - k) * 0.95;
      this.glowStroke(ctx, () => {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
      }, color, w);
    }, dur, delay);
  }

  // jagged impact star
  starburst(x, y, { r = 1, color = '#ffffff', points = 10, dur = 0.28, delay = 0, rot = rand(0, TAU) } = {}) {
    const s = this.s;
    const radii = Array.from({ length: points * 2 }, (_, i) => (i % 2 ? rand(0.18, 0.32) : rand(0.75, 1)));
    this.add((ctx, t, k) => {
      const R = r * s * ease.out(clamp01(k / 0.35)) * (1 + k * 0.2);
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 - k;
      const draw = (scale, fill) => {
        ctx.beginPath();
        radii.forEach((rr, i) => {
          const a = (i / radii.length) * TAU;
          ctx.lineTo(Math.cos(a) * R * rr * scale, Math.sin(a) * R * rr * scale);
        });
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      };
      draw(1.15, color);
      draw(0.7, '#ffffff');
    }, dur, delay);
  }

  // manga speed lines converging on a point
  speedLines(x, y, { dur = 0.45, color = 'rgba(255,255,255,0.9)', n = 46, inner = 1.4, delay = 0, dark = false } = {}) {
    const s = this.s;
    const W = this.w;
    const lines = Array.from({ length: n }, () => ({ a: rand(0, TAU), w: rand(0.4, 1.4), l: rand(0.35, 0.8) }));
    let tick = 0;
    this.add((ctx, t, k) => {
      if (t - tick > 0.05) {
        tick = t;
        for (const ln of lines) ln.l = rand(0.35, 0.8);
      }
      const far = W * 1.1;
      ctx.globalAlpha = env(k, 0.1, 0.6) * 0.85;
      ctx.globalCompositeOperation = dark ? 'source-over' : 'lighter';
      ctx.fillStyle = color;
      for (const ln of lines) {
        const r0 = inner * s + (1 - ln.l) * far * 0.6;
        const a = ln.a;
        const da = (ln.w * s * 0.06) / far;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
        ctx.lineTo(x + Math.cos(a - da * 2) * far, y + Math.sin(a - da * 2) * far);
        ctx.lineTo(x + Math.cos(a + da * 2) * far, y + Math.sin(a + da * 2) * far);
        ctx.closePath();
        ctx.fill();
      }
    }, dur, delay);
  }

  // anime impact frame: board flashes to inverted high-contrast black & white
  impact(strong = true) {
    const b = this.board;
    b.classList.remove('fx-impact', 'fx-impact2');
    void b.offsetWidth;
    b.classList.add('fx-impact');
    setTimeout(() => {
      b.classList.remove('fx-impact');
      b.classList.add('fx-impact2');
    }, strong ? 90 : 60);
    setTimeout(() => b.classList.remove('fx-impact2'), strong ? 190 : 120);
  }

  flash(color, { dur = 0.4, alpha = 0.7, delay = 0, add = true } = {}) {
    this.add((ctx, t, k) => {
      ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
      ctx.globalAlpha = alpha * (1 - ease.out(k));
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, this.w, this.w);
    }, dur, delay);
  }

  vignette(color, { dur = 1, alpha = 0.8, delay = 0 } = {}) {
    this.add((ctx, t, k) => {
      const g = ctx.createRadialGradient(this.w / 2, this.w / 2, this.w * 0.25, this.w / 2, this.w / 2, this.w * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, color);
      ctx.globalAlpha = alpha * env(k, 0.15, 0.6);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.w, this.w);
    }, dur, delay);
  }

  jag(x1, y1, x2, y2, rough = 0.18, segs = 12) {
    const pts = [[x1, y1]];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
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

  // lightning; style 'dark' = black core with crimson halo (Black Flash)
  bolt(x1, y1, x2, y2, { color = '#7fd0ff', width = 0.05, dur = 0.45, delay = 0, rough = 0.2, branches = 2, style = 'light' } = {}) {
    const s = this.s;
    let pts;
    let br = [];
    let tick = -1;
    this.add((ctx, t, k) => {
      if (t - tick > 0.04) {
        tick = t;
        pts = this.jag(x1, y1, x2, y2, rough);
        br = [];
        for (let i = 0; i < branches; i++) {
          const p = pts[2 + Math.floor(Math.random() * Math.max(1, pts.length - 4))];
          const a = Math.atan2(y2 - y1, x2 - x1) + rand(-1.1, 1.1);
          const l = rand(0.35, 0.9) * s;
          br.push(this.jag(p[0], p[1], p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l, 0.3, 5));
        }
      }
      const path = list => () => {
        ctx.beginPath();
        list.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      };
      ctx.globalAlpha = env(k, 0.05, 0.6) * (0.75 + Math.random() * 0.25);
      if (style === 'dark') {
        this.glowStroke(ctx, path(pts), '#ff1530', width * s * 1.6, '#ff6a6a');
        br.forEach(b => this.glowStroke(ctx, path(b), '#ff1530', width * s * 0.9, '#ff6a6a'));
        ctx.globalCompositeOperation = 'source-over';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#050003';
        ctx.lineWidth = width * s * 0.9;
        path(pts)();
        ctx.stroke();
        ctx.lineWidth = width * s * 0.45;
        br.forEach(b => {
          path(b)();
          ctx.stroke();
        });
      } else {
        this.glowStroke(ctx, path(pts), color, width * s);
        br.forEach(b => this.glowStroke(ctx, path(b), color, width * s * 0.55));
      }
    }, dur, delay);
  }

  beam(x1, y1, x2, y2, { colors = ['#6b2cff', '#c24dff', '#ffffff'], width = 0.7, dur = 0.9, delay = 0, grow = 0.2 } = {}) {
    const s = this.s;
    const len = Math.hypot(x2 - x1, y2 - y1) + s;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const ripples = Array.from({ length: 14 }, () => ({ o: rand(-0.45, 0.45), p: Math.random(), v: rand(1.5, 3) }));
    this.add((ctx, t, k) => {
      const g = ease.expo(clamp01(k / grow));
      const fade = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      const w = width * s * (1 + Math.sin(t * 70) * 0.05) * (k < 0.6 ? 1 : 0.3 + fade * 0.7);
      const L = len * g;
      ctx.translate(x1, y1);
      ctx.rotate(ang);
      ctx.globalCompositeOperation = 'lighter';
      const grad = ctx.createLinearGradient(0, -w, 0, w);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.2, colors[0]);
      grad.addColorStop(0.4, colors[1]);
      grad.addColorStop(0.5, colors[2]);
      grad.addColorStop(0.6, colors[1]);
      grad.addColorStop(0.8, colors[0]);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = fade;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, -w * 0.5);
      ctx.lineTo(L, -w);
      ctx.lineTo(L + w * 0.6, 0);
      ctx.lineTo(L, w);
      ctx.lineTo(0, w * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      for (const r of ripples) {
        const x = ((r.p + t * r.v) % 1) * L;
        ctx.globalAlpha = fade * 0.55;
        ctx.lineWidth = Math.max(1, s * 0.02);
        ctx.beginPath();
        ctx.moveTo(x, r.o * w * 1.6);
        ctx.lineTo(x + s * 0.7, r.o * w * 1.6);
        ctx.stroke();
      }
    }, dur, delay);
    for (let i = 0; i < 30; i++) {
      const k = Math.random();
      const v = rand(4, 9) * s;
      this.particle({ x: x1 + (x2 - x1) * k, y: y1 + (y2 - y1) * k, vx: Math.cos(ang + rand(-0.4, 0.4)) * v, vy: Math.sin(ang + rand(-0.4, 0.4)) * v, drag: 3, life: rand(0.25, 0.5), size: rand(0.05, 0.1) * s, color: pick(colors.slice(0, 2)), shape: 'spark', delay: delay + grow * dur * k });
    }
  }

  orb(x, y, { r = 0.5, color = '#ffffff', dur = 1, delay = 0, from = null, grow = 0.25, crackle = null } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const pk = from ? ease.inOut(clamp01(k / 0.7)) : 1;
      const cx = from ? from.x + (x - from.x) * pk : x;
      const cy = from ? from.y + (y - from.y) * pk : y;
      const R = r * s * ease.back(clamp01(k / grow)) * (1 + Math.sin(t * 22) * 0.04) * (k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1);
      if (R <= 0.5) return;
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this.sprite(color), cx - R * 2.6, cy - R * 2.6, R * 5.2, R * 5.2);
      const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, 0, cx, cy, R);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, color);
      g.addColorStop(1, color.length === 7 ? color + '00' : 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, TAU);
      ctx.fill();
      if (crackle) {
        ctx.strokeStyle = crackle;
        ctx.lineWidth = Math.max(1, s * 0.02);
        for (let i = 0; i < 3; i++) {
          const a = rand(0, TAU);
          const pts = this.jag(cx + Math.cos(a) * R * 0.3, cy + Math.sin(a) * R * 0.3, cx + Math.cos(a) * R * 1.4, cy + Math.sin(a) * R * 1.4, 0.3, 5);
          ctx.beginPath();
          pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
          ctx.stroke();
        }
      }
    }, dur, delay);
  }

  // curved crescent slash with a white-hot core
  slash(x, y, { len = 1.6, ang = rand(0, TAU), bend = 0.25, color = '#ff2a2a', width = 0.1, dur = 0.32, delay = 0 } = {}) {
    const s = this.s;
    const L = len * s;
    this.add((ctx, t, k) => {
      const grow = ease.expo(clamp01(k / 0.35));
      const fade = k < 0.35 ? 1 : 1 - (k - 0.35) / 0.65;
      ctx.translate(x, y);
      ctx.rotate(ang);
      const half = (L / 2) * grow;
      const w = width * s * (0.4 + fade * 0.6);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade;
      const crescent = (ww, fill) => {
        ctx.beginPath();
        ctx.moveTo(-half, 0);
        ctx.quadraticCurveTo(0, -bend * L - ww, half, 0);
        ctx.quadraticCurveTo(0, -bend * L + ww * 0.2, -half, 0);
        ctx.fillStyle = fill;
        ctx.fill();
      };
      crescent(w * 2.5, color + '55');
      crescent(w, color);
      crescent(w * 0.35, '#ffffff');
    }, dur, delay);
  }

  cracks(x, y, { n = 12, len = 5, color = '#e8f6ff', dur = 1.1, delay = 0 } = {}) {
    const s = this.s;
    const rays = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.2, 0.2);
      const L = rand(0.5, 1) * len * s;
      const r = this.jag(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, 0.1, 8);
      rays.push(r);
      const m = r[Math.floor(r.length / 2)];
      rays.push(this.jag(m[0], m[1], m[0] + Math.cos(a + 0.8) * L * 0.3, m[1] + Math.sin(a + 0.8) * L * 0.3, 0.15, 4));
    }
    this.add((ctx, t, k) => {
      const grow = ease.expo(clamp01(k / 0.2));
      ctx.globalAlpha = k < 0.5 ? 1 : 1 - (k - 0.5) / 0.5;
      for (const r of rays) {
        const m = Math.max(2, Math.ceil(r.length * grow));
        this.glowStroke(ctx, () => {
          ctx.beginPath();
          r.slice(0, m).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        }, '#9fd8ff', Math.max(1, s * 0.025), color);
      }
    }, dur, delay);
  }

  shake(cls = 'fx-shake', dur = 500) {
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

  // original-style helpers (used by Ora Ora Rush)
  burst(x, y, colors, n = 24, speed = 1, opts = {}) {
    const s = this.s;
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const v = rand(0.4, 1) * s * 6 * speed;
      this.particle({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 4, life: rand(0.35, 0.8) * (opts.life || 1),
        size: rand(0.05, 0.12) * s * (opts.scale || 1), color: pick(colors), shape: opts.shape || (i % 3 ? 'glow' : 'spark'), delay: opts.delay || 0,
      });
    }
  }

  ring(x, y, { r0 = 0.2, r1 = 2, dur = 0.6, color = '#fff', width = 0.08, delay = 0 } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const r = (r0 + (r1 - r0) * ease.out(k)) * s;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, width * s * (1 - k * 0.6));
      ctx.shadowColor = color;
      ctx.shadowBlur = s * 0.3;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.stroke();
    }, dur, delay);
  }

  // a clenched fist pointing along +x: a shaded back of the hand, four curled fingers with
  // knuckle highlights, the thumb folded across them, and the wrist (with an optional cuff)
  fist(ctx, x, y, size, ang, color, { cuff = null, outline = 'rgba(20,10,40,.9)', glow = null } = {}) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    const s = size;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, s * 0.055);
    ctx.strokeStyle = outline;
    const shade = ctx.createLinearGradient(0, -s * 0.45, 0, s * 0.45);
    shade.addColorStop(0, 'rgba(255,255,255,0.5)');
    shade.addColorStop(0.38, 'rgba(255,255,255,0)');
    shade.addColorStop(0.72, 'rgba(0,0,0,0.1)');
    shade.addColorStop(1, 'rgba(0,0,0,0.4)');
    const part = (x0, y0, w, h, r, fill = color) => {
      ctx.beginPath();
      ctx.roundRect(x0, y0, w, h, r);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.fillStyle = shade;
      ctx.fill();
      ctx.stroke();
    };
    part(-s * 0.86, -s * 0.22, s * 0.4, s * 0.44, s * 0.08);
    if (cuff) part(-s * 0.7, -s * 0.27, s * 0.17, s * 0.54, s * 0.06, cuff);
    if (glow) {
      ctx.shadowColor = glow;
      ctx.shadowBlur = s * 0.45;
    }
    part(-s * 0.54, -s * 0.42, s * 0.74, s * 0.84, s * 0.26);
    ctx.shadowBlur = 0;
    for (let i = 0; i < 4; i++) part(s * 0.05, -s * 0.42 + i * s * 0.205, s * 0.42, s * 0.2, s * 0.1);
    ctx.save();
    ctx.translate(s * 0.02, s * 0.25);
    ctx.rotate(-0.22);
    part(-s * 0.3, -s * 0.085, s * 0.46, s * 0.17, s * 0.085);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = Math.max(1, s * 0.035);
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(s * 0.36, -s * 0.32 + i * s * 0.205, s * 0.065, -1.4, -0.25);
      ctx.stroke();
    }
    ctx.restore();
  }

  // a guardian spirit rising behind a piece: a see-through bust with glowing eyes, wreathed
  // in flickering aura
  guardian(x, y, { dur = 1.3, color = '#9b7bff', delay = 0 } = {}) {
    const s = this.s;
    const S = s * 1.55;
    const tongues = Array.from({ length: 18 }, (_, i) => ({ a: (i / 18) * TAU, ph: rand(0, TAU), h: rand(0.45, 1) }));
    const tint = a => {
      const n = parseInt(color.slice(1), 16);
      return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
    };
    this.add((ctx, t, k) => {
      const rise = ease.out(clamp01(k / 0.22));
      const fade = k > 0.82 ? 1 - (k - 0.82) / 0.18 : 1;
      const cx = x;
      const cy = y + s * 0.3 * (1 - rise);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = color;
      for (const tg of tongues) {
        const bx = cx + Math.cos(tg.a) * S * 0.6;
        const by = cy + S * 0.36 + Math.sin(tg.a) * S * 0.14;
        const h = S * (0.45 + 0.4 * tg.h) * (0.7 + 0.3 * Math.sin(t * 15 + tg.ph)) * rise;
        ctx.globalAlpha = fade * 0.16;
        ctx.beginPath();
        ctx.moveTo(bx - S * 0.11, by);
        ctx.quadraticCurveTo(bx - S * 0.09, by - h * 0.6, bx + Math.sin(t * 9 + tg.ph) * S * 0.09, by - h);
        ctx.quadraticCurveTo(bx + S * 0.09, by - h * 0.6, bx + S * 0.11, by);
        ctx.fill();
      }
      const body = () => {
        ctx.beginPath();
        ctx.ellipse(cx, cy - S * 0.43, S * 0.16, S * 0.2, 0, 0, TAU);
        ctx.moveTo(cx - S * 0.64, cy + S * 0.4);
        ctx.quadraticCurveTo(cx - S * 0.62, cy - S * 0.08, cx - S * 0.3, cy - S * 0.14);
        ctx.quadraticCurveTo(cx - S * 0.12, cy - S * 0.17, cx - S * 0.09, cy - S * 0.27);
        ctx.lineTo(cx + S * 0.09, cy - S * 0.27);
        ctx.quadraticCurveTo(cx + S * 0.12, cy - S * 0.17, cx + S * 0.3, cy - S * 0.14);
        ctx.quadraticCurveTo(cx + S * 0.62, cy - S * 0.08, cx + S * 0.64, cy + S * 0.4);
        ctx.closePath();
      };
      const g = ctx.createLinearGradient(0, cy - S * 0.65, 0, cy + S * 0.42);
      g.addColorStop(0, tint(0.85));
      g.addColorStop(0.55, tint(0.5));
      g.addColorStop(0.92, tint(0));
      ctx.globalAlpha = fade * rise;
      ctx.globalCompositeOperation = 'source-over';
      // a deep shadow body first so the spirit reads on light squares too
      const sh = ctx.createLinearGradient(0, cy - S * 0.65, 0, cy + S * 0.42);
      sh.addColorStop(0, 'rgba(40,14,100,0.7)');
      sh.addColorStop(0.55, 'rgba(40,14,100,0.4)');
      sh.addColorStop(1, 'rgba(40,14,100,0)');
      body();
      ctx.fillStyle = sh;
      ctx.fill();
      ctx.fillStyle = g;
      ctx.globalAlpha = fade * rise * 0.7;
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * rise;
      // the outline fades out toward the base (no hard edge along the bottom)
      const og = ctx.createLinearGradient(0, cy - S * 0.65, 0, cy + S * 0.4);
      og.addColorStop(0, '#d6c8ff');
      og.addColorStop(0.6, tint(0.8));
      og.addColorStop(1, tint(0));
      ctx.strokeStyle = og;
      ctx.lineWidth = s * 0.04;
      ctx.shadowColor = color;
      ctx.shadowBlur = s * 0.3;
      ctx.beginPath();
      ctx.ellipse(cx, cy - S * 0.43, S * 0.16, S * 0.2, 0, 0, TAU);
      ctx.moveTo(cx - S * 0.64, cy + S * 0.4);
      ctx.quadraticCurveTo(cx - S * 0.62, cy - S * 0.08, cx - S * 0.3, cy - S * 0.14);
      ctx.quadraticCurveTo(cx - S * 0.12, cy - S * 0.17, cx - S * 0.09, cy - S * 0.27);
      ctx.moveTo(cx + S * 0.09, cy - S * 0.27);
      ctx.quadraticCurveTo(cx + S * 0.12, cy - S * 0.17, cx + S * 0.3, cy - S * 0.14);
      ctx.quadraticCurveTo(cx + S * 0.62, cy - S * 0.08, cx + S * 0.64, cy + S * 0.4);
      ctx.stroke();
      // glowing eyes
      ctx.globalAlpha = fade * rise;
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = s * 0.2;
      ctx.fillStyle = '#ffffff';
      for (const ex of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(cx + ex * S * 0.065, cy - S * 0.45, S * 0.042, S * 0.016, ex * 0.3, 0, TAU);
        ctx.fill();
      }
      ctx.shadowBlur = 0;
    }, dur, delay);
  }

  // one tomoe (comma) at the origin; its tail sweeps toward +x
  tomoe(ctx, r) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(r * 0.86, -r * 0.5);
    ctx.quadraticCurveTo(r * 3, 0, r * 2.57, r * 2.14);
    ctx.quadraticCurveTo(r * 1.86, r * 0.71, r * 0.14, r * 0.93);
    ctx.closePath();
    ctx.fill();
  }

  // keep a stand-in of each destroyed piece on its square until the hit lands,
  // so slow wind-ups (beams, fists) don't strike an empty square
  holdVictims(list, ms) {
    const s = this.s;
    for (const v of list || []) {
      const p = this.pos(v.sq);
      const el = document.createElement('piece');
      el.className = v.cls + ' fx-ghost';
      el.style.transform = `translate(${p.x - s / 2}px, ${p.y - s / 2}px)`;
      this.board.appendChild(el);
      setTimeout(() => el.remove(), ms);
    }
  }

  // the board's own piece artwork, so effects can draw tinted copies of real pieces
  pieceImg(cls) {
    if (!this.pieceImgs) this.pieceImgs = new Map();
    const known = this.pieceImgs.get(cls);
    // a lookup that found no artwork (styles not ready yet) is retried after a second
    if (known && (known.img || known.loading || performance.now() - known.failedAt < 1000)) return known;
    const entry = { img: null, loading: false, failedAt: 0 };
    this.pieceImgs.set(cls, entry);
    const el = document.createElement('piece');
    el.className = cls;
    el.style.visibility = 'hidden';
    this.board.appendChild(el);
    const bg = getComputedStyle(el).backgroundImage;
    el.remove();
    const m = /url\(["']?(.*?)["']?\)$/.exec(bg || '');
    if (m) {
      const img = new Image();
      entry.loading = true;
      img.onload = () => {
        entry.img = img;
        entry.loading = false;
        this.wake();
      };
      img.onerror = () => {
        entry.loading = false;
        entry.failedAt = performance.now();
      };
      img.src = m[1];
    } else {
      entry.failedAt = performance.now();
    }
    return entry;
  }

  // a solid-colour silhouette of a piece, cached per colour and size
  silhouette(cls, color) {
    const e = this.pieceImg(cls);
    if (!e.img) return null;
    const px = Math.max(8, Math.round(this.s * this.dpr));
    const key = `${cls}|${color}|${px}`;
    if (!this.silhouettes || this.silhouettes.size > 600) this.silhouettes = new Map();
    let c = this.silhouettes.get(key);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = px;
      const g = c.getContext('2d');
      g.drawImage(e.img, 0, 0, px, px);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, px, px);
      this.silhouettes.set(key, c);
    }
    return c;
  }

  // one Sandevistan step: the frames along its path appear one after another as the
  // piece dashes through (they stay while the Sandevistan lasts), with the same cyber
  // burst as when the Sandevistan kicked in
  sandyStep(step) {
    step.t0 = this.time;
    this.sandyBurst(step.to);
    this.wake();
  }

  // a step added to the planned dash: its holograms flicker in (no burst until the dash runs)
  sandyPlanStep(step) {
    step.t0 = this.time;
    const B = this.pos(step.to);
    this.sparks(B.x, B.y, [sandyColor(0)], 5, 0.4);
    this.wake();
  }

  // the Sandevistan's cyber burst: a dark green flash, RGB glitch slices tearing across the
  // board, scanlines, rings and sparks in the trail colours
  sandyBurst(sq) {
    const s = this.s;
    const W = this.w;
    const p = this.pos(sq);
    this.flash('#0d6b35', { dur: 0.45, alpha: 0.45 });
    const bars = Array.from({ length: 10 }, () => ({ y: rand(0, W), h: rand(0.04, 0.16) * s, o: rand(-0.4, 0.4) * s, c: pick(SANDY_COLORS) }));
    this.add((ctx, t, k) => {
      if (Math.floor(t * 30) % 2) return;
      ctx.globalAlpha = (1 - k) * 0.45;
      for (const bar of bars) {
        ctx.fillStyle = bar.c;
        ctx.fillRect(bar.o * (1 - k), bar.y, W, bar.h);
      }
    }, 0.55);
    this.add((ctx, t, k) => {
      ctx.globalAlpha = env(k, 0.1, 0.6) * 0.18;
      ctx.fillStyle = '#000';
      for (let y = 0; y < W; y += 4) ctx.fillRect(0, y, W, 1.5);
    }, 0.9);
    for (let i = 0; i < 3; i++) this.shock(p.x, p.y, { r1: 2 + i, color: SANDY_COLORS[i * 2], width: 0.03, delay: i * 0.08 });
    this.sparks(p.x, p.y, SANDY_COLORS, 18, 0.9);
  }

  // the in-between frames of one step: copies of the piece from its start square up to
  // (not including) where it landed. `back` is how far (in steps) a frame lies behind the
  // step's last frame, so colours run on smoothly from one step into the next
  stepFrames(step) {
    const s = this.s;
    const A = this.pos(step.from);
    const B = this.pos(step.to);
    // two distinct copies per square travelled, so the frames read as separate afterimages
    const n = Math.max(2, Math.round((Math.hypot(B.x - A.x, B.y - A.y) / s) * 2));
    return Array.from({ length: n }, (_, i) => ({ x: A.x + (B.x - A.x) * (i / n), y: A.y + (B.y - A.y) * (i / n), f: i / n, back: (n - 1 - i) / n }));
  }

  // every hologram shakes like the overclocked piece's own jitter copy, each one out of
  // step with the others
  shakeAt(fr, t) {
    const s = this.s;
    const ph = ((fr.x + fr.y * 1.3) / s) * 2.1;
    const j = s * 0.06;
    return { x: fr.x + Math.sin(t * 23 + ph) * j, y: fr.y + Math.cos(t * 17 + ph * 1.3) * j * 0.5 };
  }

  drawFrame(ctx, step, x, y, alpha, color) {
    const s = this.s;
    const img = this.silhouette(step.cls, color);
    ctx.globalAlpha = alpha * 0.25;
    ctx.drawImage(this.sprite(color, 'soft'), x - s * 0.55, y - s * 0.55, s * 1.1, s * 1.1);
    ctx.globalAlpha = alpha;
    if (img) ctx.drawImage(img, x - s / 2, y - s / 2, s, s);
    else ctx.drawImage(this.sprite(color, 'soft'), x - s * 0.38, y - s * 0.38, s * 0.76, s * 0.76);
  }

  // while the Sandevistan lasts every frame stays solid; a new step's frames appear one
  // after another as the piece dashes through. `age` is the step's age in steps (it may be
  // fractional while the colours slide along after a new step)
  drawStepFrames(ctx, step, t, age, alpha = 1) {
    const grown = step.t0 == null ? 1 : (t - step.t0) / 0.22;
    ctx.save();
    for (const fr of this.stepFrames(step)) {
      if (fr.f > grown) break;
      const p = this.shakeAt(fr, t);
      this.drawFrame(ctx, step, p.x, p.y, alpha, sandyColor(age + fr.back));
    }
    ctx.restore();
  }

  // a run of steps (the trail left so far, or the planned path) as one gradient; when a new
  // step lands, every older echo ages by one step and its colour slides along the palette
  drawSandyRun(ctx, list, t, alpha) {
    const newest = list[list.length - 1];
    const slide = newest && newest.t0 != null ? 1 - ease.out(clamp01((t - newest.t0) / 0.5)) : 0;
    list.forEach((step, i) => this.drawStepFrames(ctx, step, t, Math.max(0, list.length - 1 - i - slide), alpha));
  }

  // time resumes: the trail disappears frame by frame through each step, oldest first,
  // catching up to the piece
  fadeTrail(trail) {
    const frames = [];
    trail.forEach((step, i) => {
      for (const fr of this.stepFrames(step)) frames.push({ step, color: sandyColor(trail.length - 1 - i + fr.back), ...fr });
    });
    const total = frames.length;
    if (!total) return;
    const dur = Math.min(1.6, 0.3 + total * 0.035);
    this.add((ctx, t, k) => {
      const cut = k * (total + 2);
      for (let j = 0; j < total; j++) {
        const a = clamp01(j - cut + 1);
        if (a <= 0) continue;
        const p = this.shakeAt(frames[j], this.time);
        this.drawFrame(ctx, frames[j].step, p.x, p.y, a, frames[j].color);
      }
    }, dur);
  }

  // ---------------------------------------------------------------- detailed drawings

  clock(x, y, { dur = 1.4, r = 2.2, speed = -12, color = '#ffe0a0' } = {}) {
    const s = this.s;
    this.add((ctx, t, k) => {
      const R = r * s * (0.9 + 0.1 * ease.out(clamp01(k / 0.3)));
      ctx.translate(x, y);
      ctx.globalAlpha = env(k, 0.12, 0.75) * 0.9;
      const ring = (rr, w) =>
        this.glowStroke(ctx, () => {
          ctx.beginPath();
          ctx.arc(0, 0, rr, 0, TAU);
        }, color, w);
      ring(R, s * 0.035);
      ring(R * 0.82, s * 0.015);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = color;
      // hour markers: long bars, with a diamond at twelve
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU - Math.PI / 2;
        ctx.save();
        ctx.rotate(a);
        if (i === 0) {
          ctx.beginPath();
          ctx.moveTo(R * 0.96, 0);
          ctx.lineTo(R * 0.91, -s * 0.06);
          ctx.lineTo(R * 0.86, 0);
          ctx.lineTo(R * 0.91, s * 0.06);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillRect(R * 0.86, -s * 0.02, R * (i % 3 ? 0.07 : 0.1), s * 0.04);
        }
        ctx.restore();
      }
      ctx.strokeStyle = color;
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * TAU;
        ctx.lineWidth = i % 5 ? 1 : 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * R * 0.78, Math.sin(a) * R * 0.78);
        ctx.lineTo(Math.cos(a) * R * (i % 5 ? 0.75 : 0.72), Math.sin(a) * R * (i % 5 ? 0.75 : 0.72));
        ctx.stroke();
      }
      const hand = (a, l, w) =>
        this.glowStroke(ctx, () => {
          ctx.beginPath();
          ctx.moveTo(-Math.cos(a) * l * 0.15, -Math.sin(a) * l * 0.15);
          ctx.lineTo(Math.cos(a) * l, Math.sin(a) * l);
        }, color, w);
      const h = t * speed - Math.PI / 2;
      hand(h, R * 0.68, s * 0.04);
      hand(h / 12, R * 0.45, s * 0.06);
    }, dur);
  }

  // round Sharingan (no eye shape): red iris, ring, three spinning tomoe.
  // mangekyo: true draws the three-bladed Mangekyō pattern instead.
  sharingan(x, y, { dur = 1.5, r = 0.7, mangekyo = false } = {}) {
    const s = this.s;
    const striae = Array.from({ length: 28 }, () => ({ a: rand(0, TAU), l: rand(0.55, 0.9) }));
    this.add((ctx, t, k) => {
      const sc = k < 0.2 ? ease.back(k / 0.2) : k > 0.85 ? 1 - ease.in((k - 0.85) / 0.15) : 1;
      const R = r * s * Math.max(0.01, sc);
      // spins fast as it opens, then settles
      const spin = t * 3 + (1 - Math.exp(-t * 5)) * 7;
      ctx.translate(x, y);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.55;
      ctx.drawImage(this.sprite('#ff1030'), -R * 2.3, -R * 2.3, R * 4.6, R * 4.6);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      const iris = ctx.createRadialGradient(-R * 0.15, -R * 0.15, R * 0.05, 0, 0, R);
      iris.addColorStop(0, '#ff4a5c');
      iris.addColorStop(0.55, '#d0001c');
      iris.addColorStop(1, '#5a000a');
      ctx.fillStyle = iris;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fill();
      // fine radial fibres for detail
      ctx.strokeStyle = 'rgba(60,0,8,0.35)';
      ctx.lineWidth = Math.max(0.5, R * 0.012);
      for (const f of striae) {
        ctx.beginPath();
        ctx.moveTo(Math.cos(f.a) * R * 0.28, Math.sin(f.a) * R * 0.28);
        ctx.lineTo(Math.cos(f.a) * R * f.l, Math.sin(f.a) * R * f.l);
        ctx.stroke();
      }
      ctx.fillStyle = '#0c0002';
      if (mangekyo) {
        ctx.save();
        ctx.rotate(spin);
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.24, 0, TAU);
        ctx.fill();
        for (let i = 0; i < 3; i++) {
          ctx.rotate(TAU / 3);
          ctx.beginPath();
          ctx.moveTo(-R * 0.12, -R * 0.18);
          ctx.quadraticCurveTo(R * 0.45, -R * 0.42, R * 0.96, -R * 0.08);
          ctx.quadraticCurveTo(R * 0.62, R * 0.02, R * 0.52, R * 0.32);
          ctx.quadraticCurveTo(R * 0.38, R * 0.05, R * 0.1, R * 0.12);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      } else {
        ctx.strokeStyle = 'rgba(25,0,4,0.85)';
        ctx.lineWidth = Math.max(1, R * 0.035);
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.58, 0, TAU);
        ctx.stroke();
        ctx.save();
        ctx.rotate(spin);
        for (let i = 0; i < 3; i++) {
          ctx.save();
          ctx.rotate((i / 3) * TAU);
          ctx.translate(0, -R * 0.58);
          ctx.beginPath();
          ctx.arc(0, 0, R * 0.14, 0, TAU);
          ctx.fill();
          // comma tail sweeping along the ring
          ctx.beginPath();
          ctx.moveTo(R * 0.12, -R * 0.07);
          ctx.quadraticCurveTo(R * 0.42, R * 0.0, R * 0.36, R * 0.3);
          ctx.quadraticCurveTo(R * 0.26, R * 0.1, R * 0.02, R * 0.13);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.19, 0, TAU);
        ctx.fill();
      }
      // dark limbal ring and a small glint
      ctx.strokeStyle = '#140003';
      ctx.lineWidth = Math.max(1, R * 0.07);
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.stroke();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(255,220,220,0.35)';
      ctx.lineWidth = Math.max(1, R * 0.05);
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.8, Math.PI * 1.1, Math.PI * 1.4);
      ctx.stroke();
    }, dur);
  }

  // ---------------------------------------------------------------- persistent states

  drawPersistent(ctx, dt) {
    const st = this.state ? this.state() : null;
    if (!st) return false;
    const s = this.s;
    const t = this.time;
    let any = false;
    ctx.save();
    for (const f of st.frozen || []) {
      any = true;
      this.drawFreeze(ctx, f.kind || 'ice', this.pos(f.sq), t, f.sq);
    }
    for (const f of st.shields || []) {
      any = true;
      this.drawShield(ctx, f.kind || 'susanoo', this.pos(f.sq), t, dt);
    }
    if (st.globalShield) {
      any = true;
      for (const sq of st.own || []) {
        const { x, y } = this.pos(sq);
        if (Math.random() < dt * 4) this.particle({ x: x + rand(-0.32, 0.32) * s, y: y + s * 0.3, vx: rand(-0.2, 0.2) * s, vy: -s * rand(1.2, 2.2), life: rand(0.5, 0.9), size: rand(0.07, 0.12) * s, size1: 0.02 * s, color: pick(['#ffffff', '#cfe6ff', '#9ec9ff']), shape: 'flame' });
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.25 + 0.1 * Math.sin(t * 5 + x);
        ctx.drawImage(this.sprite('#bcdcff'), x - s * 0.55, y - s * 0.55, s * 1.1, s * 1.1);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    for (const sq of st.burning || []) {
      any = true;
      const { x, y } = this.pos(sq);
      if (Math.random() < dt * 45) this.particle({ x: x + rand(-0.3, 0.3) * s, y: y + s * rand(0.15, 0.38), vy: -s * rand(1.2, 2.2), vx: rand(-0.2, 0.2) * s, life: rand(0.45, 0.8), size: rand(0.1, 0.17) * s, size1: 0.03 * s, color: 'rgba(6,0,10,0.95)', shape: 'flame', add: false });
      if (Math.random() < dt * 12) this.particle({ x: x + rand(-0.3, 0.3) * s, y: y + s * 0.25, vy: -s * rand(1, 1.8), life: rand(0.3, 0.6), size: rand(0.03, 0.05) * s, color: '#9a2cff' });
    }
    for (const b of st.bombs || []) {
      any = true;
      const { x, y } = this.pos(b.sq);
      const cy = y - s * 1.7;
      const R = s * (0.5 + (3 - b.turns) * 0.18) * (1 + Math.sin(t * 7) * 0.04);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this.sprite('#7fc4ff'), x - R * 2.6, cy - R * 2.6, R * 5.2, R * 5.2);
      const g = ctx.createRadialGradient(x - R * 0.3, cy - R * 0.3, 0, x, cy, R);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.6, '#a8dcff');
      g.addColorStop(1, 'rgba(120,190,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, cy, R, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = 'rgba(160,215,255,0.7)';
      ctx.lineWidth = Math.max(1, s * 0.02);
      ctx.setLineDash([s * 0.08, s * 0.06]);
      ctx.strokeRect(x - s * 1.5, y - s * 1.5, s * 3, s * 3);
      ctx.setLineDash([]);
      if (Math.random() < dt * 30) {
        const a = rand(0, TAU);
        const d = s * rand(2.5, 4);
        this.particle({ x: x + Math.cos(a) * d, y: cy + Math.sin(a) * d, target: { x, y: cy }, pull: 3, life: 0.9, size: rand(0.03, 0.06) * s, color: pick(['#ffffff', '#9fd6ff']) });
      }
    }
    if (st.aura) {
      any = true;
      const { x, y } = this.pos(st.aura);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * 0.6);
      ctx.globalAlpha = 0.85;
      this.glowStroke(ctx, () => {
        ctx.beginPath();
        for (let i = 0; i <= 6; i++) {
          const a = (i / 6) * TAU;
          ctx.lineTo(Math.cos(a) * s * 1.55, Math.sin(a) * s * 1.55);
        }
      }, '#7fd4ff', Math.max(1, s * 0.02));
      ctx.restore();
    }
    if (st.command) {
      any = true;
      const { x, y } = this.pos(st.command);
      this.drawGeass(ctx, x, y - s * 0.05, s * 0.32, 0.6 + 0.4 * Math.sin(t * 5));
    }
    for (const sq of st.marks || []) {
      any = true;
      const { x, y } = this.pos(sq);
      ctx.save();
      ctx.globalAlpha = 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(t * 6));
      this.glowStroke(ctx, () => {
        ctx.beginPath();
        for (let i = 0; i <= 6; i++) {
          const a = (i / 6) * TAU + Math.PI / 6;
          ctx.lineTo(x + s * 0.3 + Math.cos(a) * s * 0.11, y - s * 0.3 + Math.sin(a) * s * 0.11);
        }
      }, '#ff5fb2', Math.max(1, s * 0.025));
      ctx.restore();
    }
    for (const sq of st.temps || []) {
      any = true;
      const { x, y } = this.pos(sq);
      ctx.save();
      ctx.setLineDash([s * 0.07, s * 0.05]);
      ctx.lineDashOffset = -t * s * 0.5;
      ctx.strokeStyle = 'rgba(225,225,240,0.85)';
      ctx.lineWidth = Math.max(1, s * 0.03);
      ctx.strokeRect(x - s * 0.44, y - s * 0.44, s * 0.88, s * 0.88);
      ctx.restore();
    }
    for (const b of st.banished || []) {
      any = true;
      const { x, y } = this.pos(b.sq);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * 2.4);
      ctx.globalAlpha = 0.85;
      for (let i = 0; i < 3; i++) {
        ctx.rotate(TAU / 3);
        this.glowStroke(ctx, () => {
          ctx.beginPath();
          for (let j = 0; j <= 16; j++) {
            const a = (j / 16) * Math.PI * 1.2;
            const r = s * (0.06 + j * 0.022);
            ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          }
        }, '#8a5cff', Math.max(1, s * 0.03), '#d9ccff');
      }
      ctx.restore();
    }
    const trail = st.sandyTrail || [];
    const plan = st.sandyPlan || [];
    if (trail.length || plan.length) any = true;
    this.drawSandyRun(ctx, trail, t, 1);
    // the planned path: see-through, flickering holograms until the dash is confirmed
    if (plan.length) this.drawSandyRun(ctx, plan, t, 0.5 + 0.12 * Math.sin(t * 14));
    if (st.sandy) {
      any = true;
      const { x, y } = this.pos(st.sandy);
      const color = sandyColor(0);
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.1 * Math.sin(t * 9);
      ctx.drawImage(this.sprite(color, 'soft'), x - s * 0.7, y - s * 0.7, s * 1.4, s * 1.4);
      const img = st.sandyCls && this.silhouette(st.sandyCls, color);
      if (img) {
        // a jittering copy, as if the piece is already a step ahead of time
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.45;
        const j = s * 0.06;
        ctx.drawImage(img, x - s / 2 + Math.sin(t * 23) * j, y - s / 2 + Math.cos(t * 17) * j * 0.5, s, s);
      }
      ctx.restore();
      if (Math.random() < dt * 18) this.particle({ x: x + rand(-0.4, 0.4) * s, y: y + rand(-0.4, 0.4) * s, vx: rand(-0.3, 0.3) * s, vy: -rand(0.2, 0.6) * s, life: 0.5, size: 0.05 * s, color });
    }
    for (const sq of st.exhausted || []) {
      any = true;
      const { x, y } = this.pos(sq);
      ctx.save();
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = '#000';
      ctx.fillRect(x - s / 2, y - s / 2, s, s);
      // spent: three dim sparks circle slowly above the piece
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const a = t * 2.2 + (i / 3) * TAU;
        const px = x + Math.cos(a) * s * 0.26;
        const py = y - s * 0.34 + Math.sin(a) * s * 0.08;
        ctx.globalAlpha = 0.5 + 0.4 * Math.sin(a);
        ctx.drawImage(this.sprite('#bfe3ff'), px - s * 0.09, py - s * 0.09, s * 0.18, s * 0.18);
      }
      ctx.restore();
    }
    if (st.preview) {
      any = true;
      this.drawPreview(ctx, st.preview, t);
    }
    ctx.restore();
    return any;
  }

  // a different look for each kind of freeze
  drawFreeze(ctx, kind, { x, y }, t, sq) {
    const s = this.s;
    const seed = (sq.charCodeAt(0) * 7 + Number(sq[1]) * 13) % 100;
    ctx.save();
    switch (kind) {
      case 'ice': {
        const pts = [[-0.46, -0.3], [-0.2, -0.47], [0.25, -0.45], [0.47, -0.18], [0.44, 0.3], [0.15, 0.47], [-0.3, 0.45], [-0.47, 0.12]];
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * s, y + py * s) : ctx.moveTo(x + px * s, y + py * s)));
        ctx.closePath();
        const g = ctx.createLinearGradient(x - s / 2, y - s / 2, x + s / 2, y + s / 2);
        g.addColorStop(0, 'rgba(225,250,255,0.62)');
        g.addColorStop(0.45, 'rgba(120,205,255,0.32)');
        g.addColorStop(1, 'rgba(190,240,255,0.58)');
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = 'rgba(235,252,255,0.95)';
        ctx.lineWidth = Math.max(1, s * 0.025);
        ctx.stroke();
        ctx.clip();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = Math.max(0.7, s * 0.012);
        ctx.beginPath();
        ctx.moveTo(x - 0.2 * s, y - 0.47 * s);
        ctx.lineTo(x - 0.05 * s, y - 0.05 * s);
        ctx.lineTo(x + 0.47 * s, y - 0.18 * s);
        ctx.moveTo(x - 0.05 * s, y - 0.05 * s);
        ctx.lineTo(x - 0.3 * s, y + 0.45 * s);
        ctx.moveTo(x - 0.05 * s, y - 0.05 * s);
        ctx.lineTo(x + 0.15 * s, y + 0.47 * s);
        ctx.stroke();
        const gl = ((t * 0.5 + seed / 100) % 1.8) - 0.4;
        const gx = x - s / 2 + gl * s;
        const gg = ctx.createLinearGradient(gx - s * 0.18, 0, gx + s * 0.18, 0);
        gg.addColorStop(0, 'rgba(255,255,255,0)');
        gg.addColorStop(0.5, 'rgba(255,255,255,0.55)');
        gg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = gg;
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
        break;
      }
      case 'speech': {
        // cursed seal: crossed binding chains and a rotating sigil ring
        ctx.globalCompositeOperation = 'lighter';
        const chain = ang => {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(ang);
          ctx.strokeStyle = 'rgba(190,140,255,0.9)';
          ctx.lineWidth = Math.max(1, s * 0.022);
          for (let i = -3; i <= 3; i++) {
            ctx.beginPath();
            ctx.ellipse(i * s * 0.13, 0, s * 0.075, s * 0.04, 0, 0, TAU);
            ctx.stroke();
          }
          ctx.restore();
        };
        chain(Math.PI / 4);
        chain(-Math.PI / 4);
        ctx.translate(x, y);
        ctx.rotate(t * 1.2);
        this.glowStroke(ctx, () => {
          ctx.beginPath();
          ctx.arc(0, 0, s * 0.44, 0, TAU);
        }, '#9a5cff', Math.max(1, s * 0.02));
        ctx.strokeStyle = '#d4b8ff';
        ctx.lineWidth = Math.max(1, s * 0.02);
        for (let i = 0; i < 8; i++) {
          ctx.rotate(TAU / 8);
          ctx.beginPath();
          ctx.moveTo(s * 0.36, -s * 0.03);
          ctx.lineTo(s * 0.44, 0);
          ctx.lineTo(s * 0.36, s * 0.03);
          ctx.stroke();
        }
        break;
      }
      case 'void': {
        // a pocket of the Infinite Void: dark glass with twinkling stars
        ctx.beginPath();
        ctx.roundRect(x - s * 0.46, y - s * 0.46, s * 0.92, s * 0.92, s * 0.06);
        const g = ctx.createRadialGradient(x, y, 0, x, y, s * 0.6);
        g.addColorStop(0, 'rgba(20,10,50,0.35)');
        g.addColorStop(1, 'rgba(5,0,20,0.7)');
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = 'rgba(200,190,255,0.85)';
        ctx.lineWidth = Math.max(1, s * 0.018);
        ctx.stroke();
        ctx.clip();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 9; i++) {
          const px = x + (((seed * (i + 3) * 37) % 90) / 100 - 0.45) * s;
          const py = y + (((seed * (i + 7) * 53) % 90) / 100 - 0.45) * s;
          const tw = 0.5 + 0.5 * Math.sin(t * 4 + i * 1.7 + seed);
          const r = s * (0.025 + tw * 0.03);
          ctx.globalAlpha = 0.4 + tw * 0.6;
          ctx.drawImage(this.sprite('#cfc8ff'), px - r * 2, py - r * 2, r * 4, r * 4);
        }
        break;
      }
      case 'rock': {
        // rock shell held by gravity around a dark core
        ctx.globalAlpha = 0.5;
        ctx.drawImage(this.sprite('rgba(20,8,40,0.9)', 'soft'), x - s * 0.6, y - s * 0.6, s * 1.2, s * 1.2);
        ctx.globalAlpha = 1;
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * TAU + t * 0.4 + seed;
          const rr = s * (0.36 + 0.04 * Math.sin(t * 2 + i));
          const sz = s * (0.09 + ((seed + i * 11) % 5) * 0.012);
          ctx.save();
          ctx.translate(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
          ctx.rotate(a * 2);
          ctx.fillStyle = i % 2 ? '#6e5a4b' : '#8a7462';
          ctx.strokeStyle = '#3b2e25';
          ctx.lineWidth = Math.max(0.8, s * 0.012);
          ctx.beginPath();
          ctx.moveTo(-sz, -sz * 0.4);
          ctx.lineTo(-sz * 0.2, -sz);
          ctx.lineTo(sz * 0.9, -sz * 0.5);
          ctx.lineTo(sz, sz * 0.5);
          ctx.lineTo(-sz * 0.3, sz * 0.9);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
        break;
      }
      case 'paralysis': {
        // Conqueror's Haki: red-black static over the knocked-out piece
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = '#000';
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
        ctx.globalAlpha = 1;
        if (Math.floor(t * 20 + seed) % 3 !== 0) {
          for (let i = 0; i < 2; i++) {
            const a = rand(0, TAU);
            const pts = this.jag(x + Math.cos(a) * s * 0.42, y + Math.sin(a) * s * 0.42, x + Math.cos(a + 2.4) * s * 0.42, y + Math.sin(a + 2.4) * s * 0.42, 0.25, 6);
            const path = () => {
              ctx.beginPath();
              pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
            };
            this.glowStroke(ctx, path, '#ff1a2e', Math.max(1, s * 0.02), '#ff9090');
            ctx.strokeStyle = '#000';
            ctx.lineWidth = Math.max(1, s * 0.012);
            path();
            ctx.stroke();
          }
        }
        break;
      }
      case 'dream': {
        // Infinite Tsukuyomi: the piece is wrapped in a God Tree cocoon
        const g = this.cocoonT0 ? clamp01((t - this.cocoonT0 - 0.7) / 0.6) : 1;
        if (g <= 0) break;
        const sc = ease.back(g) * (1 + 0.015 * Math.sin(t * 2 + seed));
        const rx = s * 0.33 * sc;
        const ryy = s * 0.46 * sc;
        const shape = () => {
          ctx.beginPath();
          ctx.moveTo(x, y - ryy);
          ctx.bezierCurveTo(x + rx * 1.25, y - ryy * 0.75, x + rx * 1.2, y + ryy * 0.8, x, y + ryy);
          ctx.bezierCurveTo(x - rx * 1.2, y + ryy * 0.8, x - rx * 1.25, y - ryy * 0.75, x, y - ryy);
          ctx.closePath();
        };
        // the root it hangs from
        ctx.strokeStyle = 'rgba(92,78,64,0.95)';
        ctx.lineWidth = Math.max(1.5, s * 0.06);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y - ryy * 0.9);
        ctx.quadraticCurveTo(x + s * 0.12, y - s * 0.55, x + s * 0.04 * Math.sin(seed), y - s * 0.62);
        ctx.stroke();
        shape();
        const grd = ctx.createLinearGradient(x - rx, y - ryy, x + rx, y + ryy);
        grd.addColorStop(0, 'rgba(250,246,236,0.78)');
        grd.addColorStop(0.6, 'rgba(222,212,192,0.74)');
        grd.addColorStop(1, 'rgba(176,164,142,0.8)');
        ctx.fillStyle = grd;
        ctx.fill();
        ctx.save();
        shape();
        ctx.clip();
        // silk fibres wrapping round it
        ctx.strokeStyle = 'rgba(120,104,84,0.35)';
        ctx.lineWidth = Math.max(0.6, s * 0.01);
        for (let i = 0; i < 9; i++) {
          const yy = y - ryy + (i + 0.5) * (ryy * 2 / 9);
          ctx.beginPath();
          ctx.moveTo(x - rx * 1.3, yy + s * 0.06);
          ctx.quadraticCurveTo(x, yy - s * 0.07, x + rx * 1.3, yy + s * 0.04);
          ctx.stroke();
        }
        // two thick roots binding it diagonally
        for (const [dy0, dy1] of [[-0.25, 0.1], [0.12, 0.42]]) {
          ctx.strokeStyle = 'rgba(96,80,64,0.9)';
          ctx.lineWidth = Math.max(1.5, s * 0.07);
          ctx.beginPath();
          ctx.moveTo(x - rx * 1.3, y + dy0 * s);
          ctx.quadraticCurveTo(x, y + (dy0 + dy1) * 0.5 * s - s * 0.08, x + rx * 1.3, y + dy1 * s);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(170,150,120,0.6)';
          ctx.lineWidth = Math.max(0.6, s * 0.018);
          ctx.stroke();
        }
        ctx.restore();
        shape();
        ctx.strokeStyle = 'rgba(110,96,78,0.9)';
        ctx.lineWidth = Math.max(1, s * 0.022);
        ctx.stroke();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.12 + 0.06 * Math.sin(t * 1.5 + seed);
        ctx.drawImage(this.sprite('#ff2040'), x - s * 0.55, y - s * 0.55, s * 1.1, s * 1.1);
        break;
      }
    }
    ctx.restore();
  }

  drawShield(ctx, kind, { x, y }, t, dt) {
    const s = this.s;
    ctx.save();
    const hex = r => {
      ctx.beginPath();
      for (let i = 0; i <= 6; i++) {
        const a = (i / 6) * TAU + Math.PI / 6;
        ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
    };
    // Susanoo: a violet spectral hexagon with ghostly flames
    if (dt && Math.random() < dt * 14) this.particle({ x: x + rand(-0.4, 0.4) * s, y: y + s * 0.35, vy: -s * rand(1, 1.8), life: rand(0.4, 0.7), size: rand(0.06, 0.1) * s, size1: 0.02 * s, color: pick(['#a66bff', '#c99bff']), shape: 'flame' });
    ctx.globalAlpha = 0.55 + 0.25 * Math.sin(t * 4);
    this.glowStroke(ctx, () => hex(s * 0.5), '#9a5cff', Math.max(1, s * 0.025), '#e3d0ff');
    ctx.restore();
  }

  drawGeass(ctx, x, y, sc, alpha = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.sprite('#ff1a3a'), -sc * 2, -sc * 2, sc * 4, sc * 4);
    ctx.beginPath();
    ctx.moveTo(0, sc * 0.6);
    ctx.quadraticCurveTo(-sc * 0.25, sc * 0.05, -sc * 1.3, -sc * 0.6);
    ctx.quadraticCurveTo(-sc * 0.55, -sc * 0.2, -sc * 0.14, -sc * 0.12);
    ctx.lineTo(0, -sc * 0.55);
    ctx.lineTo(sc * 0.14, -sc * 0.12);
    ctx.quadraticCurveTo(sc * 0.55, -sc * 0.2, sc * 1.3, -sc * 0.6);
    ctx.quadraticCurveTo(sc * 0.25, sc * 0.05, 0, sc * 0.6);
    ctx.closePath();
    ctx.fillStyle = '#ff2a4a';
    ctx.fill();
    ctx.strokeStyle = '#ffd0d8';
    ctx.lineWidth = Math.max(1, sc * 0.06);
    ctx.stroke();
    ctx.restore();
  }

  drawPreview(ctx, pv, t) {
    const s = this.s;
    const pulse = 0.5 + 0.5 * Math.sin(t * 5);
    ctx.save();
    for (const sq of pv.area || []) {
      const { x, y } = this.pos(sq);
      ctx.fillStyle = pv.color + '33';
      ctx.fillRect(x - s / 2, y - s / 2, s, s);
      ctx.globalAlpha = 0.4 + pulse * 0.45;
      ctx.strokeStyle = pv.color;
      ctx.lineWidth = Math.max(1, s * 0.022);
      ctx.strokeRect(x - s / 2 + 1, y - s / 2 + 1, s - 2, s - 2);
      ctx.globalAlpha = 1;
    }
    for (const sq of pv.removed || []) {
      const { x, y } = this.pos(sq);
      const d = s * 0.27;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - d, y - d);
      ctx.lineTo(x + d, y + d);
      ctx.moveTo(x + d, y - d);
      ctx.lineTo(x - d, y + d);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = s * 0.13;
      ctx.stroke();
      ctx.strokeStyle = '#ff2d3d';
      ctx.lineWidth = s * 0.08;
      ctx.stroke();
    }
    for (const [a, b] of pv.moved || []) {
      const A = this.pos(a);
      const B = this.pos(b);
      const ang = Math.atan2(B.y - A.y, B.x - A.x);
      const tip = { x: B.x - Math.cos(ang) * s * 0.12, y: B.y - Math.sin(ang) * s * 0.12 };
      for (const [col, w] of [['rgba(0,0,0,0.55)', s * 0.12], ['#ffffff', s * 0.065]]) {
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = w;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(A.x, A.y);
        ctx.lineTo(tip.x - Math.cos(ang) * s * 0.2, tip.y - Math.sin(ang) * s * 0.2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(tip.x + Math.cos(ang) * w * 0.3, tip.y + Math.sin(ang) * w * 0.3);
        ctx.lineTo(tip.x - Math.cos(ang - 0.45) * s * 0.32, tip.y - Math.sin(ang - 0.45) * s * 0.32);
        ctx.lineTo(tip.x - Math.cos(ang + 0.45) * s * 0.32, tip.y - Math.sin(ang + 0.45) * s * 0.32);
        ctx.closePath();
        ctx.fill();
      }
    }
    for (const f of pv.freeze || []) this.drawFreeze(ctx, f.kind || 'ice', this.pos(f.sq), t, f.sq);
    for (const f of pv.shields || []) this.drawShield(ctx, f.kind || 'susanoo', this.pos(f.sq), t, 0);
    for (const sq of [...(pv.converted || []), ...(pv.transformed || []), ...(pv.marks || [])]) {
      const { x, y } = this.pos(sq);
      ctx.strokeStyle = pv.color;
      ctx.lineWidth = s * 0.06;
      ctx.setLineDash([s * 0.1, s * 0.07]);
      ctx.lineDashOffset = -t * s * 0.5;
      ctx.strokeRect(x - s * 0.42, y - s * 0.42, s * 0.84, s * 0.84);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- powers

  power(key, d) {
    const s = this.s;
    const W = this.w;
    const P = sq => this.pos(sq);
    const mid = { x: W / 2, y: W / 2 };
    const kingP = d.king ? P(d.king) : mid;
    switch (key) {
      case 'observe':
        for (let i = 0; i < 3; i++) this.shock(kingP.x, kingP.y, { r1: 9, color: '#9fd6ff', width: 0.02, dur: 1.1, delay: i * 0.22 });
        this.vignette('rgba(5,20,45,0.95)', { dur: 1.2, alpha: 0.55 });
        break;

      case 'flashstep': {
        const a = P(d.from);
        const b = P(d.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        for (let i = 0; i < 9; i++) {
          const o = rand(-0.35, 0.35) * s;
          const nx = -Math.sin(ang) * o;
          const ny = Math.cos(ang) * o;
          this.add((ctx, t, k) => {
            ctx.globalAlpha = (1 - k) * 0.9;
            this.glowStroke(ctx, () => {
              ctx.beginPath();
              ctx.moveTo(a.x + nx, a.y + ny);
              ctx.lineTo(b.x + nx - Math.cos(ang) * s * 0.3, b.y + ny - Math.sin(ang) * s * 0.3);
            }, '#d8e6ff', Math.max(1, s * 0.018));
          }, 0.28, i * 0.012);
        }
        this.shock(b.x, b.y, { r1: 1.2, color: '#ffffff', width: 0.03, dur: 0.35 });
        this.sparks(b.x, b.y, ['#ffffff', '#cfe0ff'], 8, 0.6, { dir: ang, spread: 0.6 });
        break;
      }

      case 'ora': {
        // Ora Ora Rush: a guardian spirit rises behind the piece and unleashes a barrage of
        // fists, each with motion-blur ghosts, comic impact stars, then one huge finishing blow
        const from = P(d.from);
        const hits = (d.hits && d.hits.length ? d.hits : [d.from]).map(P);
        const cx = hits.reduce((a, h) => a + h.x, 0) / hits.length;
        const cy = hits.reduce((a, h) => a + h.y, 0) / hits.length;
        // the guardian stands behind the piece, on the side away from its targets (straight up
        // when the targets surround it), kept on the board
        let dx = from.x - cx;
        let dy = from.y - cy;
        const dl = Math.hypot(dx, dy);
        if (dl < s * 0.3) [dx, dy] = [0, -1];
        else [dx, dy] = [dx / dl, dy / dl];
        const gx = Math.min(W - s * 0.9, Math.max(s * 0.9, from.x + dx * s * 0.75));
        const gy = Math.min(W - s * 0.5, Math.max(s * 1.1, from.y + dy * s * 0.75 - s * 0.2));
        const top = { x: gx, y: gy - s * 0.15 };
        this.guardian(gx, gy, { dur: 1.45, color: '#9b7bff' });
        this.vignette('rgba(30,8,70,0.95)', { dur: 1.35, alpha: 0.5 });
        this.speedLines(cx, cy, { dur: 0.9, delay: 0.15, color: 'rgba(205,185,255,0.85)', n: 40, inner: 1.1 });
        const flyFist = (sx, sy, tx, ty, size, color, dur, delay, glow) => {
          const ang = Math.atan2(ty - sy, tx - sx);
          this.add((ctx, t, k) => {
            const at = e => ({ x: sx + (tx - sx) * e, y: sy + (ty - sy) * e });
            const e = ease.out(k);
            ctx.globalAlpha = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
            const base = ctx.globalAlpha;
            // the arm: a streak of light back toward the guardian
            const tail = at(Math.max(0, e - 0.45));
            const head = at(e);
            const g = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
            g.addColorStop(0, 'rgba(180,155,255,0)');
            g.addColorStop(1, 'rgba(210,195,255,0.75)');
            ctx.strokeStyle = g;
            ctx.lineCap = 'round';
            ctx.lineWidth = size * 0.4;
            ctx.beginPath();
            ctx.moveTo(tail.x, tail.y);
            ctx.lineTo(head.x, head.y);
            ctx.stroke();
            // motion-blur ghosts trailing the fist
            for (const [lag, a] of [[0.3, 0.18], [0.16, 0.38]]) {
              const p = at(Math.max(0, e - lag));
              ctx.globalAlpha = base * a;
              this.fist(ctx, p.x, p.y, size, ang, color);
            }
            ctx.globalAlpha = base;
            this.fist(ctx, head.x, head.y, size, ang, color, { glow });
          }, dur, delay);
        };
        let i = 0;
        for (let wave = 0; wave < 18; wave++) {
          for (const h of hits) {
            const delay = 0.18 + wave * 0.04 + rand(0, 0.03);
            const sx = top.x + rand(-0.7, 0.7) * s;
            const sy = top.y + rand(-0.25, 0.4) * s;
            const tx = h.x + rand(-0.22, 0.22) * s;
            const ty = h.y + rand(-0.22, 0.22) * s;
            flyFist(sx, sy, tx, ty, s * 0.48, i++ % 2 ? '#8f6cff' : '#b49bff', 0.17, delay);
            if (wave % 2 === 0) this.starburst(tx, ty, { r: 0.38, color: pick(['#ffe14d', '#ff9f3d', '#ffffff']), points: 7, dur: 0.16, delay: delay + 0.13 });
          }
        }
        // the finisher: one huge fist per target
        hits.forEach(h => flyFist(top.x, top.y, h.x, h.y, s * 0.9, '#a78bff', 0.2, 0.98, '#e2d6ff'));
        setTimeout(() => {
          hits.forEach(h => {
            this.starburst(h.x, h.y, { r: 1.35, color: '#ffcf3d', points: 12, dur: 0.38 });
            this.shock(h.x, h.y, { r1: 2.2, color: '#ffe14d', width: 0.05 });
            this.burst(h.x, h.y, ['#ffe14d', '#ffffff', '#b49bff'], 18, 1.2);
            this.shards(h.x, h.y, ['#d9ccff', '#8f6cff'], 6, { speed: 1.2 });
          });
          this.impact(false);
          this.shake();
        }, 1140);
        break;
      }

      case 'speech': {
        const p = P(d.to);
        for (let i = 0; i < 4; i++) this.shock(kingP.x, kingP.y, { r0: 0.3, r1: 9, color: '#a57bff', width: 0.025, delay: i * 0.1, dur: 0.8 });
        this.add((ctx, t, k) => {
          const sc = ease.back(clamp01(k / 0.3));
          ctx.globalAlpha = env(k, 0.1, 0.7);
          this.drawFreeze(ctx, 'speech', p, t * 3, d.to);
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = (1 - k) * 0.8;
          ctx.drawImage(this.sprite('#9a5cff'), p.x - s * sc, p.y - s * sc, s * 2 * sc, s * 2 * sc);
        }, 0.9, 0.25);
        break;
      }

      case 'teleport': {
        const a = P(d.from);
        const b = P(d.to);
        for (const [pt, delay] of [[a, 0], [b, 0.15]]) {
          this.add((ctx, t, k) => {
            const w = s * 0.9 * (1 - ease.expo(k));
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 1 - k;
            const g = ctx.createLinearGradient(pt.x - w / 2, 0, pt.x + w / 2, 0);
            g.addColorStop(0, 'rgba(159,243,255,0)');
            g.addColorStop(0.5, '#ffffff');
            g.addColorStop(1, 'rgba(159,243,255,0)');
            ctx.fillStyle = g;
            ctx.fillRect(pt.x - w / 2, pt.y - s * 0.9, w, s * 1.8);
          }, 0.35, delay);
          this.shock(pt.x, pt.y, { r1: 1.3, color: '#9ff3ff', width: 0.03, delay, dur: 0.4 });
        }
        this.sparks(b.x, b.y, ['#ffffff', '#9ff3ff'], 10, 0.6, { delay: 0.15 });
        break;
      }

      case 'boogie': {
        const a = P(d.from);
        const b = P(d.to);
        this.impact(false);
        for (const p of [a, b]) {
          this.starburst(p.x, p.y, { r: 0.8, color: '#cfe8ff', points: 8, dur: 0.3 });
          this.shock(p.x, p.y, { r1: 1.8, color: '#ffffff', width: 0.04 });
        }
        this.add((ctx, t, k) => {
          ctx.globalAlpha = 1 - k;
          this.glowStroke(ctx, () => {
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
          }, '#9fd3ff', Math.max(1, s * 0.05 * (1 - k)));
        }, 0.3);
        this.shake();
        break;
      }

      case 'hand': {
        const a = P(d.pulledFrom);
        const b = P(d.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const edge = Array.from({ length: 14 }, () => rand(0.6, 1));
        this.add((ctx, t, k) => {
          const open = k < 0.45 ? ease.out(k / 0.45) : 1 - ease.in((k - 0.45) / 0.55);
          ctx.translate(a.x, a.y);
          ctx.rotate(ang);
          const path = () => {
            ctx.beginPath();
            ctx.moveTo(-s * 0.3, 0);
            edge.forEach((e, i) => ctx.lineTo((len + s * 0.6) * (i / 13) - s * 0.3, -s * 0.28 * open * e * Math.sin((i / 13) * Math.PI)));
            for (let i = 13; i >= 0; i--) ctx.lineTo((len + s * 0.6) * (i / 13) - s * 0.3, s * 0.28 * open * edge[13 - i] * Math.sin((i / 13) * Math.PI));
            ctx.closePath();
          };
          path();
          ctx.fillStyle = '#04000a';
          ctx.fill();
          ctx.globalAlpha = 0.9;
          this.glowStroke(ctx, path, '#8a5cff', Math.max(1, s * 0.02), '#d9ccff');
        }, 0.7);
        for (let i = 0; i < 26; i++) this.particle({ x: a.x + rand(-0.8, 0.8) * s, y: a.y + rand(-0.8, 0.8) * s, target: b, pull: 6, life: 0.55, size: rand(0.04, 0.07) * s, color: pick(['#b48cff', '#ffffff']) });
        break;
      }

      case 'rocket': {
        // Gum-Gum Rocket: the rubber arm winds back, twisting, then snaps out with air rings
        // bursting along it, the fist smashes in, and the arm whips back with a wobble
        const a = P(d.from);
        const b = P(d.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const DUR = 1;
        const HIT = 0.42; // fraction of DUR when the fist lands
        this.holdVictims(d.victims, HIT * DUR * 1000);
        const back = s * 0.55;
        // arm reach over time: pulls back, launches, then springs home with a damped wobble
        const reach = k => {
          if (k < 0.24) return -back * ease.out(k / 0.24);
          if (k < HIT) return -back + (len + back) * ease.expo((k - 0.24) / (HIT - 0.24));
          const u = (k - HIT) / (1 - HIT);
          return len * (1 - ease.in(u)) + Math.sin(u * 14) * s * 0.12 * (1 - u);
        };
        this.add((ctx, t, k) => {
          const L = reach(k);
          const launching = k >= 0.24 && k < HIT + 0.05;
          ctx.translate(a.x, a.y);
          ctx.rotate(ang);
          // wind-up tremble, and a rubbery ripple along the arm that dies down
          const shake = k < 0.24 ? Math.sin(t * 90) * s * 0.03 * (k / 0.24) : 0;
          const wob = (k < HIT ? 0.02 : 0.07 * (1 - (k - HIT) / (1 - HIT))) * s;
          const N = 18;
          const pt = (i, side) => {
            const f = i / N;
            const w = s * (0.1 - f * 0.025);
            return [L * f, side * w + Math.sin(f * 9 - t * 30) * wob * Math.sin(f * Math.PI) + shake * f];
          };
          const g = ctx.createLinearGradient(0, -s * 0.12, 0, s * 0.12);
          g.addColorStop(0, '#8e4a2c');
          g.addColorStop(0.4, '#f6c7a2');
          g.addColorStop(0.6, '#e9ab82');
          g.addColorStop(1, '#94502f');
          ctx.fillStyle = g;
          ctx.strokeStyle = 'rgba(60,20,8,0.85)';
          ctx.lineWidth = Math.max(1, s * 0.025);
          ctx.beginPath();
          for (let i = 0; i <= N; i++) ctx.lineTo(...pt(i, -1));
          for (let i = N; i >= 0; i--) ctx.lineTo(...pt(i, 1));
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          // twisted-rubber stripes coiling round the arm
          const coil = Math.max(2, Math.floor(Math.abs(L) / (s * 0.22)));
          ctx.strokeStyle = 'rgba(120,55,28,0.45)';
          ctx.lineWidth = Math.max(1, s * 0.02);
          for (let i = 1; i < coil; i++) {
            const f = i / coil;
            const [x0, y0] = pt(f * N, -1);
            const [x1, y1] = pt(f * N, 1);
            ctx.beginPath();
            ctx.moveTo(x0 - s * 0.05, y0 * 0.85);
            ctx.quadraticCurveTo(x0 + s * 0.04, (y0 + y1) / 2, x1 + s * 0.05, y1 * 0.85);
            ctx.stroke();
          }
          // stretch glint along the top of the arm
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.35 + 0.4 * (launching ? 1 : 0);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1, s * 0.02);
          ctx.beginPath();
          for (let i = 1; i < N; i++) {
            const [x, y] = pt(i, -1);
            ctx.lineTo(x, y * 0.55);
          }
          ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
          // the fist, with motion-blur ghosts while it flies
          const fx = L + s * 0.24;
          if (launching) {
            for (const [lag, al] of [[0.5, 0.15], [0.26, 0.35]]) {
              ctx.globalAlpha = al;
              this.fist(ctx, fx - lag * s, 0, s * 0.6, 0, '#f6c7a2', { cuff: '#d8322f' });
            }
            ctx.globalAlpha = 1;
            // speed streaks around the fist
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = 'rgba(255,255,255,0.8)';
            ctx.lineWidth = Math.max(1, s * 0.015);
            for (let i = 0; i < 6; i++) {
              const y = (i - 2.5) * s * 0.11;
              ctx.beginPath();
              ctx.moveTo(fx - s * (0.5 + (i % 3) * 0.25), y);
              ctx.lineTo(fx - s * 0.2, y);
              ctx.stroke();
            }
            ctx.globalCompositeOperation = 'source-over';
          }
          this.fist(ctx, fx + shake, 0, s * 0.6, 0, '#f6c7a2', { cuff: '#d8322f', glow: launching ? '#ffb36a' : null });
        }, DUR);
        // air rings bursting along the arm as it launches
        for (let i = 0; i < 3; i++) {
          const f = 0.3 + i * 0.25;
          const ax = a.x + (b.x - a.x) * f;
          const ay = a.y + (b.y - a.y) * f;
          const delay = DUR * (0.24 + (HIT - 0.24) * f * 0.8);
          this.add((ctx, t, k) => {
            ctx.translate(ax, ay);
            ctx.rotate(ang);
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = (1 - k) * 0.8;
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = Math.max(1, s * 0.03 * (1 - k));
            ctx.beginPath();
            ctx.ellipse(-k * s * 0.3, 0, s * (0.06 + k * 0.08), s * (0.25 + k * 0.35), 0, 0, TAU);
            ctx.stroke();
          }, 0.35, delay);
        }
        this.add((ctx, t, k) => {
          ctx.globalAlpha = (1 - k) * 0.6;
          ctx.drawImage(this.sprite('#3a1d10', 'soft'), a.x - s * 0.6, a.y - s * 0.6, s * 1.2, s * 1.2);
        }, 0.5, DUR * 0.24);
        setTimeout(() => {
          this.impact(true);
          this.speedLines(b.x, b.y, { dur: 0.35, n: 36, inner: 0.9 });
          this.starburst(b.x, b.y, { r: 1.5, color: '#ff7a2f', points: 12, dur: 0.36 });
          this.starburst(b.x, b.y, { r: 0.9, color: '#ffd23d', points: 9, dur: 0.3, delay: 0.04 });
          this.shock(b.x, b.y, { r1: 2.4, color: '#ffb36a', width: 0.05 });
          this.sparks(b.x, b.y, ['#ff5a36', '#ffd23d', '#ffffff'], 26, 1.3);
          for (let i = 0; i < 8; i++) {
            const da = rand(0, TAU);
            this.particle({ x: b.x, y: b.y, vx: Math.cos(da) * s * 1.6, vy: Math.sin(da) * s * 1.6, drag: 3, life: 0.8, size: s * 0.28, size1: s * 0.55, alpha: 0.45, color: '#c9b8a6', shape: 'smoke', add: false });
          }
          this.shake();
        }, HIT * DUR * 1000);
        break;
      }

      case 'rewind': {
        this.clock(mid.x, mid.y, { r: 2.7, speed: -18 });
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = env(k, 0.1, 0.7) * 0.5;
          ctx.fillStyle = '#ffe4b0';
          for (let i = 0; i < 6; i++) {
            const y = ((i * 0.17 + t * 1.8) % 1) * W;
            ctx.fillRect(0, y, W, Math.max(1, s * 0.03));
          }
        }, 1.4);
        for (let i = 0; i < 60; i++) {
          const a = rand(0, TAU);
          const R = rand(1.5, 5) * s;
          this.particle({ x: mid.x + Math.cos(a) * R, y: mid.y + Math.sin(a) * R, target: mid, pull: 2.4, life: 1.2, size: rand(0.03, 0.06) * s, color: pick(['#ffd9a0', '#fff1d0']), delay: rand(0, 0.4) });
        }
        break;
      }

      case 'blackflash': {
        const p = P(d.to);
        // the moment of impact: everything goes black, then red-black lightning tears outward
        this.impact(true);
        this.flash('#000000', { dur: 0.3, alpha: 0.75, add: false });
        this.speedLines(p.x, p.y, { dur: 0.5, color: 'rgba(0,0,0,0.8)', n: 80, inner: 0.9, dark: true });
        // space distorts: a black core with a crimson rim snaps open and collapses
        this.add((ctx, t, k) => {
          const R = s * (0.25 + 0.75 * ease.expo(clamp01(k / 0.3))) * (k > 0.5 ? 1 - (k - 0.5) * 1.6 : 1);
          if (R <= 1) return;
          ctx.globalAlpha = 1 - k * 0.6;
          ctx.fillStyle = '#030001';
          ctx.beginPath();
          ctx.arc(p.x, p.y, R, 0, TAU);
          ctx.fill();
          this.glowStroke(ctx, () => {
            ctx.beginPath();
            ctx.arc(p.x, p.y, R, 0, TAU);
          }, '#ff1530', Math.max(1, s * 0.04), '#ff8080');
        }, 0.42);
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU + rand(-0.25, 0.25);
          const L = s * rand(1.3, 2.6);
          this.bolt(p.x, p.y, p.x + Math.cos(a) * L, p.y + Math.sin(a) * L, { style: 'dark', width: 0.06, dur: 0.55, delay: rand(0, 0.06), branches: 2, rough: 0.28 });
        }
        this.starburst(p.x, p.y, { r: 1.3, color: '#ff1530', points: 12, dur: 0.3, delay: 0.02 });
        this.shock(p.x, p.y, { r1: 2.8, color: '#ff2a3a', width: 0.06, delay: 0.04 });
        this.shock(p.x, p.y, { r1: 1.6, color: '#ffffff', width: 0.03, delay: 0.08 });
        this.sparks(p.x, p.y, ['#ff1530', '#ff7a3a', '#ffffff'], 36, 1.6);
        this.shake('fx-quake');
        break;
      }

      case 'geass': {
        const p = P(d.to);
        this.vignette('rgba(120,0,20,0.95)', { dur: 1.2, alpha: 0.5 });
        this.add((ctx, t, k) => {
          const sc = s * 0.6 * ease.back(clamp01(k / 0.25));
          this.drawGeass(ctx, p.x, p.y, Math.max(0.1, sc), env(k, 0.1, 0.75));
        }, 1.3);
        this.shock(p.x, p.y, { r1: 2.6, color: '#ff2a4a', width: 0.035, delay: 0.25 });
        break;
      }

      case 'infinity': {
        const p = kingP;
        this.add((ctx, t, k) => {
          const R = Math.max(1, s * 1.6 * ease.expo(clamp01(k / 0.35)));
          ctx.globalAlpha = env(k, 0.1, 0.7);
          ctx.globalCompositeOperation = 'lighter';
          const g = ctx.createRadialGradient(p.x, p.y, R * 0.55, p.x, p.y, R);
          g.addColorStop(0, 'rgba(120,200,255,0)');
          g.addColorStop(0.9, 'rgba(150,215,255,0.3)');
          g.addColorStop(1, 'rgba(230,248,255,0.85)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, R, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = 'rgba(200,240,255,0.5)';
          ctx.lineWidth = 1;
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * TAU + t;
            ctx.beginPath();
            ctx.moveTo(p.x + Math.cos(a) * R * 0.7, p.y + Math.sin(a) * R * 0.7);
            ctx.lineTo(p.x + Math.cos(a) * R, p.y + Math.sin(a) * R);
            ctx.stroke();
          }
        }, 1.4);
        for (let i = 0; i < 36; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x + Math.cos(a) * s * 3, y: p.y + Math.sin(a) * s * 3, vx: -Math.cos(a) * s * 3.5, vy: -Math.sin(a) * s * 3.5, drag: 5, life: 0.8, size: rand(0.05, 0.08) * s, color: '#bfe8ff', shape: 'spark' });
        }
        break;
      }

      case 'clone': {
        const p = P(d.to);
        for (let i = 0; i < 18; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x, y: p.y, vx: Math.cos(a) * s * rand(1, 2.8), vy: Math.sin(a) * s * rand(1, 2.8) - s * 0.6, drag: 3.2, life: rand(0.55, 0.9), size: rand(0.25, 0.4) * s, size1: 0.55 * s, color: pick(['rgba(240,240,245,0.9)', 'rgba(200,200,210,0.85)']), shape: 'smoke', add: false });
        }
        this.shock(p.x, p.y, { r1: 1.3, color: '#ffffff', width: 0.03 });
        break;
      }

      case 'transfig': {
        const p = P(d.to);
        for (let i = 0; i < 42; i++) {
          const a = (i / 42) * TAU * 3;
          const R = s * (2.1 - (i / 42) * 1.5);
          this.particle({ x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R, target: p, pull: 3.5, life: 0.8, size: rand(0.04, 0.07) * s, color: pick(['#38d6c9', '#a7fff6', '#2b6cff']), delay: i * 0.01 });
        }
        this.add((ctx, t, k) => {
          ctx.translate(p.x, p.y);
          ctx.rotate(-t * 8);
          ctx.globalAlpha = env(k, 0.1, 0.7);
          for (let i = 0; i < 5; i++) {
            ctx.rotate(TAU / 5);
            this.glowStroke(ctx, () => {
              ctx.beginPath();
              ctx.arc(s * 0.25 * (1 - k), 0, s * 0.32, -0.3, Math.PI * 0.8);
            }, '#38d6c9', Math.max(1, s * 0.022));
          }
        }, 0.9, 0.2);
        this.shock(p.x, p.y, { r1: 1.6, color: '#38d6c9', width: 0.035, delay: 0.85 });
        break;
      }

      case 'kamehameha': {
        this.holdVictims(d.victims, 860);
        const a = P(d.from);
        const b = P(d.to);
        // charge between the hands
        this.orb(a.x, a.y, { r: 0.42, color: '#3fa8ff', dur: 1.1, grow: 0.5, crackle: '#cfeaff' });
        for (let i = 0; i < 40; i++) {
          const an = rand(0, TAU);
          this.particle({ x: a.x + Math.cos(an) * s * 1.6, y: a.y + Math.sin(an) * s * 1.6, target: a, pull: 4.5, life: 0.55, size: rand(0.04, 0.07) * s, color: pick(['#9fd6ff', '#ffffff']), delay: rand(0, 0.3) });
        }
        // a straight, fat, round-ended beam
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const at = u => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
        const N = 48;
        const pts = Array.from({ length: N + 1 }, (_, i) => at(i / N));
        this.add((ctx, t, k) => {
          const g = ease.out(clamp01(k / 0.28));
          const fade = k < 0.62 ? 1 : 1 - (k - 0.62) / 0.38;
          const n = Math.max(2, Math.round(N * g));
          const pulse = 1 + Math.sin(t * 60) * 0.05;
          const path = () => {
            ctx.beginPath();
            for (let i = 0; i <= n; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, pts[i].x, pts[i].y);
          };
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          for (const [w, col, al] of [[1.45, '#1f5bff', 0.22], [1.0, '#2f7dff', 0.5], [0.7, '#6fbcff', 0.85], [0.4, '#d8f0ff', 1], [0.2, '#ffffff', 1]]) {
            ctx.globalAlpha = al * fade;
            ctx.strokeStyle = col;
            ctx.lineWidth = s * w * pulse * (k < 0.62 ? 1 : 0.4 + fade * 0.6);
            path();
            ctx.stroke();
          }
          // energy rings rolling down the tube make it read as round
          ctx.lineWidth = Math.max(1, s * 0.03);
          ctx.strokeStyle = '#e6f6ff';
          for (let j = 0; j < 4; j++) {
            const u = ((t * 1.8 + j / 4) % 1) * g;
            const q = at(u);
            ctx.globalAlpha = 0.65 * fade * Math.sin(Math.PI * (u / Math.max(g, 0.01)));
            ctx.beginPath();
            ctx.ellipse(q.x, q.y, s * 0.13, s * 0.62 * pulse, ang, 0, TAU);
            ctx.stroke();
          }
          // spiralling energy ribbons around the beam
          ctx.lineWidth = Math.max(1, s * 0.035);
          for (const ph of [0, Math.PI]) {
            ctx.globalAlpha = 0.8 * fade;
            ctx.strokeStyle = '#e6f6ff';
            ctx.beginPath();
            for (let i = 0; i <= n; i++) {
              const p0 = pts[Math.max(0, i - 1)];
              const p1 = pts[Math.min(N, i + 1)];
              const tl = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
              const off = Math.sin(i * 0.55 - t * 26 + ph) * s * 0.36;
              const px = pts[i].x - ((p1.y - p0.y) / tl) * off;
              const py = pts[i].y + ((p1.x - p0.x) / tl) * off;
              i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
            }
            ctx.stroke();
          }
          // the round head of the wave
          const hd = pts[n];
          const R = s * 0.8 * pulse * fade;
          ctx.globalAlpha = fade;
          ctx.drawImage(this.sprite('#4fa8ff'), hd.x - R * 2.2, hd.y - R * 2.2, R * 4.4, R * 4.4);
          const hg = ctx.createRadialGradient(hd.x, hd.y, 0, hd.x, hd.y, R);
          hg.addColorStop(0, '#ffffff');
          hg.addColorStop(0.6, '#bfe4ff');
          hg.addColorStop(1, 'rgba(80,160,255,0)');
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(hd.x, hd.y, R, 0, TAU);
          ctx.fill();
        }, 1.05, 0.55);
        for (let i = 0; i < 26; i++) {
          const u = Math.random();
          const p = at(u);
          this.particle({ x: p.x, y: p.y, vx: rand(-2, 2) * s, vy: rand(-2, 2) * s, drag: 3, life: rand(0.3, 0.6), size: rand(0.05, 0.09) * s, color: pick(['#9fd6ff', '#ffffff']), shape: 'spark', delay: 0.55 + 0.3 * u });
        }
        setTimeout(() => {
          this.impact(true);
          this.starburst(b.x, b.y, { r: 1.5, color: '#5fb6ff', points: 12, dur: 0.38 });
          this.shock(b.x, b.y, { r1: 2.8, color: '#8fd0ff', width: 0.06 });
          this.sparks(b.x, b.y, ['#ffffff', '#5fb6ff', '#1f6bff'], 32, 1.5);
          this.shake();
        }, 860);
        break;
      }

      case 'getsuga': {
        const p = P(d.to);
        const y = p.y;
        this.add((ctx, t, k) => {
          const x = -s * 2 + (W + s * 4) * ease.inOut(k);
          ctx.globalAlpha = k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
          ctx.translate(x, y);
          const cres = (scale, fill) => {
            ctx.beginPath();
            ctx.moveTo(0, -s * 1.9 * scale);
            ctx.quadraticCurveTo(s * 1.7 * scale, 0, 0, s * 1.9 * scale);
            ctx.quadraticCurveTo(s * 0.7 * scale, 0, 0, -s * 1.9 * scale);
            ctx.fillStyle = fill;
            ctx.fill();
          };
          ctx.globalCompositeOperation = 'lighter';
          cres(1.12, 'rgba(255,20,60,0.35)');
          cres(1.04, '#ff1a3a');
          ctx.globalCompositeOperation = 'source-over';
          cres(0.96, '#07000a');
          ctx.lineCap = 'round';
          for (let i = 0; i < 5; i++) {
            ctx.strokeStyle = `rgba(20,0,10,${0.5 - i * 0.08})`;
            ctx.lineWidth = s * 0.06;
            ctx.beginPath();
            ctx.moveTo(-s * (0.3 + i * 0.35), (i - 2) * s * 0.35);
            ctx.lineTo(-s * (1 + i * 0.4), (i - 2) * s * 0.4);
            ctx.stroke();
          }
        }, 0.75);
        (d.removed || []).forEach(sq => {
          const q = P(sq);
          const delay = 0.08 + (q.x / W) * 0.6;
          this.starburst(q.x, q.y, { r: 0.7, color: '#ff1a3a', points: 9, dur: 0.25, delay });
          this.sparks(q.x, q.y, ['#ff2a4a', '#ffffff'], 12, 1, { delay });
        });
        this.shake();
        break;
      }

      case 'killerqueen': {
        const p = P(d.to);
        this.shock(p.x, p.y, { r1: 1.4, color: '#ff6fbf', width: 0.04 });
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 1 - k;
          ctx.drawImage(this.sprite('#ff6fbf'), p.x - s * (0.5 + k), p.y - s * (0.5 + k), s * (1 + 2 * k), s * (1 + 2 * k));
        }, 0.6);
        break;
      }

      case 'explode': {
        const p = P(d.to);
        this.impact(true);
        this.orb(p.x, p.y, { r: 0.85, color: '#ff8a2a', dur: 0.55, grow: 0.12 });
        this.starburst(p.x, p.y, { r: 1.6, color: '#ff9a3d', points: 13, dur: 0.35 });
        this.shock(p.x, p.y, { r1: 2.8, color: '#ffc27a', width: 0.06 });
        this.sparks(p.x, p.y, ['#ffb34d', '#ff5a2a', '#ffffff'], 34, 1.6, { gravity: true });
        this.shards(p.x, p.y, ['#3a2a22', '#5a4334'], 12, { gravity: true });
        for (let i = 0; i < 14; i++) this.particle({ x: p.x, y: p.y, vx: rand(-2, 2) * s, vy: rand(-2.6, -0.6) * s, drag: 2, life: rand(0.8, 1.3), size: rand(0.3, 0.5) * s, size1: 0.8 * s, color: 'rgba(55,45,45,0.65)', shape: 'smoke', add: false, delay: 0.1 });
        this.shake('fx-quake');
        break;
      }

      case 'titan': {
        const p = P(d.to);
        this.bolt(p.x + rand(-0.4, 0.4) * s, -s * 0.5, p.x, p.y, { color: '#ffe066', width: 0.09, dur: 0.45, rough: 0.12, branches: 4 });
        this.flash('#fff3c0', { dur: 0.35, alpha: 0.7, delay: 0.04 });
        setTimeout(() => {
          this.impact(false);
          for (let i = 0; i < 26; i++) this.particle({ x: p.x + rand(-0.5, 0.5) * s, y: p.y, vx: rand(-1, 1) * s, vy: -s * rand(1, 2.8), drag: 1.4, life: rand(0.9, 1.4), size: rand(0.3, 0.55) * s, size1: 1 * s, color: 'rgba(245,245,245,0.7)', shape: 'smoke', add: false });
          this.shock(p.x, p.y, { r1: 2.2, color: '#ffe066', width: 0.05 });
          this.shake('fx-quake');
        }, 110);
        break;
      }

      case 'amaterasu': {
        const p = P(d.to);
        this.sharingan(kingP.x, kingP.y, { dur: 0.95, r: 0.42, mangekyo: true });
        this.add((ctx, t, k) => {
          ctx.globalAlpha = env(k, 0.05, 0.6) * 0.5;
          ctx.drawImage(this.sprite('rgba(10,0,20,1)', 'soft'), p.x - s, p.y - s, s * 2, s * 2);
        }, 1.2, 0.35);
        for (let i = 0; i < 70; i++) this.particle({ x: p.x + rand(-0.4, 0.4) * s, y: p.y + rand(0, 0.4) * s, vy: -s * rand(1.5, 3.2), vx: rand(-0.4, 0.4) * s, life: rand(0.45, 0.9), size: rand(0.1, 0.2) * s, size1: 0.03 * s, color: 'rgba(5,0,10,0.95)', shape: 'flame', add: false, delay: 0.4 + rand(0, 0.35) });
        this.embers(p.x, p.y, ['#9a2cff', '#ff2a6a'], 14, { delay: 0.4, rise: 1 });
        break;
      }

      case 'burn-out': {
        const p = P(d.to);
        for (let i = 0; i < 44; i++) this.particle({ x: p.x + rand(-0.4, 0.4) * s, y: p.y + rand(-0.1, 0.4) * s, vy: -s * rand(1.5, 3), life: rand(0.5, 0.9), size: rand(0.12, 0.22) * s, size1: 0.03 * s, color: 'rgba(5,0,10,0.95)', shape: 'flame', add: false });
        this.embers(p.x, p.y, ['#9a2cff', '#ff2a6a', '#888888'], 18, { rise: 1.2 });
        break;
      }

      case 'timestop':
      case 'heaven': {
        const fast = key === 'heaven';
        this.invertWave(kingP);
        this.clock(kingP.x, kingP.y, { r: fast ? 3 : 2.5, speed: fast ? 40 : 2.5, dur: 1.5 });
        for (let i = 0; i < 3; i++) this.shock(kingP.x, kingP.y, { r0: 0.3, r1: 11, color: '#ffd23d', width: 0.025, delay: i * 0.2, dur: 1 });
        if (fast)
          for (let i = 0; i < 44; i++) {
            const y = rand(0, W);
            const len = rand(0.3, 0.7) * W;
            this.add((ctx, t, k) => {
              ctx.globalCompositeOperation = 'lighter';
              ctx.globalAlpha = (1 - k) * 0.8;
              ctx.fillStyle = '#fff3c4';
              ctx.fillRect(-len + k * (W + len * 2), y, len, Math.max(1, s * 0.02));
            }, 0.45, rand(0, 0.9));
          }
        break;
      }

      case 'domain': {
        const p = P(d.to);
        const stars = Array.from({ length: 160 }, () => ({ a: rand(0, TAU), r: Math.random(), v: rand(0.3, 1.3) }));
        this.add((ctx, t, k) => {
          const grow = ease.expo(clamp01(k / 0.3));
          const fade = k < 0.72 ? 1 : 1 - (k - 0.72) / 0.28;
          const R = Math.max(1, W * 1.5 * grow);
          ctx.globalAlpha = fade;
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R);
          g.addColorStop(0, 'rgba(0,0,0,0.98)');
          g.addColorStop(0.9, 'rgba(8,0,28,0.95)');
          g.addColorStop(0.985, 'rgba(210,200,255,0.95)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, R, 0, TAU);
          ctx.fill();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = '#ffffff';
          for (const st of stars) {
            const d1 = ((st.r + t * st.v) % 1) * R;
            const d0 = Math.max(0, d1 - s * 0.7 * st.v);
            ctx.globalAlpha = fade * 0.85;
            ctx.lineWidth = 0.6 + st.v;
            ctx.beginPath();
            ctx.moveTo(p.x + Math.cos(st.a) * d0, p.y + Math.sin(st.a) * d0);
            ctx.lineTo(p.x + Math.cos(st.a) * d1, p.y + Math.sin(st.a) * d1);
            ctx.stroke();
          }
        }, 1.9);
        this.shock(p.x, p.y, { r0: 0, r1: 14, color: '#ffffff', width: 0.03, dur: 0.8 });
        break;
      }

      case 'flare': {
        this.flash('#ffffff', { dur: 1.1, alpha: 1, add: false });
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 1 - k;
          ctx.translate(kingP.x, kingP.y);
          ctx.rotate(t * 0.6);
          for (let i = 0; i < 18; i++) {
            ctx.rotate(TAU / 18);
            const g = ctx.createLinearGradient(0, 0, W, 0);
            g.addColorStop(0, 'rgba(255,252,220,0.95)');
            g.addColorStop(1, 'rgba(255,252,220,0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(W, -s * (i % 2 ? 0.05 : 0.14));
            ctx.lineTo(W, s * (i % 2 ? 0.05 : 0.14));
            ctx.fill();
          }
        }, 1.2);
        break;
      }

      case 'saiyan': {
        const p = P(d.to);
        this.flash('#ffd23d', { dur: 0.45, alpha: 0.35 });
        for (let i = 0; i < 90; i++) {
          this.particle({ x: p.x + rand(-0.42, 0.42) * s, y: p.y + rand(0, 0.42) * s, vy: -s * rand(2, 4.5), vx: rand(-0.3, 0.3) * s, life: rand(0.35, 0.7), size: rand(0.07, 0.14) * s, size1: 0.02 * s, color: pick(['#ffe14d', '#ffb01f', '#fff7c2']), shape: 'flame', delay: rand(0, 0.9) });
        }
        for (let i = 0; i < 7; i++) {
          const a = rand(0, TAU);
          this.bolt(p.x, p.y, p.x + Math.cos(a) * s * 1.1, p.y + Math.sin(a) * s * 1.1, { color: '#7fd0ff', width: 0.03, dur: 0.25, delay: 0.15 + i * 0.11, branches: 1 });
        }
        this.shock(p.x, p.y, { r1: 3, color: '#ffd23d', width: 0.05, delay: 0.3 });
        setTimeout(() => this.impact(false), 300);
        this.shake('fx-quake');
        break;
      }

      case 'susanoo': {
        const p = kingP;
        this.add((ctx, t, k) => {
          // spectral skeleton: spine and curved rib pairs
          ctx.globalAlpha = env(k, 0.15, 0.75) * 0.9;
          const rib = (i, side) =>
            this.glowStroke(ctx, () => {
              const yy = p.y - s * 1.6 + i * s * 0.42;
              const w = s * (0.9 + Math.sin((i / 5) * Math.PI) * 0.5);
              ctx.beginPath();
              ctx.moveTo(p.x, yy);
              ctx.quadraticCurveTo(p.x + side * w * 1.1, yy - s * 0.1, p.x + side * w, yy + s * 0.45);
            }, '#9a5cff', Math.max(1, s * 0.05), '#e3d0ff');
          for (let i = 0; i < 5; i++) {
            rib(i, 1);
            rib(i, -1);
          }
          this.glowStroke(ctx, () => {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - s * 1.9);
            ctx.lineTo(p.x, p.y + s * 0.6);
          }, '#9a5cff', Math.max(1, s * 0.07), '#e3d0ff');
        }, 1.7);
        for (let i = 0; i < 70; i++) this.particle({ x: p.x + rand(-1.5, 1.5) * s, y: p.y + rand(-0.2, 0.9) * s, vy: -s * rand(1.4, 3), life: rand(0.5, 1), size: rand(0.08, 0.15) * s, size1: 0.02 * s, color: pick(['#a66bff', '#7b2cff', '#d9b8ff']), shape: 'flame', delay: rand(0, 1) });
        break;
      }

      case 'kamui':
      case 'kamui-return': {
        const p = P(d.to);
        const out = key === 'kamui';
        this.add((ctx, t, k) => {
          ctx.translate(p.x, p.y);
          ctx.rotate((out ? 1 : -1) * t * 9);
          const R = s * (out ? 0.25 + ease.out(k) * 0.85 : 1.1 - ease.out(k) * 0.85);
          ctx.globalAlpha = env(k, 0.1, 0.8);
          ctx.drawImage(this.sprite('rgba(10,0,25,0.95)', 'soft'), -R, -R, R * 2, R * 2);
          for (let i = 0; i < 3; i++) {
            ctx.rotate(TAU / 3);
            this.glowStroke(ctx, () => {
              ctx.beginPath();
              for (let j = 0; j <= 20; j++) {
                const a = (j / 20) * Math.PI * 1.3;
                const r = R * (0.08 + j * 0.045);
                ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
              }
            }, '#8a5cff', Math.max(1, s * 0.035), '#e0d4ff');
          }
        }, 0.9);
        for (let i = 0; i < 24; i++) {
          const a = rand(0, TAU);
          const R = s * rand(0.8, 1.6);
          if (out) this.particle({ x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R, target: p, pull: 5, life: 0.7, size: rand(0.04, 0.07) * s, color: pick(['#8a5cff', '#d0bcff']) });
          else this.particle({ x: p.x, y: p.y, vx: Math.cos(a) * s * 3, vy: Math.sin(a) * s * 3, drag: 4, life: 0.6, size: rand(0.05, 0.08) * s, color: pick(['#8a5cff', '#d0bcff']), shape: 'spark' });
        }
        break;
      }

      case 'clone-expire': {
        const p = P(d.to);
        for (let i = 0; i < 14; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x, y: p.y, vx: Math.cos(a) * s * 2, vy: Math.sin(a) * s * 2 - s * 0.6, drag: 3, life: 0.7, size: rand(0.2, 0.32) * s, size1: 0.48 * s, color: 'rgba(230,230,235,0.85)', shape: 'smoke', add: false });
        }
        break;
      }

      case 'gear5': {
        const p = P(d.to);
        this.impact(false);
        this.flash('#ffffff', { dur: 0.55, alpha: 0.55 });
        for (let i = 0; i < 70; i++) this.particle({ x: p.x + rand(-0.45, 0.45) * s, y: p.y + s * 0.35, vy: -s * rand(2, 4), vx: rand(-0.5, 0.5) * s, life: rand(0.45, 0.85), size: rand(0.09, 0.17) * s, size1: 0.02 * s, color: pick(['#ffffff', '#f4f7ff', '#e2ecff']), shape: 'flame', delay: rand(0, 0.5) });
        for (let i = 0; i < 16; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x, y: p.y, vx: Math.cos(a) * s * rand(1.5, 3.5), vy: Math.sin(a) * s * rand(1.5, 3.5) - s, drag: 2.6, life: rand(0.7, 1.1), size: rand(0.25, 0.4) * s, size1: 0.12 * s, color: 'rgba(255,255,255,0.95)', shape: 'smoke', add: false });
        }
        for (let i = 0; i < 3; i++) this.shock(p.x, p.y, { r1: 2 + i * 1.2, color: '#ffffff', width: 0.05, delay: i * 0.22, dur: 0.55 });
        this.shake();
        break;
      }

      case 'bankai': {
        this.vignette('rgba(30,0,10,0.95)', { dur: 1.4, alpha: 0.45 });
        for (let i = 0; i < 240; i++) {
          this.particle({ x: -s * rand(0, 3), y: rand(-0.2, 1.2) * W, vx: s * rand(7, 12), vy: rand(-1.5, 1.5) * s, life: rand(0.9, 1.5), size: rand(0.06, 0.11) * s, color: pick(['#ffb3d1', '#ff7eb6', '#ffd6e7', '#ffffff']), shape: 'petal', add: false, vr: rand(-9, 9), delay: rand(0, 0.7) });
        }
        (d.hits || []).forEach((sq, i) => {
          const p = P(sq);
          this.shock(p.x, p.y, { r1: 1.2, color: '#ff7eb6', width: 0.03, delay: 0.4 + i * 0.04 });
        });
        break;
      }

      case 'quake': {
        this.impact(true);
        this.cracks(mid.x, mid.y, { n: 14, len: 6 });
        this.cracks(mid.x + rand(-1, 1) * s, mid.y + rand(-1, 1) * s, { n: 8, len: 3, delay: 0.08 });
        this.shards(mid.x, mid.y, ['rgba(225,245,255,0.95)', 'rgba(190,225,245,0.9)'], 34, { speed: 1.4, edge: 'rgba(255,255,255,0.9)' });
        (d.hits || []).forEach(sq => {
          const p = P(sq);
          this.sparks(p.x, p.y, ['#d7f0ff', '#ffffff'], 6, 0.6);
        });
        this.shake('fx-quake', 700);
        break;
      }

      case 'iceage': {
        const p = P(d.to);
        this.flash('rgba(170,235,255,1)', { dur: 0.6, alpha: 0.35 });
        // a faceted ice crystal pointing up its local -y axis
        const crystal = (ctx, w, h) => {
          ctx.beginPath();
          ctx.moveTo(-w, 0);
          ctx.lineTo(-w * 0.55, -h * 0.72);
          ctx.lineTo(0, -h);
          ctx.lineTo(0, w * 0.2);
          ctx.closePath();
          ctx.fillStyle = 'rgba(236,252,255,0.93)';
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(0, w * 0.2);
          ctx.lineTo(0, -h);
          ctx.lineTo(w * 0.55, -h * 0.72);
          ctx.lineTo(w, 0);
          ctx.closePath();
          ctx.fillStyle = 'rgba(112,184,232,0.9)';
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(-w, 0);
          ctx.lineTo(-w * 0.55, -h * 0.72);
          ctx.lineTo(0, -h);
          ctx.lineTo(w * 0.55, -h * 0.72);
          ctx.lineTo(w, 0);
          ctx.strokeStyle = 'rgba(255,255,255,0.95)';
          ctx.lineWidth = Math.max(0.8, w * 0.12);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, w * 0.2);
          ctx.lineTo(0, -h);
          ctx.strokeStyle = 'rgba(255,255,255,0.6)';
          ctx.lineWidth = Math.max(0.6, w * 0.06);
          ctx.stroke();
        };
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const travel = Math.atan2(dy, dx);
          // clusters of crystals erupt along the file and rank, racing outward
          const clusters = [];
          for (let i = 0; i < 18; i++) {
            const dd = 0.25 + i * 0.45;
            const n = 2 + (i % 2);
            for (let j = 0; j < n; j++) {
              const side = j % 2 ? 1 : -1;
              clusters.push({ d: dd + rand(-0.1, 0.1), o: rand(-0.22, 0.22), ang: travel + side * rand(0.9, 1.5) + Math.PI / 2, w: rand(0.07, 0.12), h: rand(0.35, 0.75) * (1 - i * 0.025) });
            }
          }
          this.add((ctx, t, k) => {
            const reach = (W / s + 1) * ease.out(clamp01(k / 0.5));
            const fade = k < 0.78 ? 1 : 1 - (k - 0.78) / 0.22;
            ctx.globalAlpha = fade * 0.35;
            const band = ctx.createLinearGradient(p.x - dy * s * 0.4, p.y - dx * s * 0.4, p.x + dy * s * 0.4, p.y + dx * s * 0.4);
            band.addColorStop(0, 'rgba(200,240,255,0)');
            band.addColorStop(0.5, 'rgba(220,248,255,1)');
            band.addColorStop(1, 'rgba(200,240,255,0)');
            ctx.fillStyle = band;
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(travel);
            ctx.fillRect(0, -s * 0.4, reach * s, s * 0.8);
            ctx.restore();
            ctx.globalAlpha = fade;
            for (const c of clusters) {
              if (c.d > reach) continue;
              const g = ease.back(clamp01((reach - c.d) / 0.9));
              const cx = p.x + dx * c.d * s + dy * c.o * s;
              const cy = p.y + dy * c.d * s + dx * c.o * s;
              ctx.save();
              ctx.translate(cx, cy);
              ctx.rotate(c.ang);
              crystal(ctx, c.w * s, c.h * s * g);
              ctx.restore();
            }
          }, 1.4);
        }
        setTimeout(() => {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]])
            for (let i = 1; i < 8; i++) this.shards(p.x + dx * i * s, p.y + dy * i * s, ['rgba(225,248,255,0.95)', 'rgba(150,205,240,0.9)'], 3, { edge: '#ffffff', speed: 0.6 });
        }, 1100);
        for (let i = 0; i < 60; i++) this.particle({ x: rand(0, W), y: -s * rand(0, 1), vy: s * rand(1, 2.4), vx: rand(-0.3, 0.3) * s, life: rand(1, 1.8), size: rand(0.025, 0.05) * s, color: '#ffffff', delay: rand(0, 0.6) });
        this.shards(p.x, p.y, ['rgba(210,245,255,0.95)'], 22, { edge: '#ffffff' });
        break;
      }

      case 'chibaku': {
        const p = P(d.to);
        this.add((ctx, t, k) => {
          ctx.globalAlpha = env(k, 0.1, 0.8);
          const R = s * 0.6 * (1 + Math.sin(t * 20) * 0.04);
          ctx.drawImage(this.sprite('rgba(8,0,18,1)', 'soft'), p.x - R * 2.4, p.y - R * 2.4, R * 4.8, R * 4.8);
          this.glowStroke(ctx, () => {
            ctx.beginPath();
            ctx.arc(p.x, p.y, R * 0.8, 0, TAU);
          }, '#8a5cff', Math.max(1, s * 0.03));
        }, 1.6);
        for (let i = 0; i < 4; i++) this.shock(p.x, p.y, { r0: 4.5, r1: 0.3, color: '#b48cff', width: 0.025, delay: i * 0.2, dur: 0.6 });
        for (let i = 0; i < 80; i++) {
          const a = rand(0, TAU);
          const R = rand(2.5, 5) * s;
          this.particle({ x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R, target: p, pull: 2.6, life: 1.2, size: rand(0.06, 0.12) * s, color: pick(['#6e5a4b', '#8a7462', '#4a3d33']), shape: 'rock', add: false, vr: rand(-6, 6), pts: [[-1, -0.4], [-0.2, -1], [0.9, -0.5], [1, 0.5], [-0.3, 0.9]], edge: '#2b211b', delay: rand(0, 0.5) });
        }
        break;
      }

      case 'deathnote': {
        const p = P(d.to);
        this.add((ctx, t, k) => {
          // a name written in ink, then crossed out
          ctx.globalAlpha = k < 0.8 ? 1 : 1 - (k - 0.8) / 0.2;
          ctx.strokeStyle = '#050505';
          ctx.lineWidth = s * 0.04;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          const n = Math.floor(48 * clamp01(k / 0.6));
          for (let i = 0; i <= n; i++) {
            const u = i / 48;
            const x = p.x - s * 0.46 + u * s * 0.92;
            const y = p.y - s * 0.05 + Math.sin(u * 34) * s * 0.13 * (0.6 + 0.4 * Math.sin(u * 7)) + Math.cos(u * 11) * s * 0.04;
            i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          }
          ctx.stroke();
          if (k > 0.6) {
            const c = clamp01((k - 0.6) / 0.15);
            ctx.lineWidth = s * 0.05;
            ctx.beginPath();
            ctx.moveTo(p.x - s * 0.48, p.y + s * 0.02);
            ctx.lineTo(p.x - s * 0.48 + s * 0.96 * c, p.y - s * 0.08);
            ctx.stroke();
          }
        }, 1.2);
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.max(0, Math.sin(k * Math.PI * 4)) * 0.8;
          ctx.drawImage(this.sprite('#ff0033'), p.x - s * 0.7, p.y - s * 0.7, s * 1.4, s * 1.4);
        }, 0.6, 0.75);
        for (let i = 0; i < 26; i++) this.particle({ x: p.x + rand(-0.3, 0.3) * s, y: p.y, vy: -s * rand(0.4, 1.3), vx: rand(-0.5, 0.5) * s, life: rand(0.8, 1.3), size: rand(0.03, 0.06) * s, color: 'rgba(60,60,60,0.9)', shape: 'shard', add: false, vr: rand(-5, 5), delay: 0.95 });
        break;
      }

      case 'sharingan': {
        const p = P(d.to);
        this.vignette('rgba(110,0,10,0.95)', { dur: 1.6, alpha: 0.6 });
        this.sharingan(p.x, p.y, { dur: 1.5, r: 0.62 });
        this.shock(p.x, p.y, { r1: 2.6, color: '#e0001b', width: 0.04, delay: 0.9 });
        break;
      }

      case 'ger': {
        this.invertWave(kingP);
        this.add((ctx, t, k) => {
          ctx.translate(kingP.x, kingP.y);
          ctx.rotate(-t * 4);
          ctx.globalAlpha = env(k, 0.1, 0.8);
          for (let i = 0; i < 3; i++) {
            ctx.rotate(TAU / 3);
            this.glowStroke(ctx, () => {
              ctx.beginPath();
              ctx.arc(0, 0, s * 1.6, 0, Math.PI * 0.5);
            }, '#ffd23d', Math.max(1, s * 0.05));
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.fillStyle = '#ffe48a';
            ctx.beginPath();
            ctx.moveTo(0, s * 1.6);
            ctx.lineTo(-s * 0.28, s * 1.35);
            ctx.lineTo(s * 0.12, s * 1.9);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }
        }, 1.4);
        (d.undone || []).forEach(sq => this.shock(P(sq).x, P(sq).y, { r1: 1.4, color: '#ffd23d', width: 0.03, delay: 0.4 }));
        break;
      }

      case 'conqueror': {
        this.impact(true);
        this.vignette('rgba(0,0,0,0.98)', { dur: 1.2, alpha: 0.85 });
        for (let i = 0; i < 3; i++) this.shock(kingP.x, kingP.y, { r0: 0.3, r1: 12, color: '#ff2a3a', width: 0.03, delay: i * 0.12, dur: 0.8 });
        (d.freezeSq || []).slice(0, 8).forEach((sq, i) => {
          const p = P(sq);
          this.bolt(kingP.x, kingP.y, p.x, p.y, { style: 'dark', width: 0.035, dur: 0.45, delay: 0.08 + i * 0.03, branches: 0, rough: 0.05 });
        });
        this.shake('fx-quake', 700);
        break;
      }

      case 'purple': {
        const a = P(d.from);
        const b = P(d.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
        const red = { x: a.x + Math.cos(ang) * s * 1.3, y: a.y + Math.sin(ang) * s * 1.3 };
        const blue = { x: a.x - Math.cos(ang) * s * 1.3, y: a.y - Math.sin(ang) * s * 1.3 };
        this.orb(a.x, a.y, { r: 0.3, color: '#ff2a4a', from: red, dur: 0.6, grow: 0.3, crackle: '#ffb0bc' });
        this.orb(a.x, a.y, { r: 0.3, color: '#2a6bff', from: blue, dur: 0.6, grow: 0.3, crackle: '#b0c8ff' });
        this.orb(a.x, a.y, { r: 0.55, color: '#b04dff', dur: 0.7, delay: 0.5, grow: 0.3, crackle: '#e9c8ff' });
        setTimeout(() => this.impact(true), 700);
        this.beam(a.x, a.y, b.x, b.y, { colors: ['#5a1fd6', '#c24dff', '#ffffff'], width: 1.15, dur: 1, delay: 0.72 });
        setTimeout(() => {
          (d.removed || []).forEach(sq => {
            const p = P(sq);
            this.starburst(p.x, p.y, { r: 0.8, color: '#c24dff', points: 9, dur: 0.3 });
            this.sparks(p.x, p.y, ['#c24dff', '#ff3d6e', '#4d7bff', '#ffffff'], 14, 1.2);
          });
          this.shake('fx-quake', 700);
        }, 840);
        break;
      }

      case 'spiritbomb': {
        const p = P(d.to);
        const top = { x: p.x, y: p.y - s * 1.7 };
        for (let i = 0; i < 150; i++) this.particle({ x: rand(0, W), y: rand(0, W), target: top, pull: 1.7, life: 1.5, size: rand(0.03, 0.06) * s, color: pick(['#ffffff', '#9fd6ff', '#cfeaff']), delay: rand(0, 0.6), fadeIn: true });
        this.orb(top.x, top.y, { r: 0.75, color: '#7fc4ff', dur: 1.8, delay: 0.3, grow: 0.6, crackle: '#ffffff' });
        break;
      }

      case 'spiritbomb-hit': {
        const p = P(d.to);
        this.orb(p.x, p.y, { r: 1.1, color: '#7fc4ff', from: { x: p.x, y: p.y - s * 1.8 }, dur: 0.6, grow: 0.1, crackle: '#ffffff' });
        setTimeout(() => {
          this.impact(true);
          this.flash('#dff2ff', { dur: 0.8, alpha: 0.9 });
          this.starburst(p.x, p.y, { r: 2.4, color: '#9fd6ff', points: 14, dur: 0.45 });
          this.shock(p.x, p.y, { r1: 5, color: '#bfe6ff', width: 0.07 });
          this.sparks(p.x, p.y, ['#ffffff', '#9fd6ff', '#5aaaff'], 50, 2);
          this.shake('fx-quake', 800);
        }, 420);
        break;
      }

      case 'ultra': {
        this.flash('#e8f4ff', { dur: 0.7, alpha: 0.4 });
        (d.own || d.area || []).forEach(sq => {
          const p = P(sq);
          for (let i = 0; i < 9; i++) this.particle({ x: p.x + rand(-0.32, 0.32) * s, y: p.y + s * 0.32, vy: -s * rand(1.4, 2.8), life: rand(0.45, 0.9), size: rand(0.07, 0.13) * s, size1: 0.02 * s, color: pick(['#ffffff', '#cfe6ff', '#9ec9ff']), shape: 'flame', delay: rand(0, 0.6) });
        });
        this.shock(kingP.x, kingP.y, { r1: 12, color: '#cfe6ff', width: 0.025, dur: 1 });
        break;
      }

      case 'rumbling': {
        const dir = d.color === 'w' ? -1 : 1;
        const startY = dir < 0 ? W + s : -s;
        this.impact(false);
        for (let i = 0; i < 170; i++) {
          this.particle({ x: rand(-0.5, 8.5) * s, y: startY + rand(-1, 1) * s, vy: dir * s * rand(5, 9), vx: rand(-0.6, 0.6) * s, life: rand(1, 1.5), size: rand(0.4, 0.9) * s, size1: 1.2 * s, color: pick(['rgba(140,110,80,0.5)', 'rgba(110,90,70,0.45)', 'rgba(235,235,235,0.45)']), shape: 'smoke', add: false, delay: rand(0, 0.6) });
        }
        (d.removed || []).forEach((sq, i) => {
          const p = P(sq);
          this.starburst(p.x, p.y, { r: 0.6, color: '#ffb36a', points: 8, dur: 0.25, delay: 0.5 + i * 0.05 });
          this.shards(p.x, p.y, ['#6e5a4b', '#8a7462'], 6, { delay: 0.5 + i * 0.05, gravity: true });
        });
        this.shake('fx-quake', 1100);
        setTimeout(() => this.shake('fx-quake', 700), 500);
        break;
      }

      case 'shrine': {
        const p = P(d.to);
        this.impact(true);
        this.add((ctx, t, k) => {
          ctx.globalAlpha = env(k, 0.08, 0.8) * 0.45;
          ctx.fillStyle = '#2a0000';
          ctx.fillRect(p.x - s * 2.5, p.y - s * 2.5, s * 5, s * 5);
        }, 1.8);
        this.vignette('rgba(70,0,0,0.98)', { dur: 1.8, alpha: 0.65 });
        // Dismantle: a storm of fine, near-straight cuts that leave thin scars in the air
        const cut = (x, y, len, ang, delay) => {
          this.slash(x, y, { len, ang, bend: rand(0.03, 0.1), color: pick(['#ff2a2a', '#ff4a3a']), width: rand(0.04, 0.07), delay, dur: 0.22 });
          const L = (len * s) / 2;
          this.add((ctx, t, k) => {
            ctx.globalAlpha = (1 - k) * 0.8;
            ctx.strokeStyle = '#ffd8d8';
            ctx.lineWidth = Math.max(0.7, s * 0.012);
            ctx.beginPath();
            ctx.moveTo(x - Math.cos(ang) * L, y - Math.sin(ang) * L);
            ctx.lineTo(x + Math.cos(ang) * L, y + Math.sin(ang) * L);
            ctx.stroke();
          }, 0.7, delay + 0.08);
        };
        for (let i = 0; i < 64; i++) cut(p.x + rand(-2.3, 2.3) * s, p.y + rand(-2.3, 2.3) * s, rand(1, 2.4), rand(0, TAU), rand(0, 1.2));
        // Cleave: a few huge cuts through the whole area
        for (let i = 0; i < 4; i++) this.slash(p.x, p.y, { len: 5.4, ang: rand(0, TAU), bend: 0.08, color: '#ff1a1a', width: 0.14, delay: 0.25 + i * 0.24, dur: 0.36 });
        (d.removed || []).forEach(sq => {
          const q = P(sq);
          const delay = rand(0.3, 1);
          this.sparks(q.x, q.y, ['#ff2a2a', '#ffffff'], 12, 1, { delay });
          this.shards(q.x, q.y, ['rgba(40,0,0,0.9)', 'rgba(120,10,10,0.9)'], 5, { delay, gravity: true });
        });
        this.shake('fx-quake', 900);
        setTimeout(() => this.shake('fx-quake', 600), 700);
        break;
      }

      case 'sandevistan': {
        if (d.pieceCls) this.pieceImg(d.pieceCls);
        this.sandyBurst(d.to);
        break;
      }

      case 'rasengan': {
        this.holdVictims(d.victims, 560);
        const p = P(d.to);
        // a spinning sphere of chakra grinds into the target
        this.add((ctx, t, k) => {
          const R = s * 0.42 * ease.back(clamp01(k / 0.35)) * (k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1);
          if (R <= 1) return;
          ctx.globalCompositeOperation = 'lighter';
          ctx.drawImage(this.sprite('#4fb6ff'), p.x - R * 2.6, p.y - R * 2.6, R * 5.2, R * 5.2);
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R);
          g.addColorStop(0, '#ffffff');
          g.addColorStop(0.5, '#a8e0ff');
          g.addColorStop(1, 'rgba(60,150,255,0.15)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, R, 0, TAU);
          ctx.fill();
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(t * 28);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1, R * 0.08);
          for (let i = 0; i < 5; i++) {
            ctx.rotate(TAU / 5);
            ctx.beginPath();
            ctx.arc(R * 0.3, 0, R * 0.62, -1.2, 0.9);
            ctx.stroke();
          }
          ctx.restore();
          if (Math.random() < 0.7) {
            const a = rand(0, TAU);
            this.particle({ x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R, vx: -Math.sin(a) * s * 4, vy: Math.cos(a) * s * 4, drag: 4, life: 0.3, size: 0.05 * s, color: pick(['#ffffff', '#9fd6ff']), shape: 'spark' });
          }
        }, 0.75);
        setTimeout(() => {
          this.impact(true);
          this.starburst(p.x, p.y, { r: 1.3, color: '#7fc4ff', points: 12, dur: 0.32 });
          this.shock(p.x, p.y, { r1: 2.4, color: '#bfe6ff', width: 0.05 });
          this.shock(p.x, p.y, { r1: 1.4, color: '#ffffff', width: 0.03, delay: 0.06 });
          this.sparks(p.x, p.y, ['#ffffff', '#7fc4ff', '#3d8bff'], 30, 1.4);
          (d.moved || []).forEach(([, to]) => {
            const q = P(to);
            this.shock(q.x, q.y, { r1: 0.9, color: '#9fd6ff', width: 0.025 });
          });
          this.shake();
        }, 560);
        break;
      }

      case 'thunderclap': {
        const a = P(d.from);
        const b = P(d.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        this.shock(a.x, a.y, { r1: 1.1, color: '#ffd23d', width: 0.03 });
        this.add((ctx, t, k) => {
          ctx.globalAlpha = k < 0.3 ? 1 : 1 - (k - 0.3) / 0.7;
          this.glowStroke(ctx, () => {
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
          }, '#ffd23d', Math.max(1, s * 0.09 * (1 - k * 0.7)));
        }, 0.5, 0.12);
        for (let i = 0; i < 3; i++) this.bolt(a.x, a.y, b.x, b.y, { color: '#ffe14d', width: 0.04, dur: 0.45, delay: 0.12 + i * 0.05, rough: 0.16, branches: 3 });
        this.speedLines(b.x, b.y, { dur: 0.35, color: 'rgba(255,240,170,0.8)', n: 40, inner: 1, delay: 0.12 });
        setTimeout(() => {
          this.impact(true);
          this.flash('#fff3b0', { dur: 0.3, alpha: 0.45 });
          this.slash(b.x, b.y, { len: 2.4, ang: ang + Math.PI / 2, bend: 0.12, color: '#ffd23d', width: 0.12, dur: 0.35 });
          this.sparks(b.x, b.y, ['#ffe14d', '#ffffff'], 22, 1.3, { dir: ang, spread: 0.9 });
          this.shake();
        }, 170);
        break;
      }

      case 'shinra': {
        const p = kingP;
        this.impact(true);
        this.flash('#ffffff', { dur: 0.5, alpha: 0.75 });
        this.add((ctx, t, k) => {
          // a bubble of pure force expands from the king
          const R = s * 2.6 * ease.expo(clamp01(k / 0.4));
          ctx.globalAlpha = (1 - k) * 0.6;
          const g = ctx.createRadialGradient(p.x, p.y, R * 0.6, p.x, p.y, Math.max(1, R));
          g.addColorStop(0, 'rgba(255,255,255,0)');
          g.addColorStop(0.85, 'rgba(255,236,210,0.35)');
          g.addColorStop(1, 'rgba(255,255,255,0.9)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(1, R), 0, TAU);
          ctx.fill();
        }, 0.8);
        for (let i = 0; i < 4; i++) this.shock(p.x, p.y, { r0: 0.4, r1: 4 + i * 2.5, color: i % 2 ? '#ffd9b0' : '#ffffff', width: 0.05 - i * 0.008, delay: i * 0.07, dur: 0.7 });
        for (let i = 0; i < 40; i++) {
          const a = rand(0, TAU);
          this.particle({ x: p.x + Math.cos(a) * s * 0.6, y: p.y + Math.sin(a) * s * 0.6, vx: Math.cos(a) * s * rand(6, 11), vy: Math.sin(a) * s * rand(6, 11), drag: 2.5, life: rand(0.5, 0.9), size: rand(0.06, 0.13) * s, color: pick(['#8a7462', '#6e5a4b', '#c9b49a']), shape: 'rock', add: false, vr: rand(-10, 10), pts: [[-1, -0.4], [-0.2, -1], [0.9, -0.5], [1, 0.5], [-0.3, 0.9]] });
        }
        (d.moved || []).forEach(([from, to]) => {
          const q = P(to);
          const f = P(from);
          this.sparks(q.x, q.y, ['#ffffff', '#ffd9b0'], 6, 0.6, { dir: Math.atan2(q.y - f.y, q.x - f.x), spread: 0.5 });
        });
        this.shake('fx-quake', 800);
        break;
      }

      case 'jajanken': {
        this.holdVictims(d.victims, 820);
        const a = P(d.from);
        const b = P(d.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        // "First comes rock…": aura gathers into the fist
        for (let i = 0; i < 50; i++) {
          const an = rand(0, TAU);
          const R = s * rand(1.2, 2.4);
          this.particle({ x: a.x + Math.cos(an) * R, y: a.y + Math.sin(an) * R, target: a, pull: 4, life: 0.6, size: rand(0.04, 0.08) * s, color: pick(['#ffe14d', '#ffd25a', '#ffffff']), delay: rand(0, 0.35) });
        }
        this.add((ctx, t, k) => {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = env(k, 0.2, 0.8);
          const R = s * (0.5 + k * 0.4);
          ctx.drawImage(this.sprite('#ffd25a'), a.x - R, a.y - R, R * 2, R * 2);
        }, 0.65);
        // ROCK! a giant golden fist
        this.add((ctx, t, k) => {
          const e = ease.expo(clamp01(k / 0.45));
          const x = a.x + (b.x - a.x) * e;
          const y = a.y + (b.y - a.y) * e;
          ctx.globalAlpha = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
          ctx.globalCompositeOperation = 'lighter';
          ctx.drawImage(this.sprite('#ffd25a'), x - s * 1.1, y - s * 1.1, s * 2.2, s * 2.2);
          ctx.globalCompositeOperation = 'source-over';
          this.fist(ctx, x, y, s * 0.95, ang, '#ffd25a');
        }, 0.5, 0.6);
        this.speedLines(b.x, b.y, { dur: 0.4, color: 'rgba(255,230,150,0.85)', n: 44, inner: 1.1, delay: 0.6 });
        setTimeout(() => {
          this.impact(true);
          this.starburst(b.x, b.y, { r: 1.6, color: '#ffd25a', points: 12, dur: 0.38 });
          this.shock(b.x, b.y, { r1: 2.8, color: '#ffe48a', width: 0.06 });
          this.sparks(b.x, b.y, ['#ffe14d', '#ffffff', '#ffb01f'], 34, 1.6);
          this.shake('fx-quake', 700);
        }, 820);
        break;
      }

      case 'tsukuyomi': {
        this.cocoonT0 = this.time;
        // God Tree roots creep from the edge of the board to every victim, then wrap them
        (d.freezeSq || []).forEach((sq, i) => {
          const p = P(sq);
          const edges = [[p.x, -s * 0.3], [p.x, W + s * 0.3], [-s * 0.3, p.y], [W + s * 0.3, p.y]];
          const [ex, ey] = edges.sort((m, n) => Math.hypot(m[0] - p.x, m[1] - p.y) - Math.hypot(n[0] - p.x, n[1] - p.y))[0];
          const cx = (ex + p.x) / 2 + rand(-1, 1) * s;
          const cy = (ey + p.y) / 2 + rand(-1, 1) * s;
          this.add((ctx, t, k) => {
            const g = ease.out(clamp01(k / 0.45));
            const fade = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
            const N = 20;
            const n = Math.max(1, Math.round(N * g));
            ctx.globalAlpha = fade;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            const path = () => {
              ctx.beginPath();
              for (let j = 0; j <= n; j++) {
                const u = j / N;
                const qx = (1 - u) * (1 - u) * ex + 2 * (1 - u) * u * cx + u * u * p.x;
                const qy = (1 - u) * (1 - u) * ey + 2 * (1 - u) * u * cy + u * u * p.y;
                j ? ctx.lineTo(qx, qy) : ctx.moveTo(qx, qy);
              }
            };
            ctx.strokeStyle = '#4e4033';
            ctx.lineWidth = s * 0.12;
            path();
            ctx.stroke();
            ctx.strokeStyle = '#8a7660';
            ctx.lineWidth = s * 0.04;
            path();
            ctx.stroke();
          }, 2, 0.15 + i * 0.03);
        });
        this.add((ctx, t, k) => {
          const a = env(k, 0.2, 0.8);
          ctx.globalAlpha = a * 0.55;
          ctx.fillStyle = '#4a000c';
          ctx.fillRect(0, 0, W, W);
          const mx = W / 2;
          const my = W * 0.32 - ease.out(clamp01(k / 0.5)) * s * 0.6;
          const R = W * 0.26;
          ctx.globalAlpha = a * 0.94;
          ctx.globalCompositeOperation = 'lighter';
          ctx.drawImage(this.sprite('#ff1030'), mx - R * 1.9, my - R * 1.9, R * 3.8, R * 3.8);
          ctx.globalCompositeOperation = 'source-over';
          const g = ctx.createRadialGradient(mx - R * 0.3, my - R * 0.3, 0, mx, my, R);
          g.addColorStop(0, '#ff5a6a');
          g.addColorStop(1, '#a8001a');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(mx, my, R, 0, TAU);
          ctx.fill();
          // Rinne Sharingan: ripple rings and nine tomoe, three on each of the inner rings
          ctx.strokeStyle = 'rgba(40,0,6,0.85)';
          ctx.lineWidth = Math.max(1, s * 0.035);
          for (const rr of [0.16, 0.38, 0.6, 0.82]) {
            ctx.beginPath();
            ctx.arc(mx, my, R * rr, 0, TAU);
            ctx.stroke();
          }
          ctx.fillStyle = 'rgba(30,0,4,0.95)';
          ctx.beginPath();
          ctx.arc(mx, my, R * 0.07, 0, TAU);
          ctx.fill();
          [0.38, 0.6, 0.82].forEach((rr, ring) => {
            for (let j = 0; j < 3; j++) {
              ctx.save();
              ctx.translate(mx, my);
              ctx.rotate((j / 3) * TAU + ring * (Math.PI / 3) + t * 0.6);
              ctx.translate(0, -R * rr);
              this.tomoe(ctx, R * 0.05);
              ctx.restore();
            }
          });
        }, 2.2);
        for (let i = 0; i < 4; i++) this.shock(W / 2, W * 0.32, { r0: 1, r1: 10, color: '#ff4a5a', width: 0.025, delay: 0.3 + i * 0.22, dur: 1 });
        break;
      }

    }
  }
}
