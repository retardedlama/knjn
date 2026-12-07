// Visual effects drawn over the board (no text): particles, shockwave rings,
// beams, a domain sphere, lightning, an inversion wave, light pillars, smoke
// and a spinning eye. Everything is plain DOM + CSS animation, removed after.

const rand = (a, b) => a + Math.random() * (b - a);

export class BoardFx {
  constructor(layer, board, orientation) {
    this.layer = layer;
    this.board = board;
    this.orientation = orientation; // () => 'white' | 'black'
  }

  geom() {
    const b = this.board.getBoundingClientRect();
    const l = this.layer.getBoundingClientRect();
    return { s: b.width / 8, w: b.width, ox: b.left - l.left, oy: b.top - l.top };
  }

  center(sq) {
    const { s, ox, oy } = this.geom();
    const x = sq.charCodeAt(0) - 97;
    const y = Number(sq[1]);
    const white = this.orientation() === 'white';
    return { x: ox + ((white ? x : 7 - x) + 0.5) * s, y: oy + ((white ? 8 - y : y - 1) + 0.5) * s, s };
  }

  add(cls, x, y, vars = {}, life = 1400, html = '') {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) life = Math.min(life, 400);
    const d = document.createElement('div');
    d.className = 'fx ' + cls;
    d.style.left = x + 'px';
    d.style.top = y + 'px';
    for (const [k, v] of Object.entries(vars)) d.style.setProperty(k, v);
    if (html) d.innerHTML = html;
    this.layer.appendChild(d);
    setTimeout(() => d.remove(), life);
    return d;
  }

  burst(sq, colors, n = 16, spread = 1.4, delay = 0) {
    const { x, y, s } = this.center(sq);
    const list = Array.isArray(colors) ? colors : [colors];
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const r = rand(0.4, 1) * s * spread;
      this.add('fx-p', x, y, {
        '--dx': Math.cos(a) * r + 'px',
        '--dy': Math.sin(a) * r + 'px',
        '--sz': rand(0.07, 0.16) * s + 'px',
        '--c': list[i % list.length],
        '--t': rand(0.5, 0.9) + 's',
        '--d': delay + rand(0, 0.08) + 's',
      }, 1300 + delay * 1000);
    }
  }

  ring(sq, color, scale = 2.4, delay = 0, width = 4) {
    const { x, y, s } = this.center(sq);
    this.add('fx-ring', x, y, { '--c': color, '--sz': s + 'px', '--k': scale, '--d': delay + 's', '--bw': width + 'px' }, 1000 + delay * 1000);
  }

  glow(sq, color, delay = 0) {
    const { x, y, s } = this.center(sq);
    this.add('fx-glow', x, y, { '--c': color, '--sz': s * 1.15 + 'px', '--d': delay + 's' }, 1100 + delay * 1000);
  }

  // rapid flurry of impacts (Ora Ora)
  flurry(squares, colors) {
    let t = 0;
    for (let i = 0; i < 9; i++) {
      for (const sq of squares) {
        setTimeout(() => {
          const { x, y, s } = this.center(sq);
          this.add('fx-hit', x + rand(-0.3, 0.3) * s, y + rand(-0.3, 0.3) * s, { '--c': colors[i % colors.length], '--sz': s * rand(0.35, 0.6) + 'px' }, 400);
        }, t);
      }
      t += 55;
    }
    setTimeout(() => squares.forEach(sq => this.burst(sq, colors, 12, 1.2)), t);
  }

  // line from one square to another (or to the board edge)
  beam(fromSq, toSq, cls = 'fx-beam-purple', thickness = 0.42) {
    const a = this.center(fromSq);
    const b = this.center(toSq);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) + a.s * 0.6;
    const ang = Math.atan2(dy, dx);
    this.add(cls, a.x, a.y, { '--len': len + 'px', '--a': ang + 'rad', '--h': a.s * thickness + 'px' }, 1300);
  }

  sphere(sq) {
    const { x, y } = this.center(sq);
    const { w } = this.geom();
    this.add('fx-sphere', x, y, { '--sz': w * 2.2 + 'px' }, 1700);
  }

  pillar(sq, color) {
    const { x, y, s } = this.center(sq);
    this.add('fx-pillar', x, y, { '--c': color, '--w': s * 0.9 + 'px', '--hh': s * 9 + 'px' }, 1500);
  }

  smoke(sq) {
    const { x, y, s } = this.center(sq);
    for (let i = 0; i < 12; i++) {
      const a = rand(0, Math.PI * 2);
      this.add('fx-smoke', x, y, { '--dx': Math.cos(a) * s * rand(0.3, 0.8) + 'px', '--dy': Math.sin(a) * s * rand(0.3, 0.8) - s * 0.3 + 'px', '--sz': s * rand(0.4, 0.75) + 'px' }, 1300);
    }
  }

  eye(sq) {
    const { x, y, s } = this.center(sq);
    const tomoe = [0, 120, 240]
      .map(r => `<g transform="rotate(${r} 50 50)"><circle cx="50" cy="24" r="7" fill="#111"/><path d="M50 17c9 2 12 10 8 16" stroke="#111" stroke-width="5" fill="none" stroke-linecap="round"/></g>`)
      .join('');
    const svg = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#c4001b" stroke="#111" stroke-width="5"/><circle cx="50" cy="50" r="28" fill="none" stroke="#5a000c" stroke-width="2"/>${tomoe}<circle cx="50" cy="50" r="9" fill="#111"/></svg>`;
    this.add('fx-eye', x, y, { '--sz': s * 1.6 + 'px' }, 1500, svg);
  }

  spiral(sq, color) {
    const { x, y, s } = this.center(sq);
    this.add('fx-spiral', x, y, { '--c': color, '--sz': s * 1.5 + 'px' }, 1300);
  }

  // whole-board layers
  screen(cls, vars = {}, life = 1300, html = '') {
    const { ox, oy, w } = this.geom();
    const d = this.add('fx-screen ' + cls, ox, oy, { '--bw': w + 'px', ...vars }, life, html);
    return d;
  }

  invertWave(sq) {
    const c = sq ? this.center(sq) : null;
    const { ox, oy, w } = this.geom();
    this.screen('fx-invert', { '--x': c ? c.x - ox + 'px' : w / 2 + 'px', '--y': c ? c.y - oy + 'px' : w / 2 + 'px' }, 1300);
  }

  lightning() {
    const { w } = this.geom();
    let paths = '';
    for (let i = 0; i < 6; i++) {
      let x = rand(0, w);
      let y = 0;
      let d = `M${x.toFixed(0)} 0`;
      while (y < w) {
        x += rand(-w * 0.08, w * 0.08);
        y += rand(w * 0.05, w * 0.12);
        d += ` L${x.toFixed(0)} ${y.toFixed(0)}`;
      }
      paths += `<path d="${d}" style="animation-delay:${(i * 0.07).toFixed(2)}s"/>`;
    }
    this.screen('fx-lightning', {}, 1100, `<svg viewBox="0 0 ${w} ${w}" width="${w}" height="${w}">${paths}</svg>`);
  }

  clock() {
    const { w } = this.geom();
    const svg = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="none" stroke="rgba(255,220,160,.9)" stroke-width="3"/><line class="hand" x1="50" y1="50" x2="50" y2="14" stroke="rgba(255,220,160,.95)" stroke-width="4" stroke-linecap="round"/><line class="hand2" x1="50" y1="50" x2="72" y2="50" stroke="rgba(255,220,160,.8)" stroke-width="3" stroke-linecap="round"/></svg>`;
    this.screen('fx-rewind', { '--cs': w * 0.55 + 'px' }, 1400, svg);
  }
}
