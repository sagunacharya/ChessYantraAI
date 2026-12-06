import { Board } from './board';
import { generateLegal, MOVES_PER_PLY } from './movegen';
import { F_CASTLE, NO_MOVE, PAWN, isCapture, movePromo, moveFlags, sqToString } from './types';

const buf = new Int32Array(MOVES_PER_PLY * 2);
const PROMO_UCI = '??nbrq'; // indexed by piece type: KNIGHT=2 .. QUEEN=5
const PIECE_LETTER = '.PNBRQK';

/** UCI long algebraic notation: "e2e4", "e7e8q". Castling is the king move ("e1g1"). */
export function moveToUci(m: number): string {
  const from = m & 127, to = (m >> 7) & 127, promo = movePromo(m);
  return sqToString(from) + sqToString(to) + (promo ? PROMO_UCI[promo] : '');
}

/** Finds the legal move that matches a UCI string, or NO_MOVE (0). Case-insensitive; promotion piece required. */
export function parseUci(bd: Board, s: string): number {
  const str = s.trim().toLowerCase();
  if (!/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(str)) return NO_MOVE;
  const n = generateLegal(bd, buf, 0);
  for (let i = 0; i < n; i++) if (moveToUci(buf[i]) === str) return buf[i];
  return NO_MOVE;
}

/** Standard Algebraic Notation including disambiguation and check/mate suffix. The move must be legal. */
export function moveToSan(bd: Board, m: number, withSuffix = true): string {
  const from = m & 127, to = (m >> 7) & 127;
  const pt = bd.board[from] & 7;
  let s: string;
  if (moveFlags(m) & F_CASTLE) {
    s = to > from ? 'O-O' : 'O-O-O';
  } else {
    s = '';
    const cap = isCapture(m);
    if (pt === PAWN) {
      if (cap) s += String.fromCharCode(97 + (from & 7)) + 'x';
    } else {
      s += PIECE_LETTER[pt];
      const n = generateLegal(bd, buf, 0);
      let other = false, sameFile = false, sameRank = false;
      for (let i = 0; i < n; i++) {
        const o = buf[i];
        const of = o & 127;
        if (o === m || ((o >> 7) & 127) !== to || of === from || (bd.board[of] & 7) !== pt) continue;
        other = true;
        if ((of & 7) === (from & 7)) sameFile = true;
        if ((of >> 4) === (from >> 4)) sameRank = true;
      }
      if (other) {
        if (!sameFile) s += String.fromCharCode(97 + (from & 7));
        else if (!sameRank) s += String.fromCharCode(49 + (from >> 4));
        else s += sqToString(from);
      }
      if (cap) s += 'x';
    }
    s += sqToString(to);
    const promo = movePromo(m);
    if (promo) s += '=' + PIECE_LETTER[promo];
  }
  if (withSuffix) {
    bd.makeMove(m);
    if (bd.inCheck()) s += generateLegal(bd, buf, 0) === 0 ? '#' : '+';
    bd.unmakeMove();
  }
  return s;
}

/**
 * Parses SAN (tolerating check/mate/annotation suffixes, "0-0" castling and a missing 'x') against the legal
 * moves of the position. Returns NO_MOVE if no unique legal move matches.
 */
export function parseSan(bd: Board, san: string): number {
  const norm = (t: string) => t.replace(/[+#!?]/g, '').replace(/0/g, 'O').replace(/=/g, '').replace(/x/g, '');
  const want = norm(san.trim());
  if (!want) return NO_MOVE;
  const n = generateLegal(bd, buf, 0);
  const moves: number[] = [];
  for (let i = 0; i < n; i++) moves.push(buf[i]);
  let found = NO_MOVE;
  for (const m of moves) {
    if (norm(moveToSan(bd, m, false)) === want) {
      if (found !== NO_MOVE) return NO_MOVE;
      found = m;
    }
  }
  return found;
}

