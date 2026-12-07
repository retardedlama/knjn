// "Illegal" mode: rule-breaking powers inspired by anime fights, in four
// tiers from cheap tricks to game-breaking ultimates (cost scales with how
// broken they are). Board changes always end in a valid chess position (both
// kings stay, no pawns on the back ranks, castling rights recomputed, nobody
// can capture a king) so Stockfish can keep playing. Freezes and shields are
// enforced by limiting Stockfish's candidate moves (UCI "searchmoves").
//
// Fan tribute: technique names reference JoJo's Bizarre Adventure, One Piece,
// Jujutsu Kaisen, Dragon Ball, Naruto, Bleach, Death Note and Attack on Titan.
// Not affiliated with their creators.
import { Chess } from '../vendor/chessjs/chess.js';

const FILES = 'abcdefgh';
const other = c => (c === 'w' ? 'b' : 'w');
const fx = sq => FILES.indexOf(sq[0]);
const ry = sq => Number(sq[1]);
const sqAt = (x, y) => (x >= 0 && x < 8 && y >= 1 && y <= 8 ? FILES[x] + y : null);
const ALL = [];
for (let y = 1; y <= 8; y++) for (let x = 0; x < 8; x++) ALL.push(FILES[x] + y);
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const dist = (a, b) => Math.max(Math.abs(fx(a) - fx(b)), Math.abs(ry(a) - ry(b)));
const area = (sq, r) => ALL.filter(s => dist(s, sq) <= r);
const around = sq => area(sq, 1).filter(s => s !== sq);
const backRank = color => (color === 'w' ? 1 : 8);
const promoRank = color => (color === 'w' ? 8 : 1);
const pawnOk = (sq, color) => ry(sq) !== 1 && ry(sq) !== 8; // pawns never stand on rank 1/8

export const SERIES = {
  jojo: { name: 'JoJo', color: '#e0a321' },
  op: { name: 'One Piece', color: '#e2483d' },
  jjk: { name: 'Jujutsu Kaisen', color: '#7b5cff' },
  db: { name: 'Dragon Ball', color: '#ff8a1f' },
  naruto: { name: 'Naruto', color: '#f06d2f' },
  bleach: { name: 'Bleach', color: '#ff7eb6' },
  dn: { name: 'Death Note', color: '#9aa0a6' },
  aot: { name: 'Attack on Titan', color: '#b5894f' },
};

export const TIERS = [
  { id: 1, name: 'Basic', range: '2–4⚡' },
  { id: 2, name: 'Strong', range: '5–8⚡' },
  { id: 3, name: 'Super', range: '9–13⚡' },
  { id: 4, name: 'Ultimate', range: '14–20⚡' },
];

