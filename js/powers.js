// "Illegal" mode: rule-breaking powers inspired by anime fights. Every power
// has its own mechanic (extra turn, knockback, rewind, flight, shield,
// promotion, swap, demotion, freeze, erase, teleport, revive, clone, mind
// control). Board changes are always turned back into a valid chess position
// (both kings stay, no pawns on the back ranks, castling rights recomputed,
// the player who used the power is never left in check) so Stockfish can
// keep playing. Freeze and shield are enforced by limiting Stockfish's
// candidate moves (UCI "searchmoves").
//
// Fan tribute: technique names reference JoJo's Bizarre Adventure, One Piece,
// Jujutsu Kaisen, Dragon Ball and Naruto. Not affiliated with their creators.
import { Chess } from '../vendor/chessjs/chess.js';

const FILES = 'abcdefgh';
const other = c => (c === 'w' ? 'b' : 'w');
const fx = sq => FILES.indexOf(sq[0]);
const ry = sq => Number(sq[1]);
const sqAt = (x, y) => (x >= 0 && x < 8 && y >= 1 && y <= 8 ? FILES[x] + y : null);
const ALL = [];
for (let y = 1; y <= 8; y++) for (let x = 0; x < 8; x++) ALL.push(FILES[x] + y);
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const around = (sq, r = 1) => {
  const out = [];
  for (let dx = -r; dx <= r; dx++)
    for (let dy = -r; dy <= r; dy++)
      if (dx || dy) {
        const s = sqAt(fx(sq) + dx, ry(sq) + dy);
        if (s) out.push(s);
      }
  return out;
};
const backRank = color => (color === 'w' ? 1 : 8);
const promoRank = color => (color === 'w' ? 8 : 1);

export const SERIES = {
  jojo: { name: 'JoJo', color: '#e0a321' },
  op: { name: 'One Piece', color: '#e2483d' },
  jjk: { name: 'Jujutsu Kaisen', color: '#7b5cff' },
  db: { name: 'Dragon Ball', color: '#ff8a1f' },
  naruto: { name: 'Naruto', color: '#f06d2f' },
};

// steps: what the player picks, in order ([] = activates at once).
// free: doesn't use up your turn.
export const POWERS = [
  { key: 'timestop', name: 'Time Stop', series: 'jojo', cost: 6, once: true, steps: [], free: true,
    desc: 'Freeze time: make two moves in a row. Giving check ends it early.' },
  { key: 'ora', name: 'Ora Ora Rush', series: 'jojo', cost: 3, steps: ['own'],
    desc: 'Pick one of your pieces: every enemy piece next to it is punched one square back. Knocked off the board = gone.' },
  { key: 'rewind', name: 'Bites the Dust', series: 'jojo', cost: 4, steps: [], free: true,
    desc: 'Rewind time one round: your last move and Stockfish’s reply are undone.' },
  { key: 'rocket', name: 'Gum-Gum Rocket', series: 'op', cost: 4, steps: ['own', 'flight'],
    desc: 'Launch one of your pieces any distance in a straight line, flying over everything, onto an empty square or an enemy piece.' },
  { key: 'haki', name: 'Armament Haki', series: 'op', cost: 3, steps: ['own'], free: true,
    desc: 'Harden one of your pieces: it can’t be captured for 3 turns. Doesn’t use your turn.' },
  { key: 'gear5', name: 'Gear 5', series: 'op', cost: 7, once: true, steps: ['own'],
    desc: 'Pick one of your pawns: it awakens into a queen right where it stands.' },
  { key: 'boogie', name: 'Boogie Woogie', series: 'jjk', cost: 4, steps: ['any', 'any2'],
    desc: 'Clap: swap the places of any two pieces on the board (not kings), yours or the enemy’s.' },
  { key: 'transfig', name: 'Idle Transfiguration', series: 'jjk', cost: 5, steps: ['enemy'],
    desc: 'Reshape an enemy piece into a pawn (a knight if it stands on the back rank).' },
  { key: 'domain', name: 'Domain Expansion', series: 'jjk', cost: 6, once: true, steps: ['square'],
    desc: 'Pick a square: every enemy piece in the 3×3 area around it is frozen and can’t move for 3 turns.' },
  { key: 'purple', name: 'Hollow Purple', series: 'jjk', cost: 9, once: true, steps: ['own', 'ray'],
    desc: 'Pick one of your pieces, then a direction: a beam erases every piece in that line, yours too. Kings survive.' },
  { key: 'teleport', name: 'Instant Transmission', series: 'db', cost: 3, steps: ['own', 'empty'],
    desc: 'Teleport one of your pieces (not the king) to any empty square.' },
  { key: 'wish', name: 'Dragon Wish', series: 'db', cost: 7, once: true, steps: ['revive'],
    desc: 'Bring back your most valuable captured piece onto an empty square of your back rank.' },
  { key: 'clone', name: 'Shadow Clone', series: 'naruto', cost: 6, once: true, steps: ['own', 'adjacent'],
    desc: 'Copy one of your knights or bishops onto an empty square next to it.' },
  { key: 'sharingan', name: 'Sharingan', series: 'naruto', cost: 8, once: true, steps: ['enemy'],
    desc: 'Take control of an enemy piece (not the king): it joins your side.' },
];

