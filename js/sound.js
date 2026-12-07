// Small synthesized sound effects (no audio files needed).
let ctx = null;
let enabled = true;

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function knock(t, freq, gain, len) {
  const a = audio();
  if (!a) return;
  const buf = a.createBuffer(1, Math.floor(a.sampleRate * len), a.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 4);
  const src = a.createBufferSource();
  src.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 1.4;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(a.destination);
  src.start(a.currentTime + t);
}

function tone(t, freq, len, type = 'sine', gain = 0.12) {
  const a = audio();
  if (!a) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  const start = a.currentTime + t;
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, start + len);
  o.connect(g).connect(a.destination);
  o.start(start);
  o.stop(start + len + 0.05);
}

export const sound = {
  setEnabled(v) {
    enabled = v;
  },
  get enabled() {
    return enabled;
  },
  unlock() {
    if (enabled) audio();
  },
  move() {
    if (enabled) knock(0, 900, 1.6, 0.07);
  },
  capture() {
    if (!enabled) return;
    knock(0, 700, 2.2, 0.09);
    knock(0.045, 1300, 1.2, 0.06);
  },
  check() {
    if (!enabled) return;
    knock(0, 900, 1.6, 0.07);
    tone(0.02, 880, 0.18, 'triangle', 0.08);
  },
  good() {
    if (!enabled) return;
    tone(0, 660, 0.14, 'sine', 0.1);
    tone(0.09, 990, 0.2, 'sine', 0.1);
  },
  bad() {
    if (enabled) tone(0, 180, 0.25, 'sawtooth', 0.06);
  },
  power(key) {
    if (!enabled) return;
    const a = audio();
    if (!a) return;
    const kind =
      ['timestop', 'heaven', 'rewind', 'ger'].includes(key) ? 'time'
      : ['purple', 'iceage', 'teleport', 'spiritbomb'].includes(key) ? 'beam'
      : ['shrine'].includes(key) ? 'slash'
      : ['ora', 'rocket', 'blackflash', 'quake', 'rumbling', 'saiyan', 'gear5', 'conqueror'].includes(key) ? 'impact'
      : 'magic';
    const t = a.currentTime;
    const sweep = (f0, f1, dur, type = 'sawtooth', gain = 0.08, at = 0) => {
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t + at);
      o.frequency.exponentialRampToValueAtTime(f1, t + at + dur);
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(gain, t + at + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
      o.connect(g).connect(a.destination);
      o.start(t + at);
      o.stop(t + at + dur + 0.05);
    };
    if (kind === 'time') {
      for (let i = 0; i < 6; i++) knock(i * 0.11, 2400, 1.2, 0.03);
      sweep(1200, 70, 0.9, 'triangle', 0.1, 0.05);
    } else if (kind === 'beam') {
      sweep(200, 1800, 0.45, 'sawtooth', 0.06);
      knock(0.42, 500, 3.5, 0.35);
      sweep(900, 120, 0.5, 'square', 0.04, 0.42);
    } else if (kind === 'slash') {
      for (let i = 0; i < 9; i++) knock(i * 0.09, 3000 + Math.random() * 2000, 1.6, 0.06);
      knock(0.85, 140, 3, 0.3);
    } else if (kind === 'impact') {
      sweep(160, 1100, 0.3, 'sawtooth', 0.07);
      knock(0.3, 300, 3, 0.18);
      knock(0.34, 110, 3.4, 0.3);
    } else {
      [880, 1175, 1480, 1975].forEach((f, i) => tone(i * 0.06, f, 0.5, 'sine', 0.05));
      sweep(400, 1600, 0.6, 'triangle', 0.03);
    }
  },
  done() {
    if (!enabled) return;
    [523, 659, 784, 1047].forEach((f, i) => tone(i * 0.09, f, 0.25, 'sine', 0.09));
  },
};
