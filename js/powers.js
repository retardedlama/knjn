// "Illegal" mode: rule-breaking powers inspired by anime fights, balanced
// by cost, cooldown, uses per game, range and which pieces they can affect.
// Every power can be dry-run (applyPower is pure), so the app can preview
// exactly what will happen before the player confirms.
//
// Board changes always end in a valid chess position (both kings stay, no
// pawns on the back ranks, castling rights recomputed, nobody can capture a
// king) so Stockfish can keep playing. Freezes, shields, commands and auras
// are enforced by limiting Stockfish's candidate moves (UCI "searchmoves").
//
// Fan tribute: technique names reference JoJo's Bizarre Adventure, One Piece,
// Jujutsu Kaisen, Dragon Ball, Naruto, Bleach, Death Note, Attack on Titan,
// Code Geass, Demon Slayer, Hunter x Hunter, Cyberpunk: Edgerunners, Mob Psycho 100, Re:Zero,
// Fullmetal Alchemist, Solo Leveling, Chainsaw Man and Frieren. Not affiliated with their creators.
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
const dist = (a, b) => Math.max(Math.abs(fx(a) - fx(b)), Math.abs(ry(a) - ry(b)));
const area = (sq, r) => ALL.filter(s => dist(s, sq) <= r);
const around = sq => area(sq, 1).filter(s => s !== sq);
const pawnOk = sq => ry(sq) !== 1 && ry(sq) !== 8;
const relRank = (sq, color) => (color === 'w' ? ry(sq) : 9 - ry(sq));
const LIGHT = ['p', 'n', 'b'];
const NOT_QUEEN = ['p', 'n', 'b', 'r'];

export const SERIES = {
  jojo: { name: 'JoJo', color: '#e0a321' },
  op: { name: 'One Piece', color: '#e2483d' },
  jjk: { name: 'Jujutsu Kaisen', color: '#7b5cff' },
  db: { name: 'Dragon Ball', color: '#ff8a1f' },
  naruto: { name: 'Naruto', color: '#f06d2f' },
  bleach: { name: 'Bleach', color: '#ff7eb6' },
  dn: { name: 'Death Note', color: '#9aa0a6' },
  aot: { name: 'Attack on Titan', color: '#b5894f' },
  geass: { name: 'Code Geass', color: '#e0213f' },
  ds: { name: 'Demon Slayer', color: '#ffc02e' },
  hxh: { name: 'Hunter x Hunter', color: '#3fbf5f' },
  edge: { name: 'Edgerunners', color: '#22e6b0' },
  mob: { name: 'Mob Psycho 100', color: '#ff4fd8' },
  rezero: { name: 'Re:Zero', color: '#a55cff' },
  fma: { name: 'Fullmetal Alchemist', color: '#38c8ff' },
  sl: { name: 'Solo Leveling', color: '#4c63ff' },
  csm: { name: 'Chainsaw Man', color: '#ff5a1f' },
  frieren: { name: 'Frieren', color: '#5fe0b8' },
};

export const TIERS = [
  { id: 1, name: 'Basic', range: '3–5⚡' },
  { id: 2, name: 'Strong', range: '6–10⚡' },
  { id: 3, name: 'Super', range: '11–15⚡' },
  { id: 4, name: 'Ultimate', range: '16–20⚡' },
];