export const POWER = Object.fromEntries(POWERS.map(p => [p.key, p]));

const at = (chess, sq) => chess.get(sq) || null;
const isOwn = (chess, sq, color) => {
  const p = at(chess, sq);
  return !!p && p.color === color;
};
const isEnemyNonKing = (chess, sq, color) => {
  const p = at(chess, sq);
  return !!p && p.color !== color && p.type !== 'k';
};

function rayFrom(sq, dx, dy) {
  const out = [];
  let x = fx(sq) + dx;
  let y = ry(sq) + dy;
  while (sqAt(x, y)) {
    out.push(sqAt(x, y));
    x += dx;
    y += dy;
  }
  return out;
}

// Ora Ora Rush: where each adjacent enemy piece would be punched to.
function pushes(chess, from, color) {
  const out = [];
  for (const e of around(from)) {
    if (!isEnemyNonKing(chess, e, color)) continue;
    const dx = fx(e) - fx(from);
    const dy = ry(e) - ry(from);
    const dest = sqAt(fx(e) + dx, ry(e) + dy);
    const piece = at(chess, e);
    if (!dest || (piece.type === 'p' && (ry(dest) === 1 || ry(dest) === 8))) out.push({ from: e, to: null, piece });
    else if (!at(chess, dest)) out.push({ from: e, to: dest, piece });
  }
  return out;
}

// Gum-Gum Rocket: landing squares for a piece flying in straight lines.
function flights(chess, from, color) {
  const piece = at(chess, from);
  const out = [];
  for (const [dx, dy] of DIRS8) {
    for (const s of rayFrom(from, dx, dy)) {
      const q = at(chess, s);
      if (q && (q.color === color || q.type === 'k')) continue;
      if (piece.type === 'p' && ry(s) === backRank(color)) continue;
      out.push(s);
    }
  }
  return out;
}

function missingPiece(chess, color) {
  const counts = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  for (const row of chess.board()) for (const p of row) if (p && p.color === color && p.type !== 'k') counts[p.type]++;
  for (const t of ['q', 'r', 'b', 'n', 'p']) if (counts[t] < START_COUNT[t]) return t;
  return null;
}

function reviveSquares(chess, color) {
  const t = missingPiece(chess, color);
  if (!t) return [];
  const rank = t === 'p' ? (color === 'w' ? 2 : 7) : backRank(color);
  return FILES.split('').map(f => f + rank).filter(s => !at(chess, s));
}