// steps: what the player taps, in order ([] = activates at once).
// free: doesn't use up your turn.  once: one use per game.
export const POWERS = [
  // ---- tier 1: basic
  { key: 'ora', tier: 1, name: 'Ora Ora Rush', series: 'jojo', cost: 3, steps: ['own'], desc: 'A barrage of punches: every enemy piece next to your piece is knocked one square back. Knocked off the board = gone.' },
  { key: 'haki', tier: 1, name: 'Armament Haki', series: 'op', cost: 3, steps: ['own'], free: true, desc: 'Harden one of your pieces: it can’t be captured for 3 turns.' },
  { key: 'teleport', tier: 1, name: 'Instant Transmission', series: 'db', cost: 3, steps: ['own', 'empty'], desc: 'Teleport one of your pieces (not the king) to any empty square.' },
  { key: 'speech', tier: 1, name: 'Cursed Speech', series: 'jjk', cost: 3, steps: ['enemy'], desc: '“Don’t move.” One enemy piece is frozen for 5 turns.' },
  { key: 'rewind', tier: 1, name: 'Bites the Dust', series: 'jojo', cost: 4, steps: [], free: true, desc: 'Rewind time one round: your last move and Stockfish’s reply never happened.' },
  { key: 'rocket', tier: 1, name: 'Gum-Gum Rocket', series: 'op', cost: 4, steps: ['own', 'flight'], desc: 'Stretch and launch one of your pieces any distance in a straight line, over everything, onto an empty square or an enemy piece.' },
  { key: 'boogie', tier: 1, name: 'Boogie Woogie', series: 'jjk', cost: 4, steps: ['any', 'any2'], desc: 'Clap: swap the places of any two pieces (not kings), yours or the enemy’s.' },
  { key: 'hand', tier: 1, name: 'The Hand', series: 'jojo', cost: 4, steps: ['own', 'pull'], desc: 'Erase the space between: pull the first enemy piece in a line right next to your piece.' },
  // ---- tier 2: strong
  { key: 'flare', tier: 2, name: 'Solar Flare', series: 'db', cost: 5, steps: [], free: true, desc: 'Blind Stockfish: its next move is a random legal move.' },
  { key: 'blackflash', tier: 2, name: 'Black Flash', series: 'jjk', cost: 5, steps: ['enemy-adj'], desc: 'Destroy an enemy piece next to one of yours, and get 3⚡ back.' },
  { key: 'amaterasu', tier: 2, name: 'Amaterasu', series: 'naruto', cost: 6, steps: ['enemy'], desc: 'Black flames that never go out: the enemy piece burns away after 2 turns, wherever it runs.' },
  { key: 'transfig', tier: 2, name: 'Idle Transfiguration', series: 'jjk', cost: 6, steps: ['enemy-big'], desc: 'Reshape an enemy piece’s soul into a pawn (a knight if it stands on the back rank).' },
  { key: 'clone', tier: 2, name: 'Shadow Clone', series: 'naruto', cost: 6, steps: ['own-minor', 'adjacent'], desc: 'Copy one of your knights or bishops onto an empty square next to it.' },
  { key: 'timestop', tier: 2, name: 'Time Stop', series: 'jojo', cost: 7, once: true, steps: [], free: true, desc: 'The world stops: make two moves in a row. Giving check ends it early.' },
  { key: 'gear5', tier: 2, name: 'Gear 5', series: 'op', cost: 8, steps: ['own-pawn'], desc: 'One of your pawns awakens into a queen right where it stands.' },
  { key: 'wish', tier: 2, name: 'Dragon Wish', series: 'db', cost: 8, once: true, steps: ['revive'], desc: 'Summon the dragon: your most valuable captured piece returns to your back rank.' },
  { key: 'domain', tier: 2, name: 'Infinite Void', series: 'jjk', cost: 8, once: true, steps: ['square'], desc: 'Domain Expansion: every enemy piece in the 3×3 area is frozen for 3 turns.' },
  // ---- tier 3: super
  { key: 'saiyan', tier: 3, name: 'Super Saiyan', series: 'db', cost: 9, steps: ['own-piece'], desc: 'Power up one of your knights, bishops or rooks into a queen.' },
  { key: 'susanoo', tier: 3, name: 'Susanoo', series: 'naruto', cost: 9, steps: [], free: true, desc: 'A giant spectral warrior guards your king: every piece next to your king can’t be captured for 3 turns.' },
  { key: 'bankai', tier: 3, name: 'Bankai', series: 'bleach', cost: 9, steps: [], desc: 'All your pawns surge one square forward at once. Pawns reaching the end become queens.' },
  { key: 'quake', tier: 3, name: 'Tremor Tremor', series: 'op', cost: 9, steps: [], desc: 'Crack the air: every enemy pawn is shaken one square back toward its own side.' },
  { key: 'deathnote', tier: 3, name: 'Death Note', series: 'dn', cost: 10, steps: ['enemy'], desc: 'Write its name: erase any enemy piece on the board (not the king).' },
  { key: 'sharingan', tier: 3, name: 'Sharingan', series: 'naruto', cost: 10, once: true, steps: ['enemy'], desc: 'Genjutsu: take control of an enemy piece (not the king). It fights for you now.' },
  { key: 'conqueror', tier: 3, name: "Conqueror's Haki", series: 'op', cost: 10, steps: [], desc: 'Overwhelming will: every enemy piece except the king is paralysed for 1 turn. Only the king may move.' },
  { key: 'purple', tier: 3, name: 'Hollow Purple', series: 'jjk', cost: 11, once: true, steps: ['own-line', 'ray'], desc: 'Red and blue merge into imaginary mass: a beam erases every piece in a line, yours too. Kings survive.' },
  { key: 'iceage', tier: 3, name: 'Ice Age', series: 'op', cost: 11, once: true, steps: ['square'], desc: 'Freeze every enemy piece on that square’s rank and file for 3 turns.' },
  { key: 'ger', tier: 3, name: 'Gold Experience Requiem', series: 'jojo', cost: 12, once: true, steps: [], free: true, desc: 'Return to zero: Stockfish’s last move is undone, and it’s still your turn.' },
  { key: 'spiritbomb', tier: 3, name: 'Spirit Bomb', series: 'db', cost: 12, once: true, steps: ['square'], desc: 'Gather energy above a square: 2 turns later it falls and erases every enemy piece in the 3×3 area.' },
  { key: 'chibaku', tier: 3, name: 'Chibaku Tensei', series: 'naruto', cost: 12, once: true, steps: ['square'], desc: 'A gravity core pulls nearby enemy pieces one square toward it and traps them for 2 turns.' },
  // ---- tier 4: ultimate
  { key: 'ultra', tier: 4, name: 'Ultra Instinct', series: 'db', cost: 15, once: true, steps: [], free: true, desc: 'Your body moves on its own: none of your pieces can be captured for 3 turns.' },
  { key: 'heaven', tier: 4, name: 'Made in Heaven', series: 'jojo', cost: 16, once: true, steps: [], free: true, desc: 'Time accelerates: make three moves in a row. Giving check ends it early.' },
  { key: 'rumbling', tier: 4, name: 'The Rumbling', series: 'aot', cost: 16, once: true, steps: [], desc: 'The walls march: every enemy pawn is trampled.' },
  { key: 'shrine', tier: 4, name: 'Malevolent Shrine', series: 'jjk', cost: 18, once: true, steps: ['square'], desc: 'Domain Expansion: every enemy piece in the 5×5 area is sliced apart. Kings survive.' },
  { key: 'tsukuyomi', tier: 4, name: 'Infinite Tsukuyomi', series: 'naruto', cost: 20, once: true, steps: [], desc: 'The whole enemy army falls into a dream: only their king can move for 3 turns.' },
];

