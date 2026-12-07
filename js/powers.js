// "Illegal" mode: rule-breaking powers inspired by anime fights. Each power
// changes the board directly; the result is always turned back into a valid
// chess position (both kings stay, no pawns on the back ranks, the player who
// used the power is never left in check) so Stockfish can keep playing.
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
const around = (sq, r = 1) => {
  const out = [];
  for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) if (dx || dy) {
    const s = sqAt(fx(sq) + dx, ry(sq) + dy);
    if (s) out.push(s);
  }
  return out;
};

// series → accent colour used for the power card and the banner
export const SERIES = {
  jojo: { name: 'JoJo', color: '#e0a321' },
  op: { name: 'One Piece', color: '#e2483d' },
  jjk: { name: 'Jujutsu Kaisen', color: '#7b5cff' },
  db: { name: 'Dragon Ball', color: '#ff8a1f' },
  naruto: { name: 'Naruto', color: '#f06d2f' },
};

// steps: what the player picks, in order. 'none' = activates at once.
export const POWERS = [
  { key: 'timestop', name: 'Time Stop', shout: 'TIME STOP!', series: 'jojo', cost: 6, once: true, steps: [],
    desc: 'Freeze time and make two moves in a row. A move that gives check ends it early.' },
  { key: 'ora', name: 'Ora Ora Rush', shout: 'ORA ORA ORA!', series: 'jojo', cost: 4, steps: ['own'],
    desc: 'Pick one of your pieces: it punches out every enemy pawn on the squares around it.' },
  { key: 'pistol', name: 'Rubber Pistol', shout: 'RUBBER PISTOL!', series: 'op', cost: 3, steps: ['own'],
    desc: 'Pick one of your pawns: its fist stretches up the file and knocks out the first enemy piece it hits.' },
  { key: 'haki', name: "Conqueror's Haki", shout: 'HAKI!', series: 'op', cost: 5, steps: [],
    desc: 'Every enemy pawn within two squares of your king faints.' },
  { key: 'awaken', name: 'Awakening', shout: 'AWAKENING!', series: 'op', cost: 7, once: true, steps: ['own'],
    desc: 'Pick one of your pawns: it awakens into a queen right where it stands.' },
  { key: 'blackflash', name: 'Black Flash', shout: 'BLACK FLASH!', series: 'jjk', cost: 4, steps: ['enemy'],
    desc: 'Destroy any enemy piece (not the king) standing next to one of your pieces.' },
  { key: 'domain', name: 'Domain Expansion', shout: 'DOMAIN EXPANSION!', series: 'jjk', cost: 8, once: true, steps: ['square'],
    desc: 'Pick a square: every enemy piece in the 3×3 area around it is wiped out (kings survive).' },
  { key: 'purple', name: 'Hollow Purple', shout: 'HOLLOW PURPLE!', series: 'jjk', cost: 9, once: true, steps: ['own', 'ray'],
    desc: 'Pick one of your pieces, then a direction: a beam erases every piece in that line, yours too. Kings survive.' },
  { key: 'teleport', name: 'Instant Transmission', shout: 'INSTANT TRANSMISSION!', series: 'db', cost: 3, steps: ['own', 'empty'],
    desc: 'Teleport one of your pieces (not the king) to any empty square. Pawns can’t land on the first or last rank.' },
  { key: 'clone', name: 'Shadow Clone', shout: 'SHADOW CLONE!', series: 'naruto', cost: 6, once: true, steps: ['own', 'adjacent'],
    desc: 'Copy one of your knights or bishops onto an empty square next to it.' },
];

export const POWER = Object.fromEntries(POWERS.map(p => [p.key, p]));

function pieceAt(chess, sq) {
  return chess.get(sq) || null;
}

function enemyPawnsNear(chess, sq, color, r) {
  return around(sq, r).filter(s => {
    const p = pieceAt(chess, s);
    return p && p.color === other(color) && p.type === 'p';
  });
}

function pistolTarget(chess, sq, color) {
  const dir = color === 'w' ? 1 : -1;
  for (let y = ry(sq) + dir; y >= 1 && y <= 8; y += dir) {
    const s = FILES[fx(sq)] + y;
    const p = pieceAt(chess, s);
    if (!p) continue;
    return p.color !== color && p.type !== 'k' ? s : null;
  }
  return null;
}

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

function myKing(chess, color) {
  return chess.findPiece({ type: 'k', color })[0];
}

/**
 * Squares the player may pick for a power's step.
 * picks: squares already chosen for earlier steps.
 */