// cd = cooldown in turns after use · uses = per game (omitted = unlimited)
// free = doesn't use up your turn · steps = what you tap, in order
export const POWERS = [
  // ---------- tier 1 · basic
  { key: 'observe', tier: 1, name: 'Observation Haki', series: 'op', cost: 3, cd: 2, free: true, steps: [],
    desc: 'See the future: shows the best move for you right now and the reply Stockfish is planning.', rules: ['Info only', 'Lasts until you move'] },
  { key: 'flashstep', tier: 1, name: 'Flash Step', series: 'bleach', cost: 3, cd: 3, steps: ['dest'],
    desc: 'Your king dashes up to 3 squares in a straight line to an empty square.', rules: ['King only', 'Range 3', 'No captures', 'Can’t land in check'] },
  { key: 'speech', tier: 1, name: 'Cursed Speech', series: 'jjk', cost: 4, cd: 3, steps: ['enemy'],
    desc: '“Don’t move.” Freezes one enemy piece.', rules: ['Queen 2 turns', 'Everything else 3 turns'] },
  { key: 'teleport', tier: 1, name: 'Instant Transmission', series: 'db', cost: 4, cd: 2, steps: ['own', 'dest'],
    desc: 'Teleport a pawn, knight, bishop or rook to an empty square nearby.', rules: ['Range 3', 'Not queen or king', 'Pawns can’t promote'] },
  { key: 'boogie', tier: 1, name: 'Boogie Woogie', series: 'jjk', cost: 5, cd: 3, steps: ['own', 'swap'],
    desc: 'Clap: swap one of your pieces with any other piece close to it, yours or the enemy’s.', rules: ['Range 3', 'No kings'] },
  { key: 'hand', tier: 1, name: 'The Hand', series: 'jojo', cost: 5, cd: 3, steps: ['own', 'pull'],
    desc: 'Erase the space between: drag the first enemy piece in a line right next to your piece.', rules: ['Range 4', 'Pawns & minor pieces'] },
  // ---------- tier 2 · strong
  { key: 'rewind', tier: 2, name: 'Bites the Dust', series: 'jojo', cost: 6, cd: 4, uses: 2, free: true, steps: [],
    desc: 'Rewind time one round: your last move and Stockfish’s reply never happened.', rules: ['Clears active effects'] },
  { key: 'blackflash', tier: 2, name: 'Black Flash', series: 'jjk', cost: 6, cd: 3, steps: ['enemy'],
    desc: 'Destroy an enemy pawn, knight or bishop next to one of your pieces, and get 2⚡ back.', rules: ['Touch range', 'Pawns & minor pieces', '+2⚡ refund'] },
  { key: 'geass', tier: 2, name: 'Geass', series: 'geass', cost: 7, cd: 5, steps: ['enemy'],
    desc: '“Obey me.” Stockfish’s next move must be made with the piece you choose.', rules: ['1 turn', 'Fails if that piece can’t move'] },
  { key: 'infinity', tier: 2, name: 'Infinity', series: 'jjk', cost: 7, cd: 6, free: true, steps: [],
    desc: 'Limitless: no enemy piece can move next to your king.', rules: ['3 turns'] },
  { key: 'clone', tier: 2, name: 'Shadow Clone', series: 'naruto', cost: 7, cd: 5, steps: ['own', 'adjacent'],
    desc: 'Make a copy of a knight or bishop next to it. The clone disappears after 6 turns.', rules: ['Knights & bishops', 'Temporary: 6 turns'] },
  { key: 'transfig', tier: 2, name: 'Idle Transfiguration', series: 'jjk', cost: 8, cd: 5, steps: ['enemy'],
    desc: 'Touch an enemy piece to reshape its soul one level down: rook → knight, knight or bishop → pawn.', rules: ['Touch range', 'Not the queen'] },
  { key: 'kamehameha', tier: 2, name: 'Kamehameha', series: 'db', cost: 8, cd: 4, steps: ['own', 'beam'],
    desc: 'A beam from your piece destroys the first enemy piece in a line. A queen survives but is blasted back.', rules: ['Blocked by your pieces', 'Queen: knocked back'] },
  { key: 'getsuga', tier: 2, name: 'Getsuga Tensho', series: 'bleach', cost: 8, cd: 5, steps: ['rank'],
    desc: 'A crescent slash along a rank destroys up to 3 enemy pawns, knights or bishops on it, nearest to where you aim.', rules: ['Pawns & minor pieces', 'Max 3'] },
  { key: 'killerqueen', tier: 2, name: 'Killer Queen', series: 'jojo', cost: 8, cd: 6, steps: ['enemy'],
    desc: 'Touch an enemy piece and turn it into a bomb: if it moves in the next 4 turns, it explodes.', rules: ['Touch range', 'Not the king', '4 turns'] },
  { key: 'titan', tier: 2, name: 'Titan Shift', series: 'aot', cost: 8, uses: 1, steps: ['own'],
    desc: 'One of your pawns transforms into a rook, and the blast of the transformation destroys enemy pawns next to it.', rules: ['Pawn on your half', 'Blast hits adjacent pawns', 'Once per game'] },
  { key: 'amaterasu', tier: 2, name: 'Amaterasu', series: 'naruto', cost: 9, cd: 5, uses: 2, steps: ['enemy'],
    desc: 'Black flames that never go out: the piece burns away after 3 turns, wherever it runs.', rules: ['Not the queen', 'Burns in 3 turns', '2 per game'] },
  { key: 'timestop', tier: 2, name: 'The World', series: 'jojo', cost: 9, uses: 1, free: true, steps: [],
    desc: 'Time stops: make two moves in a row.', rules: ['Can’t capture rooks or queens while time is stopped', 'Check ends it', 'Once per game'] },
  { key: 'domain', tier: 2, name: 'Infinite Void', series: 'jjk', cost: 10, uses: 1, steps: ['square'],
    desc: 'Domain Expansion: every enemy piece in the 3×3 area is frozen.', rules: ['3×3 area', '2 turns', 'Once per game'] },
  { key: 'sandevistan', tier: 2, name: 'Sandevistan', series: 'edge', cost: 3, scalable: true, cd: 6, free: true, steps: ['own'],
    desc: 'Overclock a pawn: the world slows to a crawl and it dashes one square at a time in any direction, like a king, leaving a trail of afterimages. 3⚡ starts it with 1 step; every extra ⚡ you put in adds one more. Plan the whole path square by square, then Confirm and it dashes through in one go.', rules: ['3⚡ = 1 step, +1 step per extra ⚡', 'Pawns only', 'Steps like a king', 'Plan the path, then Confirm', 'Not onto its own back rank', 'No energy while overclocked', 'Can’t capture rooks or queens', 'Promotion or check ends it'] },
  { key: 'rasengan', tier: 2, name: 'Rasengan', series: 'naruto', cost: 8, cd: 4, steps: ['enemy'],
    desc: 'A spinning sphere grinds an enemy piece next to yours into dust, and the blast pushes the enemy pieces around it one square away.', rules: ['Touch range', 'Not the queen', 'Pushes neighbours'] },
  { key: 'shambles', tier: 2, name: 'Room: Shambles', series: 'op', cost: 7, cd: 4, steps: ['enemy', 'swap2'],
    desc: 'Open a Room and rearrange the enemy: two enemy pieces within 3 squares of each other trade places.', rules: ['Two enemy pieces', 'Within 3 squares', 'Not the king', 'Different kinds'] },
  { key: 'psycho', tier: 2, name: 'Psychokinesis', series: 'mob', cost: 7, cd: 4, steps: ['enemy', 'dest'],
    desc: 'Lift an enemy piece with your mind and drop it on any empty square up to 2 squares away.', rules: ['Pawns, knights, bishops, rooks', 'Range 2', 'Empty squares only'] },
  { key: 'chain', tier: 2, name: 'Judgment Chain', series: 'hxh', cost: 6, cd: 4, steps: ['enemy'],
    desc: 'Bind an enemy piece with a chain of judgment: if it captures anything in the next 5 turns, the chain kills it right after.', rules: ['Any piece but the king', 'Lasts 5 turns', 'Triggers on a capture'] },
  { key: 'alchemy', tier: 2, name: 'Equivalent Exchange', series: 'fma', cost: 9, cd: 5, steps: ['own', 'trade'],
    desc: 'Clap and transmute: one of your pieces is given up to destroy an enemy piece of equal value anywhere on the board.', rules: ['Equal value only', 'Knight = bishop', 'Any distance', 'Not kings'] },
  { key: 'bang', tier: 2, name: 'Bang', series: 'csm', cost: 8, cd: 5, steps: [],
    desc: 'Point a finger and say it: the piece Stockfish moved last bursts apart, wherever it is. A queen is only pinned down for 2 turns.', rules: ['Stockfish’s last-moved piece', 'Any distance, no aiming', 'Queen: frozen 2 turns', 'Not the king'] },
  { key: 'red', tier: 2, name: 'Reversal: Red', series: 'jjk', cost: 9, cd: 5, steps: ['own', 'push'],
    desc: 'A blast of repelling force hurls an enemy piece that’s in line with yours 3 squares away. If it crashes into another piece, both are destroyed; thrown off the board, it’s gone.', rules: ['Enemy within 3 squares in a line', 'Thrown 3 squares', 'Crash destroys both (kings survive)', 'Can hit your pieces too'] },
  { key: 'fusion', tier: 2, name: 'Fusion Dance', series: 'db', cost: 8, cd: 6, uses: 2, steps: ['own', 'fuse'],
    desc: 'Two of your pieces side by side fuse into one stronger warrior: two pawns become a knight, a pawn and a knight or bishop become a rook, anything bigger becomes a queen.', rules: ['Two adjacent pieces', 'Not kings or queens', 'Lands on the first piece', '2 per game'] },
  { key: 'thunderclap', tier: 2, name: 'Thunderclap and Flash', series: 'ds', cost: 8, cd: 5, steps: ['own', 'dest'],
    desc: 'Thunder Breathing, First Form: a knight or bishop dashes in a straight line and cuts down the first enemy pawn, knight or bishop in its path.', rules: ['Knights & bishops', 'Any direction', 'Range 6', 'Path must be clear'] },
  // ---------- tier 3 · super
  { key: 'flare', tier: 3, name: 'Solar Flare', series: 'db', cost: 11, cd: 6, uses: 2, free: true, steps: [],
    desc: 'Blind Stockfish: its next move is a random legal move.', rules: ['1 turn', '2 per game'] },
  { key: 'saiyan', tier: 3, name: 'Super Saiyan', series: 'db', cost: 11, cd: 6, steps: ['own'],
    desc: 'Power up a piece one level: knight or bishop → rook, rook → queen.', rules: ['One level only'] },
  { key: 'susanoo', tier: 3, name: 'Susanoo', series: 'naruto', cost: 11, uses: 2, free: true, steps: [],
    desc: 'A giant spectral warrior guards your king: pieces next to your king can’t be captured.', rules: ['2 turns', '2 per game'] },
  { key: 'kamui', tier: 3, name: 'Kamui', series: 'naruto', cost: 11, cd: 6, steps: ['enemy'],
    desc: 'Send an enemy piece to another dimension. It returns to its square after 3 turns (if the square is free).', rules: ['Not the queen', '3 turns'] },
  { key: 'gear5', tier: 3, name: 'Gear 5', series: 'op', cost: 12, uses: 1, steps: ['own'],
    desc: 'A pawn that has crossed into enemy territory awakens into a queen.', rules: ['Pawn on the enemy half', 'Once per game'] },
  { key: 'bankai', tier: 3, name: 'Bankai', series: 'bleach', cost: 12, uses: 1, steps: [],
    desc: 'All your pawns surge one square forward at once.', rules: ['No promotions', 'Once per game'] },
  { key: 'quake', tier: 3, name: 'Tremor Tremor', series: 'op', cost: 12, uses: 1, steps: [],
    desc: 'Crack the air: every enemy pawn is shaken one square back toward its own side.', rules: ['Once per game'] },
  { key: 'iceage', tier: 3, name: 'Ice Age', series: 'op', cost: 12, uses: 1, steps: ['square'],
    desc: 'Freeze every enemy piece on that square’s rank and file.', rules: ['2 turns', 'Once per game'] },
  { key: 'chibaku', tier: 3, name: 'Chibaku Tensei', series: 'naruto', cost: 13, uses: 1, steps: ['square'],
    desc: 'A gravity core pulls nearby enemy pieces one square toward it and traps them.', rules: ['5×5 area', 'Trapped 2 turns', 'Once per game'] },
  { key: 'deathnote', tier: 3, name: 'Death Note', series: 'dn', cost: 14, uses: 1, steps: ['enemy'],
    desc: 'Write its name: erase any enemy piece on the board.', rules: ['Not the queen', 'Once per game'] },
  { key: 'sharingan', tier: 3, name: 'Sharingan', series: 'naruto', cost: 14, uses: 1, steps: ['enemy'],
    desc: 'Genjutsu: an enemy pawn, knight or bishop joins your side.', rules: ['Pawns & minor pieces', 'Once per game'] },
  { key: 'ger', tier: 3, name: 'Gold Experience Requiem', series: 'jojo', cost: 14, uses: 1, free: true, steps: [],
    desc: 'Return to zero: Stockfish’s last move never reaches reality, and it’s still your turn.', rules: ['Once per game'] },
  { key: 'conqueror', tier: 3, name: "Conqueror's Haki", series: 'op', cost: 15, uses: 1, steps: [],
    desc: 'Overwhelming will: every enemy piece except the king is paralysed. Only the king may move.', rules: ['1 turn', 'Once per game'] },
  { key: 'shinra', tier: 3, name: 'Shinra Tensei', series: 'naruto', cost: 13, uses: 2, steps: [],
    desc: 'Almighty Push: every enemy piece within 2 squares of your king is blasted one square away. Pieces pushed off the board are destroyed.', rules: ['Around your king (5×5)', 'Blocked pieces stay', '2 per game'] },
  { key: 'jajanken', tier: 3, name: 'Jajanken: Rock', series: 'hxh', cost: 14, uses: 1, steps: ['own', 'enemy'],
    desc: '“First comes rock!” One of your pieces smashes an enemy piece next to it, even the queen. Your piece is exhausted and can’t move next turn.', rules: ['Touch range', 'Anything but the king', 'Exhausted 1 turn', 'Once per game'] },
  { key: 'arise', tier: 3, name: 'Arise', series: 'sl', cost: 12, cd: 6, steps: ['shadow'],
    desc: 'The last enemy piece you captured rises from its shadow as your soldier, next to where it fell. The shadow fades after 6 turns.', rules: ['Last piece you captured', 'Next to where it fell', 'Lasts 6 turns', 'Each fallen piece rises once'] },
  { key: 'rbd', tier: 3, name: 'Return by Death', series: 'rezero', cost: 12, uses: 1, free: true, steps: [],
    desc: 'Set a checkpoint in time. If you are checkmated in the next 10 turns, you return to this exact moment instead.', rules: ['Once per game', 'Lasts 10 turns', 'Only checkmate triggers it', 'Free action'] },
  { key: 'zoltraak', tier: 3, name: 'Zoltraak', series: 'frieren', cost: 15, uses: 1, steps: ['own'],
    desc: 'The killing magic: your piece fires bolts in all 8 directions at once. Each bolt destroys the first enemy piece it reaches within 3 squares.', rules: ['8 directions, range 3', 'Blocked by any piece', 'Not queens or kings', 'Once per game'] },
  { key: 'gates', tier: 3, name: 'Eight Gates: Night Guy', series: 'naruto', cost: 14, uses: 1, steps: ['own', 'line'],
    desc: 'Open the eighth gate: your piece charges in a straight line to the edge of the board and tears through every enemy piece in its path, then burns out and can’t move for 2 turns.', rules: ['Knight, bishop, rook or queen', 'Any of 8 directions', 'Stops before your pieces and kings', 'Exhausted 2 turns', 'Once per game'] },
  { key: 'diamond', tier: 3, name: 'Crazy Diamond', series: 'jojo', cost: 12, uses: 1, steps: ['restore'],
    desc: 'Restore what was broken: the last piece Stockfish captured from you is rebuilt on its square, or right next to it, and fights again.', rules: ['Your last lost piece', 'On its square or next to it', 'Permanent', 'Once per game'] },
  // ---------- tier 4 · ultimate
  { key: 'purple', tier: 4, name: 'Hollow Purple', series: 'jjk', cost: 16, uses: 1, steps: ['own', 'ray'],
    desc: 'Red and blue merge into imaginary mass: a beam erases every piece in a line.', rules: ['Hits your pieces too', 'Kings survive', 'Once per game'] },
  { key: 'spiritbomb', tier: 4, name: 'Spirit Bomb', series: 'db', cost: 16, uses: 1, steps: ['square'],
    desc: 'Gather energy above a square. 3 turns later it falls and erases everything in the 3×3 area.', rules: ['Hits your pieces too', 'Lands in 3 turns', 'Once per game'] },
  { key: 'ultra', tier: 4, name: 'Ultra Instinct', series: 'db', cost: 17, uses: 1, free: true, steps: [],
    desc: 'Your body moves on its own: none of your pieces can be captured.', rules: ['3 turns', 'Once per game'] },
  { key: 'heaven', tier: 4, name: 'Made in Heaven', series: 'jojo', cost: 18, uses: 1, free: true, steps: [],
    desc: 'Time accelerates: make three moves in a row.', rules: ['Can’t capture rooks or queens while it lasts', 'Check ends it', 'Once per game'] },
  { key: 'rumbling', tier: 4, name: 'The Rumbling', series: 'aot', cost: 18, uses: 1, steps: [],
    desc: 'The walls march: every enemy pawn is trampled, and so are your pawns past the middle.', rules: ['Hits your far pawns too', 'Once per game'] },
  { key: 'shrine', tier: 4, name: 'Malevolent Shrine', series: 'jjk', cost: 19, uses: 1, steps: ['square'],
    desc: 'Domain Expansion: everything in the 5×5 area is sliced apart.', rules: ['5×5 area', 'Hits your pieces too', 'Kings survive', 'Once per game'] },
  { key: 'tsukuyomi', tier: 4, name: 'Infinite Tsukuyomi', series: 'naruto', cost: 20, uses: 1, steps: [],
    desc: 'The whole enemy army falls into a dream: only their king can move.', rules: ['2 turns', 'Once per game'] },
];