/** Squares the player may pick for the next step of a power. */
export function targets(key, fen, color, picks = []) {
  const chess = new Chess(fen);
  const step = POWER[key].steps[picks.length];
  const own = ALL.filter(s => isOwn(chess, s, color));
  const ownNonKing = own.filter(s => at(chess, s).type !== 'k');
  switch (key) {
    case 'ora':
      return own.filter(s => pushes(chess, s, color).length);
    case 'rocket':
      return step === 'own' ? ownNonKing.filter(s => flights(chess, s, color).length) : flights(chess, picks[0], color);
    case 'haki':
      return ownNonKing;
    case 'gear5':
      return own.filter(s => at(chess, s).type === 'p');
    case 'boogie': {
      const any = ALL.filter(s => at(chess, s) && at(chess, s).type !== 'k');
      if (step === 'any') return any;
      const a = at(chess, picks[0]);
      return any.filter(s => {
        if (s === picks[0]) return false;
        const b = at(chess, s);
        if (b.type === a.type && b.color === a.color) return false;
        // pawns can't end up on the first or last rank
        if (a.type === 'p' && (ry(s) === 1 || ry(s) === 8)) return false;
        if (b.type === 'p' && (ry(picks[0]) === 1 || ry(picks[0]) === 8)) return false;
        return true;
      });
    }
    case 'transfig':
      return ALL.filter(s => isEnemyNonKing(chess, s, color) && at(chess, s).type !== 'p' && !((ry(s) === 1 || ry(s) === 8) && at(chess, s).type === 'n'));
    case 'domain':
      return ALL.filter(s => [s, ...around(s)].some(a => isEnemyNonKing(chess, a, color)));
    case 'purple':
      if (step === 'own')
        return ownNonKing.filter(s => DIRS8.some(([dx, dy]) => rayFrom(s, dx, dy).some(r => isEnemyNonKing(chess, r, color))));
      return DIRS8.flatMap(([dx, dy]) => {
        const ray = rayFrom(picks[0], dx, dy);
        return ray.some(r => isEnemyNonKing(chess, r, color)) ? ray : [];
      });
    case 'teleport':
      if (step === 'own') return ownNonKing;
      return ALL.filter(s => !at(chess, s) && !(at(chess, picks[0]).type === 'p' && (ry(s) === 1 || ry(s) === 8)));
    case 'wish':
      return reviveSquares(chess, color);
    case 'clone':
      if (step === 'own') return own.filter(s => ['n', 'b'].includes(at(chess, s).type) && around(s).some(a => !at(chess, a)));
      return around(picks[0]).filter(a => !at(chess, a));
    case 'sharingan':
      return ALL.filter(s => isEnemyNonKing(chess, s, color));
    default:
      return [];
  }
}

// Can the power be used at all right now? (rewind is checked by the app)
export function usable(key, fen, color) {
  if (key === 'timestop' || key === 'rewind') return true;
  return targets(key, fen, color, []).length > 0;
}

function finalize(chess, origFen, color, keepTurn) {
  const parts = chess.fen().split(' ');
  const orig = origFen.split(' ');
  const has = (sq, t, c) => {
    const q = chess.get(sq);
    return q && q.type === t && q.color === c;
  };
  let cr = '';
  const was = orig[2];
  if (was.includes('K') && has('e1', 'k', 'w') && has('h1', 'r', 'w')) cr += 'K';
  if (was.includes('Q') && has('e1', 'k', 'w') && has('a1', 'r', 'w')) cr += 'Q';
  if (was.includes('k') && has('e8', 'k', 'b') && has('h8', 'r', 'b')) cr += 'k';
  if (was.includes('q') && has('e8', 'k', 'b') && has('a8', 'r', 'b')) cr += 'q';
  const full = Number(orig[5]) + (!keepTurn && color === 'b' ? 1 : 0);
  return [parts[0], keepTurn ? color : other(color), cr || '-', '-', 0, full].join(' ');
}

export function swapTurn(fen) {
  const parts = fen.split(' ');
  parts[1] = other(parts[1]);
  parts[3] = '-';
  return parts.join(' ');
}

function validate(newFen, color) {
  try {
    new Chess(newFen);
  } catch (e) {
    return 'That would make an impossible position.';
  }
  const mine = newFen.split(' ');
  mine[1] = color;
  mine[3] = '-';
  try {
    if (new Chess(mine.join(' ')).inCheck()) return 'That would leave your king in check.';
  } catch (e) {
    return 'That would leave your king in check.';
  }
  return null;
}

/**
 * Apply a power.
 * Returns { fen, keepTurn, from, to, removed:[sq], moved:[[a,b]], converted:[sq],
 *           freeze:[sq], shield, text, fx:{...} } or { error }.
 */