export function targets(key, fen, color, picks = []) {
  const chess = new Chess(fen);
  const p = POWER[key];
  const step = p.steps[picks.length];
  const own = ALL.filter(s => {
    const q = pieceAt(chess, s);
    return q && q.color === color;
  });
  switch (key) {
    case 'ora':
      return own.filter(s => enemyPawnsNear(chess, s, color, 1).length);
    case 'pistol':
      return own.filter(s => pieceAt(chess, s).type === 'p' && pistolTarget(chess, s, color));
    case 'awaken':
      return own.filter(s => pieceAt(chess, s).type === 'p');
    case 'blackflash':
      return ALL.filter(s => {
        const q = pieceAt(chess, s);
        return q && q.color !== color && q.type !== 'k' && around(s).some(a => {
          const r = pieceAt(chess, a);
          return r && r.color === color;
        });
      });
    case 'domain':
      return ALL.filter(s => [s, ...around(s)].some(a => {
        const q = pieceAt(chess, a);
        return q && q.color !== color && q.type !== 'k';
      }));
    case 'purple':
      if (step === 'own') return own.filter(s => pieceAt(chess, s).type !== 'k' && DIRS8.some(([dx, dy]) => rayFrom(s, dx, dy).some(r => { const q = pieceAt(chess, r); return q && q.type !== 'k' && q.color !== color; })));
      // step 2: any square along a ray that would erase at least one enemy piece
      return DIRS8.flatMap(([dx, dy]) => {
        const ray = rayFrom(picks[0], dx, dy);
        return ray.some(r => { const q = pieceAt(chess, r); return q && q.type !== 'k' && q.color !== color; }) ? ray : [];
      });
    case 'teleport':
      if (step === 'own') return own.filter(s => pieceAt(chess, s).type !== 'k');
      return ALL.filter(s => !pieceAt(chess, s) && !(pieceAt(chess, picks[0]).type === 'p' && (ry(s) === 1 || ry(s) === 8)));
    case 'clone':
      if (step === 'own') return own.filter(s => ['n', 'b'].includes(pieceAt(chess, s).type) && around(s).some(a => !pieceAt(chess, a)));
      return around(picks[0]).filter(a => !pieceAt(chess, a));
    default:
      return [];
  }
}

// Can the power be used at all right now?
export function usable(key, fen, color) {
  const p = POWER[key];
  if (key === 'timestop') return true;
  if (key === 'haki') {
    const chess = new Chess(fen);
    const k = myKing(chess, color);
    return !!k && enemyPawnsNear(chess, k, color, 2).length > 0;
  }
  return p.steps.length ? targets(key, fen, color, []).length > 0 : true;
}

// Rebuild a full FEN after the board was edited.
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
  // The player who used the power must not be left in check.
  const mine = newFen.split(' ');
  if (mine[1] !== color) {
    mine[1] = color;
    try {
      if (new Chess(mine.join(' ')).inCheck()) return 'That would leave your king in check.';
    } catch (e) {
      return 'That would leave your king in check.';
    }
  }
  return null;
}

/**
 * Apply a power. Returns { fen, from, to, removed: [{sq, piece}], text } or { error }.
 */
export function applyPower(key, fen, color, picks = []) {
  const chess = new Chess(fen);
  const removed = [];
  const kill = sq => {
    const q = chess.get(sq);
    if (q && q.type !== 'k') {
      chess.remove(sq);
      removed.push({ sq, piece: q });
    }
  };
  let from;
  let to;
  let text = '';
  switch (key) {
    case 'ora': {
      from = picks[0];
      enemyPawnsNear(chess, from, color, 1).forEach(kill);
      text = `punched out ${removed.length} pawn${removed.length === 1 ? '' : 's'}`;
      break;
    }
    case 'pistol': {
      from = picks[0];
      to = pistolTarget(chess, from, color);
      if (!to) return { error: 'Nothing to hit up that file.' };
      kill(to);
      text = `knocked out the ${NAME[removed[0].piece.type]} on ${to}`;
      break;
    }
    case 'haki': {
      from = myKing(chess, color);
      enemyPawnsNear(chess, from, color, 2).forEach(kill);
      text = `${removed.length} pawn${removed.length === 1 ? '' : 's'} fainted`;
      break;
    }
    case 'awaken': {
      from = to = picks[0];
      chess.remove(from);
      chess.put({ type: 'q', color }, from);
      text = `the pawn on ${from} became a queen`;
      break;
    }
    case 'blackflash': {
      to = picks[0];
      kill(to);
      text = `destroyed the ${NAME[removed[0].piece.type]} on ${to}`;
      break;
    }
    case 'domain': {
      to = picks[0];
      [to, ...around(to)].forEach(s => {
        const q = chess.get(s);
        if (q && q.color !== color) kill(s);
      });
      text = `wiped out ${removed.length} piece${removed.length === 1 ? '' : 's'}`;
      break;
    }
    case 'purple': {
      from = picks[0];
      const dx = Math.sign(fx(picks[1]) - fx(from));
      const dy = Math.sign(ry(picks[1]) - ry(from));
      rayFrom(from, dx, dy).forEach(kill);
      to = rayFrom(from, dx, dy).pop();
      text = `erased ${removed.length} piece${removed.length === 1 ? '' : 's'}`;
      break;
    }
    case 'teleport': {
      [from, to] = picks;
      const q = chess.get(from);
      chess.remove(from);
      chess.put(q, to);
      text = `teleported the ${NAME[q.type]} from ${from} to ${to}`;
      break;
    }
    case 'clone': {
      [from, to] = picks;
      const q = chess.get(from);
      chess.put({ type: q.type, color }, to);
      text = `made a clone of the ${NAME[q.type]} on ${to}`;
      break;
    }
    default:
      return { error: 'Unknown power.' };
  }
  const newFen = finalize(chess, fen, color, false);
  const err = validate(newFen, color);
  if (err) return { error: err };
  return { fen: newFen, from, to, removed, text };
}

const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