export const POWER = Object.fromEntries(POWERS.map(p => [p.key, p]));

// game history some powers need ({ type, sq } each): `fallen` = the last enemy piece you
// captured that hasn't risen yet, `last` = the piece Stockfish moved last, `lost` = the last
// piece Stockfish captured from you that hasn't been restored
let HIST = { fallen: null, last: null, lost: null };
export function setHistory(h) {
  HIST = { fallen: null, last: null, lost: null, ...h };
}
const HIST_POWERS = ['arise', 'bang', 'diamond'];

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

// ---------------------------------------------------------------- helpers

const at = (chess, sq) => chess.get(sq) || null;
const isOwn = (chess, sq, color) => !!at(chess, sq) && at(chess, sq).color === color;
const isEnemy = (chess, sq, color, types = ['p', 'n', 'b', 'r', 'q']) => {
  const p = at(chess, sq);
  return !!p && p.color !== color && types.includes(p.type);
};
const kingOf = (chess, color) => chess.findPiece({ type: 'k', color })[0];

function rayFrom(sq, dx, dy, max = 8) {
  const out = [];
  let x = fx(sq) + dx;
  let y = ry(sq) + dy;
  while (sqAt(x, y) && out.length < max) {
    out.push(sqAt(x, y));
    x += dx;
    y += dy;
  }
  return out;
}

function pulls(chess, from, color) {
  const out = [];
  for (const [dx, dy] of DIRS8) {
    const ray = rayFrom(from, dx, dy, 4);
    const i = ray.findIndex(s => at(chess, s));
    if (i < 1) continue;
    const q = at(chess, ray[i]);
    if (q.color === color || !LIGHT.includes(q.type)) continue;
    if (q.type === 'p' && !pawnOk(ray[0])) continue;
    out.push({ target: ray[i], dest: ray[0] });
  }
  return out;
}

function beams(chess, from, color) {
  const out = [];
  for (const [dx, dy] of DIRS8) {
    const ray = rayFrom(from, dx, dy);
    const i = ray.findIndex(s => at(chess, s));
    if (i < 0) continue;
    const q = at(chess, ray[i]);
    if (q.color === color || q.type === 'k') continue;
    out.push({ target: ray[i], dx, dy, ray: ray.slice(0, i + 1) });
  }
  return out;
}

function swapPartners(chess, a) {
  const pa = at(chess, a);
  return area(a, 3).filter(s => {
    const b = at(chess, s);
    if (!b || s === a || b.type === 'k') return false;
    if (b.type === pa.type && b.color === pa.color) return false;
    if (pa.type === 'p' && !pawnOk(s)) return false;
    if (b.type === 'p' && !pawnOk(a)) return false;
    return true;
  });
}