export const POWER = Object.fromEntries(POWERS.map(p => [p.key, p]));

const at = (chess, sq) => chess.get(sq) || null;
const isOwn = (chess, sq, color) => !!at(chess, sq) && at(chess, sq).color === color;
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

function pushes(chess, from, color) {
  const out = [];
  for (const e of around(from)) {
    if (!isEnemyNonKing(chess, e, color)) continue;
    const dest = sqAt(fx(e) * 2 - fx(from), ry(e) * 2 - ry(from));
    const piece = at(chess, e);
    if (!dest || (piece.type === 'p' && !pawnOk(dest))) out.push({ from: e, to: null, piece });
    else if (!at(chess, dest)) out.push({ from: e, to: dest, piece });
  }
  return out;
}

function flights(chess, from, color) {
  const piece = at(chess, from);
  const out = [];
  for (const [dx, dy] of DIRS8)
    for (const s of rayFrom(from, dx, dy)) {
      const q = at(chess, s);
      if (q && (q.color === color || q.type === 'k')) continue;
      if (piece.type === 'p' && ry(s) === backRank(color)) continue;
      out.push(s);
    }
  return out;
}

// The Hand: the first piece along each line from `from`, if it's an enemy we can pull.
function pulls(chess, from, color) {
  const out = [];
  for (const [dx, dy] of DIRS8) {
    const ray = rayFrom(from, dx, dy);
    const i = ray.findIndex(s => at(chess, s));
    if (i < 1) continue;
    const s = ray[i];
    const q = at(chess, s);
    if (q.color === color || q.type === 'k') continue;
    const dest = ray[0];
    if (q.type === 'p' && !pawnOk(dest)) continue;
    out.push({ target: s, dest });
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

function enemiesIn(chess, squares, color) {
  return squares.filter(s => isEnemyNonKing(chess, s, color));
}

/** Squares the player may tap for the next step of a power. */
export function targets(key, fen, color, picks = []) {
  const chess = new Chess(fen);
  const p = POWER[key];
  const step = p.steps[picks.length];
  const own = ALL.filter(s => isOwn(chess, s, color));
  const ownNonKing = own.filter(s => at(chess, s).type !== 'k');
  const enemies = ALL.filter(s => isEnemyNonKing(chess, s, color));
  switch (step) {
    case 'own':
      if (key === 'ora') return own.filter(s => pushes(chess, s, color).length);
      if (key === 'rocket') return ownNonKing.filter(s => flights(chess, s, color).length);
      if (key === 'hand') return own.filter(s => pulls(chess, s, color).length);
      return ownNonKing;
    case 'own-pawn':
      return own.filter(s => at(chess, s).type === 'p');
    case 'own-minor':
      return own.filter(s => ['n', 'b'].includes(at(chess, s).type) && around(s).some(a => !at(chess, a)));
    case 'own-piece':
      return own.filter(s => ['n', 'b', 'r'].includes(at(chess, s).type));
    case 'own-line':
      return ownNonKing.filter(s => DIRS8.some(([dx, dy]) => rayFrom(s, dx, dy).some(r => isEnemyNonKing(chess, r, color))));
    case 'flight':
      return flights(chess, picks[0], color);
    case 'pull':
      return pulls(chess, picks[0], color).map(x => x.target);
    case 'enemy':
      return enemies;
    case 'enemy-adj':
      return enemies.filter(s => around(s).some(a => isOwn(chess, a, color)));
    case 'enemy-big':
      return enemies.filter(s => at(chess, s).type !== 'p' && !(at(chess, s).type === 'n' && !pawnOk(s)));
    case 'empty':
      return ALL.filter(s => !at(chess, s) && !(at(chess, picks[0]).type === 'p' && !pawnOk(s)));
    case 'adjacent':
      return around(picks[0]).filter(a => !at(chess, a));
    case 'revive':
      return reviveSquares(chess, color);
    case 'any': {
      return ALL.filter(s => at(chess, s) && at(chess, s).type !== 'k');
    }
    case 'any2': {
      const a = at(chess, picks[0]);
      return ALL.filter(s => {
        const b = at(chess, s);
        if (!b || b.type === 'k' || s === picks[0]) return false;
        if (b.type === a.type && b.color === a.color) return false;
        if (a.type === 'p' && !pawnOk(s)) return false;
        if (b.type === 'p' && !pawnOk(picks[0])) return false;
        return true;
      });
    }
    case 'square': {
      const r = key === 'shrine' ? 2 : key === 'chibaku' ? 2 : 1;
      if (key === 'iceage') return ALL.filter(s => enemies.some(e => e[0] === s[0] || e[1] === s[1]));
      return ALL.filter(s => enemiesIn(chess, area(s, r), color).length);
    }
    case 'ray':
      return DIRS8.flatMap(([dx, dy]) => {
        const ray = rayFrom(picks[0], dx, dy);
        return ray.some(r => isEnemyNonKing(chess, r, color)) ? ray : [];
      });
    default:
      return [];
  }
}

/** Can the power be used right now? (history-based ones are checked by the app) */
export function usable(key, fen, color) {
  const p = POWER[key];
  const chess = new Chess(fen);
  if (key === 'bankai') return ALL.some(s => isOwn(chess, s, color) && at(chess, s).type === 'p' && !at(chess, sqAt(fx(s), ry(s) + (color === 'w' ? 1 : -1))));
  if (key === 'quake') return quakeMoves(chess, color).length > 0;
  if (key === 'rumbling') return ALL.some(s => isEnemyNonKing(chess, s, color) && at(chess, s).type === 'p');
  if (key === 'susanoo') {
    const k = chess.findPiece({ type: 'k', color })[0];
    return around(k).some(s => isOwn(chess, s, color));
  }
  if (['conqueror', 'tsukuyomi'].includes(key)) return ALL.some(s => isEnemyNonKing(chess, s, color));
  if (!p.steps.length) return true;
  return targets(key, fen, color, []).length > 0;
}

function quakeMoves(chess, color) {
  const enemy = other(color);
  const back = enemy === 'w' ? -1 : 1; // direction toward the enemy's home rank
  const occupied = new Set(ALL.filter(s => at(chess, s)));
  const pawns = ALL.filter(s => at(chess, s) && at(chess, s).color === enemy && at(chess, s).type === 'p');
  // pawns nearest their home move first, so the ones in front can follow
  pawns.sort((a, b) => (ry(b) - ry(a)) * back);
  const out = [];
  for (const s of pawns) {
    const dest = sqAt(fx(s), ry(s) + back);
    if (!dest || !pawnOk(dest) || occupied.has(dest)) continue;
    occupied.delete(s);
    occupied.add(dest);
    out.push([s, dest]);
  }
  return out;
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

// Is `side` in check if `side` were not the one to move? (= its king could be captured)
function exposed(placementFen, side) {
  const parts = placementFen.split(' ');
  parts[1] = side;
  parts[3] = '-';
  try {
    return new Chess(parts.join(' ')).inCheck();
  } catch (e) {
    return true;
  }
}

/**
 * Remove pieces one by one, skipping any removal that would leave a king
 * capturable: `guard` is the side that must not be in check while the other
 * side is to move.
 */
function removeSafely(chess, squares, guard) {
  const removed = [];
  for (const sq of squares) {
    const q = chess.get(sq);
    if (!q || q.type === 'k') continue;
    chess.remove(sq);
    if (exposed(chess.fen(), guard)) chess.put(q, sq);
    else removed.push(sq);
  }
  return removed;
}

function validate(newFen, color) {
  try {
    new Chess(newFen);
  } catch (e) {
    return 'That would make an impossible position.';
  }
  if (exposed(newFen, color)) return 'That would leave your king in check.';
  return null;
}

/**
 * Apply a power to the current position (it's `color`'s turn).
 * Result: { fen, keepTurn, from, to, removed, moved, converted, freeze:[{sq,turns}],
 *   shields:[{sq,turns}], globalShield, burn, bomb, blind, extraMoves, refund, undo, text }
 */
export function applyPower(key, fen, color, picks = []) {
  const chess = new Chess(fen);
  const r = { keepTurn: false, removed: [], moved: [], converted: [], freeze: [], shields: [], text: '' };
  const pieceName = sq => NAME[chess.get(sq).type];
  switch (key) {
    // ---- free actions & time powers (board unchanged)
    case 'haki':
      Object.assign(r, { keepTurn: true, to: picks[0], shields: [{ sq: picks[0], turns: 3 }], text: `the ${pieceName(picks[0])} on ${picks[0]} is hardened for 3 turns` });
      return { ...r, fen };
    case 'susanoo': {
      const k = chess.findPiece({ type: 'k', color })[0];
      const list = around(k).filter(s => isOwn(chess, s, color));
      Object.assign(r, { keepTurn: true, to: k, shields: list.map(sq => ({ sq, turns: 3 })), text: `${list.length} pieces around your king are protected for 3 turns` });
      return { ...r, fen };
    }
    case 'ultra':
      return { ...r, fen, keepTurn: true, globalShield: 3, text: 'none of your pieces can be captured for 3 turns' };
    case 'flare':
      return { ...r, fen, keepTurn: true, blind: 1, text: 'Stockfish is blinded: its next move is random' };
    case 'timestop':
      return { ...r, fen, keepTurn: true, extraMoves: 2, text: 'time has stopped: make two moves in a row' };
    case 'heaven':
      return { ...r, fen, keepTurn: true, extraMoves: 3, text: 'time accelerates: make three moves in a row' };
    case 'rewind':
      return { ...r, fen, keepTurn: true, undo: 'round', text: 'time rewound one round' };
    case 'ger':
      return { ...r, fen, keepTurn: true, undo: 'opponent', text: 'Stockfish’s last move returned to zero' };

    // ---- board-changing powers (turn passes)
    case 'ora': {
      r.from = picks[0];
      const list = pushes(chess, r.from, color);
      for (const p of list) chess.remove(p.from);
      for (const p of list) {
        if (p.to) {
          chess.put(p.piece, p.to);
          r.moved.push([p.from, p.to]);
        } else r.removed.push(p.from);
      }
      r.hits = list.map(p => p.to || p.from);
      const off = list.filter(p => !p.to).length;
      r.text = `${list.length} piece${list.length === 1 ? '' : 's'} punched back${off ? `, ${off} knocked off the board` : ''}`;
      break;
    }
    case 'teleport': {
      [r.from, r.to] = picks;
      const q = chess.get(r.from);
      chess.remove(r.from);
      chess.put(q, r.to);
      r.moved.push([r.from, r.to]);
      r.text = `the ${NAME[q.type]} teleported from ${r.from} to ${r.to}`;
      break;
    }
    case 'speech':
      r.to = picks[0];
      r.freeze = [{ sq: picks[0], turns: 5 }];
      r.text = `the ${pieceName(picks[0])} on ${picks[0]} can’t move for 5 turns`;
      break;
    case 'rocket': {
      [r.from, r.to] = picks;
      const q = chess.get(r.from);
      const victim = chess.get(r.to);
      chess.remove(r.from);
      if (victim) {
        chess.remove(r.to);
        r.removed.push(r.to);
      }
      const promote = q.type === 'p' && ry(r.to) === promoRank(color);
      chess.put(promote ? { type: 'q', color } : q, r.to);
      r.moved.push([r.from, r.to]);
      r.text = `the ${NAME[q.type]} flew to ${r.to}${victim ? ` and smashed the ${NAME[victim.type]}` : ''}${promote ? ', becoming a queen' : ''}`;
      break;
    }
    case 'boogie': {
      [r.from, r.to] = picks;
      const a = chess.get(r.from);
      const b = chess.get(r.to);
      chess.remove(r.from);
      chess.remove(r.to);
      chess.put(a, r.to);
      chess.put(b, r.from);
      r.moved.push([r.from, r.to], [r.to, r.from]);
      r.text = `swapped the ${NAME[a.type]} on ${r.from} with the ${NAME[b.type]} on ${r.to}`;
      break;
    }
    case 'hand': {
      r.from = picks[0];
      const pull = pulls(chess, r.from, color).find(x => x.target === picks[1]);
      const q = chess.get(pull.target);
      chess.remove(pull.target);
      chess.put(q, pull.dest);
      r.moved.push([pull.target, pull.dest]);
      r.to = pull.dest;
      r.pulledFrom = pull.target;
      r.text = `the ${NAME[q.type]} was dragged from ${pull.target} to ${pull.dest}`;
      break;
    }
    case 'blackflash': {
      r.to = picks[0];
      const name = pieceName(r.to);
      r.removed = removeSafely(chess, [r.to], color);
      if (!r.removed.length) return { error: 'That would leave your king in check.' };
      r.refund = 3;
      r.text = `the ${name} on ${r.to} was destroyed (+3⚡)`;
      break;
    }
    case 'amaterasu':
      r.to = picks[0];
      r.burn = { sq: picks[0], turns: 2 };
      r.text = `the ${pieceName(picks[0])} on ${picks[0]} is burning`;
      break;
    case 'transfig': {
      r.to = picks[0];
      const q = chess.get(r.to);
      const into = pawnOk(r.to) ? 'p' : 'n';
      chess.remove(r.to);
      chess.put({ type: into, color: q.color }, r.to);
      r.text = `the ${NAME[q.type]} on ${r.to} was reshaped into a ${NAME[into]}`;
      break;
    }
    case 'clone': {
      [r.from, r.to] = picks;
      const q = chess.get(r.from);
      chess.put({ type: q.type, color }, r.to);
      r.text = `a clone of the ${NAME[q.type]} appeared on ${r.to}`;
      break;
    }
    case 'gear5':
      r.to = picks[0];
      chess.remove(r.to);
      chess.put({ type: 'q', color }, r.to);
      r.text = `the pawn on ${r.to} awakened into a queen`;
      break;
    case 'wish': {
      r.to = picks[0];
      const t = missingPiece(chess, color);
      if (!t) return { error: 'Nothing to bring back.' };
      chess.put({ type: t, color }, r.to);
      r.text = `your ${NAME[t]} is back on ${r.to}`;
      break;
    }
    case 'domain':
      r.to = picks[0];
      r.freeze = enemiesIn(chess, area(r.to, 1), color).map(sq => ({ sq, turns: 3 }));
      r.text = `${r.freeze.length} enemy piece${r.freeze.length === 1 ? ' is' : 's are'} frozen for 3 turns`;
      break;
    case 'saiyan': {
      r.to = picks[0];
      const q = chess.get(r.to);
      chess.remove(r.to);
      chess.put({ type: 'q', color }, r.to);
      r.text = `the ${NAME[q.type]} on ${r.to} powered up into a queen`;
      break;
    }
    case 'bankai': {
      const dir = color === 'w' ? 1 : -1;
      const pawns = ALL.filter(s => isOwn(chess, s, color) && at(chess, s).type === 'p').sort((a, b) => (ry(b) - ry(a)) * dir);
      for (const s of pawns) {
        const dest = sqAt(fx(s), ry(s) + dir);
        if (!dest || at(chess, dest)) continue;
        chess.remove(s);
        chess.put({ type: ry(dest) === promoRank(color) ? 'q' : 'p', color }, dest);
        r.moved.push([s, dest]);
      }
      r.hits = r.moved.map(m => m[1]);
      r.text = `${r.moved.length} pawns surged forward`;
      break;
    }
    case 'quake': {
      const list = quakeMoves(chess, color);
      for (const [a, b] of list) {
        const q = chess.get(a);
        chess.remove(a);
        chess.put(q, b);
        r.moved.push([a, b]);
      }
      r.hits = list.map(m => m[1]);
      r.text = `${list.length} enemy pawns were shaken back`;
      break;
    }
    case 'deathnote': {
      r.to = picks[0];
      const name = pieceName(r.to);
      r.removed = removeSafely(chess, [r.to], color);
      if (!r.removed.length) return { error: 'That would leave your king in check.' };
      r.text = `the ${name} on ${r.to} died of a heart attack`;
      break;
    }
    case 'sharingan': {
      r.to = picks[0];
      const q = chess.get(r.to);
      chess.remove(r.to);
      chess.put({ type: q.type, color }, r.to);
      r.converted.push(r.to);
      r.text = `the ${NAME[q.type]} on ${r.to} now fights for you`;
      break;
    }
    case 'conqueror': {
      const list = ALL.filter(s => isEnemyNonKing(chess, s, color));
      r.freeze = list.map(sq => ({ sq, turns: 1 }));
      r.text = 'the enemy army is paralysed: only their king can move next turn';
      break;
    }
    case 'purple': {
      r.from = picks[0];
      const dx = Math.sign(fx(picks[1]) - fx(r.from));
      const dy = Math.sign(ry(picks[1]) - ry(r.from));
      const ray = rayFrom(r.from, dx, dy);
      r.removed = removeSafely(chess, ray, color);
      r.to = ray[ray.length - 1];
      r.text = `erased ${r.removed.length} piece${r.removed.length === 1 ? '' : 's'}`;
      break;
    }
    case 'iceage': {
      r.to = picks[0];
      r.freeze = ALL.filter(s => (s[0] === r.to[0] || s[1] === r.to[1]) && isEnemyNonKing(chess, s, color)).map(sq => ({ sq, turns: 3 }));
      r.text = `${r.freeze.length} enemy pieces are frozen solid for 3 turns`;
      break;
    }
    case 'spiritbomb':
      r.to = picks[0];
      r.bomb = { sq: picks[0], turns: 2 };
      r.text = 'the Spirit Bomb is gathering energy: it falls in 2 turns';
      break;
    case 'chibaku': {
      r.to = picks[0];
      const center = r.to;
      const list = enemiesIn(chess, area(center, 2), color).filter(s => s !== center).sort((a, b) => dist(a, center) - dist(b, center));
      const trapped = [];
      if (isEnemyNonKing(chess, center, color)) trapped.push(center);
      for (const s of list) {
        const dest = sqAt(fx(s) + Math.sign(fx(center) - fx(s)), ry(s) + Math.sign(ry(center) - ry(s)));
        const q = chess.get(s);
        if (dest && !chess.get(dest) && !(q.type === 'p' && !pawnOk(dest))) {
          chess.remove(s);
          chess.put(q, dest);
          r.moved.push([s, dest]);
          trapped.push(dest);
        } else trapped.push(s);
      }
      r.freeze = trapped.map(sq => ({ sq, turns: 2 }));
      r.text = `${trapped.length} enemy pieces pulled in and trapped for 2 turns`;
      break;
    }
    case 'rumbling': {
      const pawns = ALL.filter(s => isEnemyNonKing(chess, s, color) && at(chess, s).type === 'p');
      r.removed = removeSafely(chess, pawns, color);
      r.text = `${r.removed.length} enemy pawns were trampled`;
      break;
    }
    case 'shrine': {
      r.to = picks[0];
      r.removed = removeSafely(chess, enemiesIn(chess, area(r.to, 2), color), color);
      r.text = `${r.removed.length} enemy pieces were sliced apart`;
      break;
    }
    case 'tsukuyomi': {
      const list = ALL.filter(s => isEnemyNonKing(chess, s, color));
      r.freeze = list.map(sq => ({ sq, turns: 3 }));
      r.text = 'the enemy army is trapped in a dream: only their king can move for 3 turns';
      break;
    }
    default:
      return { error: 'Unknown power.' };
  }
  const newFen = finalize(chess, fen, color, false);
  const err = validate(newFen, color);
  if (err) return { error: err };
  return { ...r, fen: newFen };
}

/**
 * Delayed effects (burn, Spirit Bomb) resolve on the player's turn: remove
 * pieces without ever leaving the opponent's king capturable.
 */
export function resolveDelayed(kind, fen, color, sq) {
  const chess = new Chess(fen);
  const squares = kind === 'bomb' ? enemiesIn(chess, area(sq, 1), color) : [sq];
  const removed = removeSafely(chess, squares, other(color));
  const parts = chess.fen().split(' ');
  const orig = fen.split(' ');
  return { fen: [parts[0], orig[1], fixCastling(chess, orig[2]), '-', orig[4], orig[5]].join(' '), removed };
}

function fixCastling(chess, was) {
  const has = (sq, t, c) => {
    const q = chess.get(sq);
    return q && q.type === t && q.color === c;
  };
  let cr = '';
  if (was.includes('K') && has('e1', 'k', 'w') && has('h1', 'r', 'w')) cr += 'K';
  if (was.includes('Q') && has('e1', 'k', 'w') && has('a1', 'r', 'w')) cr += 'Q';
  if (was.includes('k') && has('e8', 'k', 'b') && has('h8', 'r', 'b')) cr += 'k';
  if (was.includes('q') && has('e8', 'k', 'b') && has('a8', 'r', 'b')) cr += 'q';
  return cr || '-';
}

/** Legal UCI moves minus frozen pieces and captures of shielded squares (null = no restriction). */
export function restrictedMoves(fen, frozen = [], shielded = []) {
  const chess = new Chess(fen);
  const all = chess.moves({ verbose: true });
  const ok = all.filter(m => !frozen.includes(m.from) && !shielded.includes(m.to));
  if (!ok.length || ok.length === all.length) return null;
  return ok.map(m => m.from + m.to + (m.promotion || ''));
}

export function legalUcis(fen) {
  return new Chess(fen).moves({ verbose: true }).map(m => m.from + m.to + (m.promotion || ''));
}