export function applyPower(key, fen, color, picks = []) {
  const chess = new Chess(fen);
  const removed = [];
  const moved = [];
  const converted = [];
  let freeze = null;
  let shield = null;
  let keepTurn = false;
  let from;
  let to;
  let text = '';
  const kill = sq => {
    const q = chess.get(sq);
    if (q && q.type !== 'k') {
      chess.remove(sq);
      removed.push(sq);
    }
  };
  switch (key) {
    case 'ora': {
      from = picks[0];
      const list = pushes(chess, from, color);
      // move pieces furthest first so pushes don't collide
      for (const p of list) chess.remove(p.from);
      for (const p of list) {
        if (p.to) {
          chess.put(p.piece, p.to);
          moved.push([p.from, p.to]);
        } else removed.push(p.from);
      }
      const out = list.filter(p => !p.to).length;
      text = `${list.length} piece${list.length === 1 ? '' : 's'} punched back${out ? `, ${out} knocked off the board` : ''}`;
      break;
    }
    case 'rocket': {
      [from, to] = picks;
      const q = chess.get(from);
      const victim = chess.get(to);
      chess.remove(from);
      if (victim) removed.push(to);
      chess.remove(to);
      const promote = q.type === 'p' && ry(to) === promoRank(color);
      chess.put(promote ? { type: 'q', color } : q, to);
      moved.push([from, to]);
      text = `the ${NAME[q.type]} flew to ${to}${victim ? ` and smashed the ${NAME[victim.type]}` : ''}${promote ? ', becoming a queen' : ''}`;
      break;
    }
    case 'haki': {
      from = to = picks[0];
      shield = picks[0];
      keepTurn = true;
      text = `the ${NAME[chess.get(from).type]} on ${from} is hardened for 3 turns`;
      break;
    }
    case 'gear5': {
      from = to = picks[0];
      chess.remove(from);
      chess.put({ type: 'q', color }, from);
      text = `the pawn on ${from} awakened into a queen`;
      break;
    }
    case 'boogie': {
      [from, to] = picks;
      const a = chess.get(from);
      const b = chess.get(to);
      chess.remove(from);
      chess.remove(to);
      chess.put(a, to);
      chess.put(b, from);
      moved.push([from, to], [to, from]);
      text = `swapped the ${NAME[a.type]} on ${from} with the ${NAME[b.type]} on ${to}`;
      break;
    }
    case 'transfig': {
      to = picks[0];
      const q = chess.get(to);
      const into = ry(to) === 1 || ry(to) === 8 ? 'n' : 'p';
      chess.remove(to);
      chess.put({ type: into, color: q.color }, to);
      text = `the ${NAME[q.type]} on ${to} was reshaped into a ${NAME[into]}`;
      break;
    }
    case 'domain': {
      to = picks[0];
      freeze = [to, ...around(to)].filter(s => isEnemyNonKing(chess, s, color));
      text = `${freeze.length} enemy piece${freeze.length === 1 ? ' is' : 's are'} frozen for 3 turns`;
      break;
    }
    case 'purple': {
      from = picks[0];
      const dx = Math.sign(fx(picks[1]) - fx(from));
      const dy = Math.sign(ry(picks[1]) - ry(from));
      const ray = rayFrom(from, dx, dy);
      ray.forEach(kill);
      to = ray[ray.length - 1];
      text = `erased ${removed.length} piece${removed.length === 1 ? '' : 's'}`;
      break;
    }
    case 'teleport': {
      [from, to] = picks;
      const q = chess.get(from);
      chess.remove(from);
      chess.put(q, to);
      moved.push([from, to]);
      text = `the ${NAME[q.type]} teleported from ${from} to ${to}`;
      break;
    }
    case 'wish': {
      to = picks[0];
      const t = missingPiece(chess, color);
      if (!t) return { error: 'Nothing to bring back.' };
      chess.put({ type: t, color }, to);
      text = `your ${NAME[t]} is back on ${to}`;
      break;
    }
    case 'clone': {
      [from, to] = picks;
      const q = chess.get(from);
      chess.put({ type: q.type, color }, to);
      text = `a clone of the ${NAME[q.type]} appeared on ${to}`;
      break;
    }
    case 'sharingan': {
      to = picks[0];
      const q = chess.get(to);
      chess.remove(to);
      chess.put({ type: q.type, color }, to);
      converted.push(to);
      text = `the ${NAME[q.type]} on ${to} now fights for you`;
      break;
    }
    default:
      return { error: 'Unknown power.' };
  }
  const newFen = keepTurn ? fen : finalize(chess, fen, color, false);
  if (!keepTurn) {
    const err = validate(newFen, color);
    if (err) return { error: err };
  }
  return { fen: newFen, keepTurn, from, to, removed, moved, converted, freeze, shield, text };
}

/** Legal UCI moves for the side to move, minus frozen pieces and captures of a shielded piece. */
export function restrictedMoves(fen, frozen = [], shield = null) {
  const chess = new Chess(fen);
  const all = chess.moves({ verbose: true });
  const ok = all.filter(m => !frozen.includes(m.from) && m.to !== shield);
  if (!ok.length || ok.length === all.length) return null; // no restriction (or nothing left: the effect breaks)
  return ok.map(m => m.from + m.to + (m.promotion || ''));
}

export { VALUE };