function dashes(chess, from, color) {
  const out = [];
  for (const [dx, dy] of DIRS8) {
    const ray = rayFrom(from, dx, dy, 6);
    const i = ray.findIndex(s => at(chess, s));
    if (i < 0) continue;
    if (isEnemy(chess, ray[i], color, LIGHT)) out.push({ target: ray[i], path: ray.slice(0, i + 1) });
  }
  return out;
}

// Shambles: enemy pieces near `a` it can trade places with
function shamblesPartners(chess, a) {
  const pa = at(chess, a);
  return area(a, 3).filter(s => {
    const b = at(chess, s);
    if (!b || s === a || b.color !== pa.color || b.type === 'k' || b.type === pa.type) return false;
    if (pa.type === 'p' && !pawnOk(s)) return false;
    if (b.type === 'p' && !pawnOk(a)) return false;
    return true;
  });
}

// Psychokinesis: empty squares within 2 an enemy piece can be dropped on
function psychoDrops(chess, from) {
  const q = at(chess, from);
  return area(from, 2).filter(s => s !== from && !at(chess, s) && !(q.type === 'p' && !pawnOk(s)));
}

// Arise: where the fallen piece can rise (its square, or next to it)
function shadowSquares(chess) {
  const f = HIST.fallen;
  if (!f) return [];
  return area(f.sq, 1).filter(s => !at(chess, s) && !(f.type === 'p' && !pawnOk(s)));
}

// Bang: the piece Stockfish moved last, if it's still standing where it landed
function bangTarget(chess, color) {
  const l = HIST.last;
  if (!l) return null;
  const q = at(chess, l.sq);
  return q && q.color !== color && q.type !== 'k' && q.type === l.type ? l.sq : null;
}

// Reversal Red: enemy pieces within 3 squares in a straight line, nothing in between
function redTargets(chess, from, color) {
  const out = [];
  for (const [dx, dy] of DIRS8) {
    const ray = rayFrom(from, dx, dy, 3);
    const i = ray.findIndex(s => at(chess, s));
    if (i >= 0 && isEnemy(chess, ray[i], color)) out.push({ target: ray[i], dx, dy });
  }
  return out;
}

// where a piece thrown 3 squares from `sq` ends up: it lands, crashes into a piece, or flies off
function redFlight(chess, sq, dx, dy) {
  const path = [];
  for (let i = 1; i <= 3; i++) {
    const s = sqAt(fx(sq) + dx * i, ry(sq) + dy * i);
    if (!s) return { path, off: true };
    if (at(chess, s)) return { path, crash: s };
    path.push(s);
  }
  return { path, land: path[path.length - 1] };
}

// Zoltraak: in each direction, the first piece within 3 squares is hit if it's an enemy
// pawn, knight, bishop or rook
function zoltraakRays(chess, from, color) {
  return DIRS8.map(([dx, dy]) => {
    const ray = rayFrom(from, dx, dy, 3);
    const i = ray.findIndex(s => at(chess, s));
    const hit = i >= 0 && isEnemy(chess, ray[i], color, NOT_QUEEN) ? ray[i] : null;
    return { dx, dy, path: i >= 0 ? ray.slice(0, i + 1) : ray, hit };
  });
}

// Eight Gates: the charge runs to the edge of the board, stopping before your own pieces
// and kings; only directions that tear through at least one enemy piece count
function gatesPath(chess, from, color, dx, dy) {
  const path = [];
  for (const s of rayFrom(from, dx, dy)) {
    const q = at(chess, s);
    if (q && (q.color === color || q.type === 'k')) break;
    path.push(s);
  }
  return path;
}
function gatesLines(chess, from, color) {
  return DIRS8.map(([dx, dy]) => gatesPath(chess, from, color, dx, dy)).filter(path => path.some(s => at(chess, s)));
}

// Fusion Dance: two pawns → knight, pawn + minor → rook, anything bigger → queen
const FUSE_OK = ['p', 'n', 'b', 'r'];
const fusedType = (a, b) => (VALUE[a] + VALUE[b] >= 6 ? 'q' : VALUE[a] + VALUE[b] >= 4 ? 'r' : 'n');
const fusable = (chess, sq, color) => isOwn(chess, sq, color) && FUSE_OK.includes(at(chess, sq).type);

// Crazy Diamond: where your lost piece can be rebuilt (its square, or next to it)
function restoreSquares(chess) {
  const l = HIST.lost;
  if (!l) return [];
  return area(l.sq, 1).filter(s => !at(chess, s) && !(l.type === 'p' && !pawnOk(s)));
}

function touching(chess, sq, color) {
  return around(sq).some(s => isOwn(chess, s, color));
}

function quakeMoves(chess, color) {
  const enemy = other(color);
  const back = enemy === 'w' ? -1 : 1;
  const occupied = new Set(ALL.filter(s => at(chess, s)));
  const pawns = ALL.filter(s => at(chess, s) && at(chess, s).color === enemy && at(chess, s).type === 'p');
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

function bankaiMoves(chess, color) {
  const dir = color === 'w' ? 1 : -1;
  const occupied = new Set(ALL.filter(s => at(chess, s)));
  const pawns = ALL.filter(s => isOwn(chess, s, color) && at(chess, s).type === 'p').sort((a, b) => (ry(b) - ry(a)) * dir);
  const out = [];
  for (const s of pawns) {
    const dest = sqAt(fx(s), ry(s) + dir);
    if (!dest || !pawnOk(dest) || occupied.has(dest)) continue;
    occupied.delete(s);
    occupied.add(dest);
    out.push([s, dest]);
  }
  return out;
}

function exposed(fen, side) {
  const parts = fen.split(' ');
  parts[1] = side;
  parts[3] = '-';
  try {
    return new Chess(parts.join(' ')).inCheck();
  } catch (e) {
    return true;
  }
}

// remove pieces one by one; skip any removal that would leave `guard`'s king capturable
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

function finalize(chess, origFen, color) {
  const parts = chess.fen().split(' ');
  const orig = origFen.split(' ');
  const full = Number(orig[5]) + (color === 'b' ? 1 : 0);
  return [parts[0], other(color), fixCastling(chess, orig[2]), '-', 0, full].join(' ');
}

/**
 * Sandevistan: the overclocked pawn steps one square in any direction, like a
 * king. It can't step onto its own back rank, reaching the far rank promotes it,
 * it can take anything but kings, rooks and queens, and can't leave its own king
 * in check.
 */
export function sandySteps(fen, from, color, promotion = 'q') {
  const chess = new Chess(fen);
  const q = chess.get(from);
  if (!q || q.color !== color || q.type !== 'p') return [];
  const ownBack = color === 'w' ? '1' : '8';
  const farRank = color === 'w' ? '8' : '1';
  const out = [];
  for (const to of around(from)) {
    if (to[1] === ownBack) continue;
    const t = chess.get(to);
    if (t && (t.color === color || t.type === 'k' || t.type === 'r' || t.type === 'q')) continue;
    const promo = to[1] === farRank ? promotion : null;
    const c = new Chess(fen);
    c.remove(from);
    if (t) c.remove(to);
    c.put(promo ? { type: promo, color } : q, to);
    const after = finalize(c, fen, color);
    if (validate(after, color)) continue;
    out.push({ from, to, after, piece: 'p', promotion: promo || undefined, captured: t ? t.type : undefined, check: exposed(after, other(color)) });
  }
  return out;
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
  if (exposed(newFen, color)) return 'That would leave your king in check.';
  return null;
}

// ---------------------------------------------------------------- targets

/**
 * Squares the player may tap for the next step of a power. Only squares that
 * lead to a valid result are offered (no illegal positions, no exposed king).
 */
const targetCache = new Map();
export function targets(key, fen, color, picks = []) {
  const id = [key, fen, color, ...picks, HIST_POWERS.includes(key) ? JSON.stringify(HIST) : ''].join('|');
  if (targetCache.has(id)) return targetCache.get(id);
  const steps = POWER[key].steps.length;
  const works = list => {
    try {
      return !applyPower(key, fen, color, list).error;
    } catch (e) {
      return false;
    }
  };
  let list = rawTargets(key, fen, color, picks);
  if (picks.length === steps - 1) list = list.filter(s => works([...picks, s]));
  else if (picks.length === steps - 2) list = list.filter(s => rawTargets(key, fen, color, [...picks, s]).some(t => works([...picks, s, t])));
  if (targetCache.size > 200) targetCache.clear();
  targetCache.set(id, list);
  return list;
}

function rawTargets(key, fen, color, picks = []) {
  const chess = new Chess(fen);
  const step = POWER[key].steps[picks.length];
  const own = ALL.filter(s => isOwn(chess, s, color));
  const ownType = types => own.filter(s => types.includes(at(chess, s).type));
  const enemy = types => ALL.filter(s => isEnemy(chess, s, color, types));
  switch (key) {
    case 'flashstep': {
      const k = kingOf(chess, color);
      return DIRS8.flatMap(([dx, dy]) => rayFrom(k, dx, dy, 3)).filter(s => {
        if (at(chess, s)) return false;
        const c = new Chess(fen);
        const kq = c.get(k);
        c.remove(k);
        c.put(kq, s);
        return !exposed(c.fen(), color);
      });
    }
    case 'speech':
    case 'amaterasu':
    case 'kamui':
    case 'deathnote':
      return key === 'speech' ? enemy(['p', 'n', 'b', 'r', 'q']) : enemy(NOT_QUEEN);
    case 'teleport':
      if (step === 'own') return ownType(NOT_QUEEN);
      return area(picks[0], 3).filter(s => !at(chess, s) && !(at(chess, picks[0]).type === 'p' && !pawnOk(s)));
    case 'boogie':
      if (step === 'own') return own.filter(s => at(chess, s).type !== 'k' && swapPartners(chess, s).length);
      return swapPartners(chess, picks[0]);
    case 'hand':
      if (step === 'own') return own.filter(s => pulls(chess, s, color).length);
      return pulls(chess, picks[0], color).map(p => p.target);
    case 'blackflash':
      return enemy(LIGHT).filter(s => touching(chess, s, color));
    case 'geass': {
      const their = new Chess(swapTurn(fen));
      const movers = new Set(their.moves({ verbose: true }).map(m => m.from));
      return enemy(NOT_QUEEN.concat('q')).filter(s => movers.has(s));
    }
    case 'clone':
      if (step === 'own') return ownType(['n', 'b']).filter(s => around(s).some(a => !at(chess, a)));
      return around(picks[0]).filter(a => !at(chess, a));
    case 'transfig':
      return enemy(['n', 'b', 'r']).filter(s => touching(chess, s, color) && (at(chess, s).type === 'r' || pawnOk(s)));
    case 'kamehameha':
      if (step === 'own') return own.filter(s => at(chess, s).type !== 'k' && beams(chess, s, color).length);
      return beams(chess, picks[0], color).map(b => b.target);
    case 'getsuga':
      return ALL.filter(s => ALL.some(e => e[1] === s[1] && isEnemy(chess, e, color, LIGHT)));
    case 'killerqueen':
      return enemy(NOT_QUEEN.concat('q')).filter(s => touching(chess, s, color));
    case 'titan':
      return ownType(['p']).filter(s => relRank(s, color) <= 4);
    case 'domain':
      return ALL.filter(s => area(s, 1).some(a => isEnemy(chess, a, color)));
    case 'saiyan':
      return ownType(['n', 'b', 'r']);
    case 'gear5':
      return ownType(['p']).filter(s => relRank(s, color) >= 5);
    case 'iceage':
      return ALL.filter(s => ALL.some(e => (e[0] === s[0] || e[1] === s[1]) && isEnemy(chess, e, color)));
    case 'chibaku':
    case 'shrine':
      return ALL.filter(s => area(s, 2).some(a => isEnemy(chess, a, color)));
    case 'sharingan':
      return enemy(LIGHT);
    case 'purple':
      if (step === 'own') return own.filter(s => at(chess, s).type !== 'k' && DIRS8.some(([dx, dy]) => rayFrom(s, dx, dy).some(r => isEnemy(chess, r, color))));
      return DIRS8.flatMap(([dx, dy]) => {
        const ray = rayFrom(picks[0], dx, dy);
        return ray.some(r => isEnemy(chess, r, color)) ? ray : [];
      });
    case 'spiritbomb':
      return ALL.filter(s => area(s, 1).some(a => isEnemy(chess, a, color)));
    case 'sandevistan':
      return ownType(['p']).filter(s => sandySteps(fen, s, color).length);
    case 'rasengan':
      return enemy(NOT_QUEEN).filter(s => touching(chess, s, color));
    case 'thunderclap':
      if (step === 'own') return ownType(['n', 'b']).filter(s => dashes(chess, s, color).length);
      return dashes(chess, picks[0], color).map(d => d.target);
    case 'jajanken':
      if (step === 'own') return own.filter(s => at(chess, s).type !== 'k' && around(s).some(a => isEnemy(chess, a, color)));
      return around(picks[0]).filter(a => isEnemy(chess, a, color));
    case 'shambles':
      if (step === 'enemy') return enemy(['p', 'n', 'b', 'r', 'q']).filter(s => shamblesPartners(chess, s).length);
      return shamblesPartners(chess, picks[0]);
    case 'psycho':
      if (step === 'enemy') return enemy(NOT_QUEEN).filter(s => psychoDrops(chess, s).length);
      return psychoDrops(chess, picks[0]);
    case 'chain':
      return enemy(['p', 'n', 'b', 'r', 'q']);
    case 'alchemy': {
      const worth = sq => VALUE[at(chess, sq).type];
      if (step === 'own') return own.filter(s => at(chess, s).type !== 'k' && enemy(['p', 'n', 'b', 'r', 'q']).some(e => worth(e) === worth(s)));
      return enemy(['p', 'n', 'b', 'r', 'q']).filter(e => worth(e) === worth(picks[0]));
    }
    case 'arise':
      return shadowSquares(chess);
    case 'red':
      if (step === 'own') return own.filter(s => at(chess, s).type !== 'k' && redTargets(chess, s, color).length);
      return redTargets(chess, picks[0], color).map(t => t.target);
    case 'fusion':
      if (step === 'own') return own.filter(s => fusable(chess, s, color) && around(s).some(a => fusable(chess, a, color)));
      return around(picks[0]).filter(a => fusable(chess, a, color));
    case 'zoltraak':
      return own.filter(s => at(chess, s).type !== 'k' && zoltraakRays(chess, s, color).some(x => x.hit));
    case 'gates':
      if (step === 'own') return ownType(['n', 'b', 'r', 'q']).filter(s => gatesLines(chess, s, color).length);
      return gatesLines(chess, picks[0], color).flat();
    case 'diamond':
      return restoreSquares(chess);
    default:
      return [];
  }
}

/** Is the power usable at all right now? (history-based ones are checked by the app) */
export function usable(key, fen, color) {
  const chess = new Chess(fen);
  switch (key) {
    case 'observe':
    case 'timestop':
    case 'heaven':
    case 'rewind':
    case 'ger':
    case 'flare':
    case 'infinity':
    case 'ultra':
    case 'rbd':
      return true;
    case 'susanoo':
      return around(kingOf(chess, color)).some(s => isOwn(chess, s, color) && at(chess, s).type !== 'k');
    case 'bankai':
      return bankaiMoves(chess, color).length > 0;
    case 'quake':
      return quakeMoves(chess, color).length > 0;
    case 'rumbling':
      return ALL.some(s => isEnemy(chess, s, color, ['p']));
    case 'shinra':
      return area(kingOf(chess, color), 2).some(s => isEnemy(chess, s, color));
    case 'conqueror':
    case 'tsukuyomi':
      return ALL.some(s => isEnemy(chess, s, color));
    case 'bang':
      return !!bangTarget(chess, color) && !applyPower(key, fen, color).error;
    default:
      return targets(key, fen, color, []).length > 0;
  }
}

// ---------------------------------------------------------------- apply

/**
 * Apply (or preview) a power. Pure: returns a description of the result.
 * { fen, keepTurn, from, to, removed, moved, converted, transformed, area,
 *   freeze:[{sq,turns}], shields:[{sq,turns}], globalShield, aura, command,
 *   temp, burn, bomb, mark, banish, blind, extraMoves, refund, undo, observe, text }
 */
export function applyPower(key, fen, color, picks = [], opts = {}) {
  const chess = new Chess(fen);
  const r = { keepTurn: false, removed: [], moved: [], converted: [], transformed: [], area: [], freeze: [], shields: [], text: '' };
  const pName = sq => NAME[chess.get(sq).type];
  const free = extra => ({ ...r, fen, keepTurn: true, ...extra });
  switch (key) {
    case 'observe':
      return free({ observe: true, text: 'you see the next moves' });
    case 'infinity': {
      const k = kingOf(chess, color);
      return free({ to: k, area: around(k), aura: 3, text: 'nothing can approach your king for 3 turns' });
    }
    case 'susanoo': {
      const k = kingOf(chess, color);
      const list = around(k).filter(s => isOwn(chess, s, color));
      return free({ to: k, area: list, shields: list.map(sq => ({ sq, turns: 2, kind: 'susanoo' })), text: `${list.length} pieces around your king are protected for 2 turns` });
    }
    case 'ultra': {
      const own = ALL.filter(s => isOwn(chess, s, color));
      return free({ area: own, globalShield: 3, text: 'none of your pieces can be captured for 3 turns' });
    }
    case 'flare':
      return free({ blind: 1, text: 'Stockfish is blinded: its next move is random' });
    case 'timestop':
      return free({ extraMoves: 2, text: 'time has stopped: make two moves in a row' });
    case 'heaven':
      return free({ extraMoves: 3, text: 'time accelerates: make three moves in a row' });
    case 'rewind':
      return free({ undo: 'round', text: 'time rewound one round' });
    case 'ger':
      return free({ undo: 'opponent', text: 'Stockfish’s last move returned to zero' });
    case 'rbd':
      return free({ checkpoint: 10, area: [kingOf(chess, color)], to: kingOf(chess, color), text: 'a checkpoint is set: if you are checkmated in the next 10 turns, you return here' });

    case 'flashstep': {
      const k = kingOf(chess, color);
      const kq = chess.get(k);
      chess.remove(k);
      chess.put(kq, picks[0]);
      Object.assign(r, { from: k, to: picks[0], moved: [[k, picks[0]]], area: [picks[0]], text: `the king flash-stepped to ${picks[0]}` });
      break;
    }
    case 'speech': {
      r.to = picks[0];
      const t = chess.get(r.to).type;
      const turns = t === 'q' ? 2 : 3;
      r.freeze = [{ sq: r.to, turns, kind: 'speech' }];
      r.area = [r.to];
      r.text = `the ${NAME[t]} on ${r.to} can’t move for ${turns} turn${turns === 1 ? '' : 's'}`;
      break;
    }
    case 'teleport': {
      [r.from, r.to] = picks;
      const q = chess.get(r.from);
      const victim = chess.get(r.to);
      chess.remove(r.from);
      if (victim) {
        chess.remove(r.to);
        r.removed.push(r.to);
      }
      chess.put(q, r.to);
      r.moved.push([r.from, r.to]);
      r.area = [r.to];
      r.text = `the ${NAME[q.type]} teleported to ${r.to}`;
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
      r.area = [r.from, r.to];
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
      r.area = [pull.target, pull.dest];
      r.text = `the ${NAME[q.type]} was dragged from ${pull.target} to ${pull.dest}`;
      break;
    }
    case 'blackflash': {
      r.to = picks[0];
      const name = pName(r.to);
      r.removed = removeSafely(chess, [r.to], color);
      if (!r.removed.length) return { error: 'That would leave your king in check.' };
      r.refund = 2;
      r.area = [r.to];
      r.text = `the ${name} on ${r.to} was destroyed (+2⚡)`;
      break;
    }
    case 'geass':
      r.to = picks[0];
      r.command = picks[0];
      r.area = [picks[0]];
      r.text = `Stockfish must move the ${pName(picks[0])} on ${picks[0]} next`;
      break;
    case 'clone': {
      [r.from, r.to] = picks;
      const q = chess.get(r.from);
      chess.put({ type: q.type, color }, r.to);
      r.temp = { sq: r.to, turns: 6 };
      r.area = [r.to];
      r.text = `a clone of the ${NAME[q.type]} appeared on ${r.to} for 6 turns`;
      break;
    }
    case 'transfig': {
      r.to = picks[0];
      const q = chess.get(r.to);
      const into = q.type === 'r' ? 'n' : 'p';
      chess.remove(r.to);
      chess.put({ type: into, color: q.color }, r.to);
      r.transformed = [r.to];
      r.area = [r.to];
      r.text = `the ${NAME[q.type]} on ${r.to} was reshaped into a ${NAME[into]}`;
      break;
    }
    case 'kamehameha': {
      r.from = picks[0];
      const beam = beams(chess, r.from, color).find(b => b.target === picks[1]);
      r.to = beam.target;
      r.area = beam.ray;
      const q = chess.get(beam.target);
      if (q.type === 'q') {
        const back = sqAt(fx(beam.target) + beam.dx, ry(beam.target) + beam.dy);
        if (back && !chess.get(back)) {
          chess.remove(beam.target);
          chess.put(q, back);
          r.moved.push([beam.target, back]);
          r.text = 'the queen was blasted back';
        } else r.text = 'the queen withstood the blast';
      } else {
        r.removed = removeSafely(chess, [beam.target], color);
        if (!r.removed.length) return { error: 'That would leave your king in check.' };
        r.text = `the ${NAME[q.type]} on ${beam.target} was vaporised`;
      }
      break;
    }
    case 'getsuga': {
      r.to = picks[0];
      const rank = picks[0][1];
      r.area = ALL.filter(s => s[1] === rank);
      const hit = ALL.filter(s => s[1] === rank && isEnemy(chess, s, color, LIGHT)).sort((a, b) => Math.abs(fx(a) - fx(picks[0])) - Math.abs(fx(b) - fx(picks[0])));
      r.removed = removeSafely(chess, hit.slice(0, 3), color);
      r.text = `${r.removed.length} piece${r.removed.length === 1 ? '' : 's'} cut down`;
      break;
    }
    case 'killerqueen':
      r.to = picks[0];
      r.mark = { sq: picks[0], turns: 4 };
      r.area = [picks[0]];
      r.text = `the ${pName(picks[0])} on ${picks[0]} is now a bomb: if it moves, it explodes`;
      break;
    case 'titan':
    case 'saiyan':
    case 'gear5': {
      r.to = picks[0];
      const q = chess.get(r.to);
      const into = key === 'titan' ? 'r' : key === 'gear5' ? 'q' : q.type === 'r' ? 'q' : 'r';
      chess.remove(r.to);
      chess.put({ type: into, color }, r.to);
      r.transformed = [r.to];
      r.area = [r.to];
      if (key === 'titan') {
        r.area = area(r.to, 1);
        r.removed = removeSafely(chess, around(r.to).filter(s => isEnemy(chess, s, color, ['p'])), color);
      }
      r.text = `the ${NAME[q.type]} on ${r.to} became a ${NAME[into]}${r.removed.length ? ` and the blast crushed ${r.removed.length} pawn${r.removed.length === 1 ? '' : 's'}` : ''}`;
      break;
    }
    case 'amaterasu':
      r.to = picks[0];
      r.burn = { sq: picks[0], turns: 3 };
      r.area = [picks[0]];
      r.text = `the ${pName(picks[0])} on ${picks[0]} is burning: it turns to ash in 3 turns`;
      break;
    case 'domain':
      r.to = picks[0];
      r.area = area(r.to, 1);
      r.freeze = r.area.filter(s => isEnemy(chess, s, color)).map(sq => ({ sq, turns: 2, kind: 'void' }));
      r.text = `${r.freeze.length} enemy piece${r.freeze.length === 1 ? ' is' : 's are'} paralysed in the void for 2 turns`;
      break;
    case 'kamui': {
      r.to = picks[0];
      const q = chess.get(r.to);
      r.removed = removeSafely(chess, [r.to], color);
      if (!r.removed.length) return { error: 'That would leave your king in check.' };
      r.banish = { sq: r.to, piece: q, turns: 3 };
      r.area = [r.to];
      r.text = `the ${NAME[q.type]} was sent to another dimension for 3 turns`;
      break;
    }
    case 'bankai': {
      const list = bankaiMoves(chess, color);
      for (const [a, b] of list) {
        const q = chess.get(a);
        chess.remove(a);
        chess.put(q, b);
        r.moved.push([a, b]);
      }
      r.area = list.map(m => m[1]);
      r.hits = r.area;
      r.text = `${list.length} pawns surged forward`;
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
      r.area = list.map(m => m[1]);
      r.hits = r.area;
      r.text = `${list.length} enemy pawns were shaken back`;
      break;
    }
    case 'iceage':
      r.to = picks[0];
      r.area = ALL.filter(s => s[0] === r.to[0] || s[1] === r.to[1]);
      r.freeze = r.area.filter(s => isEnemy(chess, s, color)).map(sq => ({ sq, turns: 2, kind: 'ice' }));
      r.text = `${r.freeze.length} enemy pieces are frozen solid for 2 turns`;
      break;
    case 'chibaku': {
      r.to = picks[0];
      const center = r.to;
      r.area = area(center, 2);
      const list = r.area.filter(s => s !== center && isEnemy(chess, s, color)).sort((a, b) => dist(a, center) - dist(b, center));
      const trapped = isEnemy(chess, center, color) ? [center] : [];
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
      r.freeze = trapped.map(sq => ({ sq, turns: 2, kind: 'rock' }));
      r.text = `${trapped.length} enemy pieces pulled in and trapped for 2 turns`;
      break;
    }
    case 'deathnote': {
      r.to = picks[0];
      const name = pName(r.to);
      r.removed = removeSafely(chess, [r.to], color);
      if (!r.removed.length) return { error: 'That would leave your king in check.' };
      r.area = [r.to];
      r.text = `the ${name} on ${r.to} died of a heart attack`;
      break;
    }
    case 'sharingan': {
      r.to = picks[0];
      const q = chess.get(r.to);
      chess.remove(r.to);
      chess.put({ type: q.type, color }, r.to);
      r.converted = [r.to];
      r.area = [r.to];
      r.text = `the ${NAME[q.type]} on ${r.to} now fights for you`;
      break;
    }
    case 'conqueror':
    case 'tsukuyomi': {
      const turns = key === 'conqueror' ? 1 : 2;
      r.area = ALL.filter(s => isEnemy(chess, s, color));
      r.freeze = r.area.map(sq => ({ sq, turns, kind: key === 'conqueror' ? 'paralysis' : 'dream' }));
      r.text = `only their king can move for ${turns} turn${turns === 1 ? '' : 's'}`;
      break;
    }
    case 'purple': {
      r.from = picks[0];
      const dx = Math.sign(fx(picks[1]) - fx(r.from));
      const dy = Math.sign(ry(picks[1]) - ry(r.from));
      const ray = rayFrom(r.from, dx, dy);
      r.area = ray;
      r.removed = removeSafely(chess, ray, color);
      r.to = ray[ray.length - 1];
      r.text = `erased ${r.removed.length} piece${r.removed.length === 1 ? '' : 's'}`;
      break;
    }
    case 'spiritbomb':
      r.to = picks[0];
      r.area = area(r.to, 1);
      r.bomb = { sq: picks[0], turns: 3 };
      r.text = 'the Spirit Bomb is gathering energy: it falls in 3 turns';
      break;
    case 'rumbling': {
      const theirs = ALL.filter(s => isEnemy(chess, s, color, ['p']));
      const mine = ALL.filter(s => isOwn(chess, s, color) && at(chess, s).type === 'p' && relRank(s, color) >= 5);
      r.area = theirs.concat(mine);
      r.removed = removeSafely(chess, r.area, color);
      r.text = `${r.removed.length} pawns were trampled`;
      break;
    }
    case 'shrine': {
      r.to = picks[0];
      r.area = area(r.to, 2);
      r.removed = removeSafely(chess, r.area, color);
      r.text = `${r.removed.length} pieces were sliced apart`;
      break;
    }
    case 'sandevistan': {
      // 3⚡ starts it with 1 move, and every extra ⚡ spent is one more move
      const moves = Math.max(3, opts.spend || 3) - 2;
      return free({ to: picks[0], area: [picks[0], ...sandySteps(fen, picks[0], color).map(st => st.to)], extraMoves: moves, sandy: picks[0], text: `the ${pName(picks[0])} on ${picks[0]} is overclocked: ${moves === 1 ? '1 step' : `${moves} steps in a row`}, one square at a time` });
    }
    case 'rasengan': {
      r.to = picks[0];
      const name = pName(r.to);
      r.removed = removeSafely(chess, [r.to], color);
      if (!r.removed.length) return { error: 'That would leave your king in check.' };
      // the blast pushes neighbours away from the impact
      for (const s of around(r.to)) {
        const q = at(chess, s);
        if (!q || q.color === color || q.type === 'k') continue;
        const dest = sqAt(fx(s) * 2 - fx(r.to), ry(s) * 2 - ry(r.to));
        if (!dest || at(chess, dest) || (q.type === 'p' && !pawnOk(dest))) continue;
        chess.remove(s);
        chess.put(q, dest);
        r.moved.push([s, dest]);
      }
      r.area = area(r.to, 1);
      r.text = `the ${name} on ${r.to} was ground to dust${r.moved.length ? ` and ${r.moved.length} piece${r.moved.length === 1 ? ' was' : 's were'} blown back` : ''}`;
      break;
    }
    case 'thunderclap': {
      r.from = picks[0];
      const dash = dashes(chess, r.from, color).find(d => d.target === picks[1]);
      r.to = dash.target;
      const q = chess.get(r.from);
      const victim = chess.get(r.to);
      chess.remove(r.from);
      chess.remove(r.to);
      chess.put(q, r.to);
      r.moved.push([r.from, r.to]);
      r.removed.push(r.to);
      r.area = dash.path;
      r.text = `the ${NAME[q.type]} flashed to ${r.to} and cut down the ${NAME[victim.type]}`;
      break;
    }
    case 'shinra': {
      const k = kingOf(chess, color);
      r.to = k;
      r.area = area(k, 2);
      const list = r.area.filter(s => isEnemy(chess, s, color)).sort((a, b) => dist(b, k) - dist(a, k));
      for (const s of list) {
        const q = at(chess, s);
        const dest = sqAt(fx(s) + Math.sign(fx(s) - fx(k)), ry(s) + Math.sign(ry(s) - ry(k)));
        if (!dest || (q.type === 'p' && !pawnOk(dest) && !at(chess, dest))) {
          r.removed.push(...removeSafely(chess, [s], color));
        } else if (!at(chess, dest)) {
          chess.remove(s);
          chess.put(q, dest);
          r.moved.push([s, dest]);
        }
      }
      r.hits = list;
      r.text = `${r.moved.length} piece${r.moved.length === 1 ? '' : 's'} blasted away${r.removed.length ? `, ${r.removed.length} destroyed` : ''}`;
      break;
    }
    case 'shambles': {
      [r.from, r.to] = picks;
      const a = chess.get(r.from);
      const b = chess.get(r.to);
      chess.remove(r.from);
      chess.remove(r.to);
      chess.put(a, r.to);
      chess.put(b, r.from);
      r.moved = [[r.from, r.to], [r.to, r.from]];
      r.area = [r.from, r.to];
      r.text = `Shambles: the enemy ${NAME[a.type]} and ${NAME[b.type]} traded places`;
      break;
    }
    case 'psycho': {
      [r.from, r.to] = picks;
      const q = chess.get(r.from);
      chess.remove(r.from);
      chess.put(q, r.to);
      r.moved = [[r.from, r.to]];
      r.area = [r.from, r.to];
      r.text = `the enemy ${NAME[q.type]} was lifted from ${r.from} and dropped on ${r.to}`;
      break;
    }
    case 'chain':
      r.to = picks[0];
      r.chain = { sq: picks[0], turns: 5 };
      r.area = [picks[0]];
      r.text = `the ${pName(picks[0])} on ${picks[0]} is chained: if it captures in the next 5 turns, it dies`;
      break;
    case 'alchemy': {
      [r.from, r.to] = picks;
      const mine = pName(r.from);
      const theirs = pName(r.to);
      chess.remove(r.from);
      chess.remove(r.to);
      r.removed = [r.from, r.to];
      r.area = [r.from, r.to];
      r.text = `your ${mine} on ${r.from} was traded for the ${theirs} on ${r.to}`;
      break;
    }
    case 'arise': {
      const f = HIST.fallen;
      if (!f) return { error: 'No fallen piece to raise.' };
      r.to = picks[0];
      r.from = f.sq;
      chess.put({ type: f.type, color }, r.to);
      r.temp = { sq: r.to, turns: 6, kind: 'shadow' };
      r.arise = f;
      r.area = [r.to];
      r.text = `the fallen ${NAME[f.type]} rose from the shadows on ${r.to} for 6 turns`;
      break;
    }
    case 'bang': {
      const sq = bangTarget(chess, color);
      if (!sq) return { error: 'The piece Stockfish moved last is gone.' };
      const t = chess.get(sq).type;
      r.to = sq;
      r.from = kingOf(chess, color);
      r.area = [sq];
      if (t === 'q') {
        r.freeze = [{ sq, turns: 2, kind: 'paralysis' }];
        r.text = `bang: the queen on ${sq} is pinned down for 2 turns`;
      } else {
        r.removed = removeSafely(chess, [sq], color);
        if (!r.removed.length) return { error: 'That would leave your king in check.' };
        r.text = `bang: the ${NAME[t]} on ${sq} burst apart`;
      }
      break;
    }
    case 'red': {
      r.from = picks[0];
      const hit = redTargets(chess, r.from, color).find(t => t.target === picks[1]);
      if (!hit) return { error: 'Nothing to hurl there.' };
      r.to = hit.target;
      const q = chess.get(r.to);
      const fl = redFlight(chess, r.to, hit.dx, hit.dy);
      const crashed = fl.crash ? chess.get(fl.crash) : null;
      r.flight = { from: r.to, dx: hit.dx, dy: hit.dy, path: fl.path, crash: fl.crash || null, off: !!fl.off };
      r.area = [r.to, ...fl.path, ...(fl.crash ? [fl.crash] : [])];
      if (fl.land && !(q.type === 'p' && !pawnOk(fl.land))) {
        chess.remove(r.to);
        chess.put(q, fl.land);
        r.moved.push([r.to, fl.land]);
        r.text = `the ${NAME[q.type]} was hurled from ${r.to} to ${fl.land}`;
      } else {
        r.removed = removeSafely(chess, [r.to, ...(fl.crash ? [fl.crash] : [])], color);
        if (!r.removed.includes(r.to)) return { error: 'That would leave your king in check.' };
        if (crashed) r.text = r.removed.includes(fl.crash) ? `the ${NAME[q.type]} crashed into the ${NAME[crashed.type]} on ${fl.crash}: both destroyed` : `the ${NAME[q.type]} smashed against the ${NAME[crashed.type]} on ${fl.crash}`;
        else r.text = fl.off ? `the ${NAME[q.type]} was hurled off the board` : `the ${NAME[q.type]} was crushed against the edge`;
      }
      break;
    }
    case 'fusion': {
      [r.to, r.from] = picks;
      const a = chess.get(r.to);
      const b = chess.get(r.from);
      const into = fusedType(a.type, b.type);
      chess.remove(r.from);
      chess.remove(r.to);
      chess.put({ type: into, color }, r.to);
      r.moved = [[r.from, r.to]];
      r.transformed = [r.to];
      r.fused = [r.to, r.from];
      r.area = [r.to, r.from];
      r.text = `the ${NAME[a.type]} and the ${NAME[b.type]} fused into a ${NAME[into]} on ${r.to}`;
      break;
    }
    case 'zoltraak': {
      r.from = r.to = picks[0];
      const rays = zoltraakRays(chess, r.from, color);
      r.rays = rays.map(x => ({ dx: x.dx, dy: x.dy, path: x.path, hit: x.hit }));
      r.area = rays.flatMap(x => x.path);
      r.removed = removeSafely(chess, rays.map(x => x.hit).filter(Boolean), color);
      if (!r.removed.length) return { error: 'That would leave your king in check.' };
      r.hits = r.removed;
      r.text = `Zoltraak: ${r.removed.length} piece${r.removed.length === 1 ? '' : 's'} destroyed`;
      break;
    }
    case 'gates': {
      r.from = picks[0];
      const dx = Math.sign(fx(picks[1]) - fx(r.from));
      const dy = Math.sign(ry(picks[1]) - ry(r.from));
      const path = gatesPath(chess, r.from, color, dx, dy);
      const victims = path.filter(s => at(chess, s));
      if (!victims.length) return { error: 'Nothing to tear through that way.' };
      const q = chess.get(r.from);
      r.to = path[path.length - 1];
      for (const s of victims) chess.remove(s);
      chess.remove(r.from);
      chess.put(q, r.to);
      r.removed = victims;
      r.moved = [[r.from, r.to]];
      r.area = path;
      r.path = [r.from, ...path];
      r.exhaust = { sq: r.to, turns: 3 };
      r.text = `the ${NAME[q.type]} charged to ${r.to} through ${victims.length} piece${victims.length === 1 ? '' : 's'}, and burns out for 2 turns`;
      break;
    }
    case 'diamond': {
      const l = HIST.lost;
      if (!l) return { error: 'You haven’t lost a piece yet.' };
      r.to = picks[0];
      r.from = l.sq;
      chess.put({ type: l.type, color }, r.to);
      r.restored = l;
      r.transformed = [r.to];
      r.area = [r.to];
      r.text = `Crazy Diamond rebuilt your ${NAME[l.type]} on ${r.to}`;
      break;
    }
    case 'jajanken': {
      [r.from, r.to] = picks;
      const name = pName(r.to);
      r.removed = removeSafely(chess, [r.to], color);
      if (!r.removed.length) return { error: 'That would leave your king in check.' };
      r.exhaust = { sq: r.from, turns: 2 };
      r.area = [r.from, r.to];
      r.text = `ROCK! the ${name} on ${r.to} was smashed; your ${pName(r.from)} is exhausted for a turn`;
      break;
    }
    default:
      return { error: 'Unknown power.' };
  }
  const newFen = finalize(chess, fen, color);
  const err = validate(newFen, color);
  if (err) return { error: err };
  return { ...r, fen: newFen };
}

/**
 * Delayed effects land on the player's turn (`color` to move): burn, Spirit
 * Bomb, Killer Queen explosion, clone expiry, Kamui return. Never leaves the
 * opponent's king capturable.
 */
export function resolveDelayed(kind, fen, color, data) {
  const chess = new Chess(fen);
  let removed = [];
  let placed = false;
  if (kind === 'burn' || kind === 'explode') removed = removeSafely(chess, [data.sq], other(color));
  else if (kind === 'bomb') removed = removeSafely(chess, area(data.sq, 1), other(color));
  else if (kind === 'clone') {
    const q = chess.get(data.sq);
    if (q && q.color === color) removed = removeSafely(chess, [data.sq], other(color));
  } else if (kind === 'return') {
    if (!chess.get(data.sq) && !(data.piece.type === 'p' && !pawnOk(data.sq))) {
      chess.put(data.piece, data.sq);
      if (exposed(chess.fen(), other(color))) chess.remove(data.sq);
      else placed = true;
    }
  }
  const parts = chess.fen().split(' ');
  const orig = fen.split(' ');
  return { fen: [parts[0], orig[1], fixCastling(chess, orig[2]), '-', orig[4], orig[5]].join(' '), removed, placed };
}

/**
 * Stockfish's allowed moves under the active effects (null = unrestricted).
 * If the effects would leave no legal move, they break and nothing is restricted.
 */
export function restrictedMoves(fen, { frozen = [], shielded = [], blockedDest = [], onlyFrom = null } = {}) {
  const chess = new Chess(fen);
  const all = chess.moves({ verbose: true });
  let ok = all.filter(m => !frozen.includes(m.from) && !shielded.includes(m.to) && !blockedDest.includes(m.to));
  if (onlyFrom) {
    const cmd = ok.filter(m => m.from === onlyFrom);
    if (cmd.length) ok = cmd;
  }
  if (!ok.length || ok.length === all.length) return null;
  return ok.map(m => m.from + m.to + (m.promotion || ''));
}

export function legalUcis(fen) {
  return new Chess(fen).moves({ verbose: true }).map(m => m.from + m.to + (m.promotion || ''));
}

export function aroundSquares(sq) {
  return around(sq);
}
