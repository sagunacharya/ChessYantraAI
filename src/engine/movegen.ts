import { Board } from './board';
import {
  BISHOP, BLACK, CASTLE_BK, CASTLE_BQ, CASTLE_WK, CASTLE_WQ, F_CAPTURE, F_CASTLE, F_DOUBLE, F_EP, KING, KNIGHT,
  PAWN, QUEEN, ROOK, WHITE, encodeMove,
} from './types';
import { ALL_DIRS, DIAG_DIRS, DIR_ABS, KING_OFF, KNIGHT_OFF, ORTH_DIRS } from './attacks';

/** Move buffers hold up to 256 moves per ply slot (the maximum number of legal moves in chess is 218). */
export const MOVES_PER_PLY = 256;

/**
 * Generates pseudo-legal moves for the side to move into buf[off..return). With capsOnly, only captures and
 * promotions (including quiet ones) are produced. Castling moves already verify that the king does not start on,
 * cross or land on an attacked square.
 */
export function generatePseudo(bd: Board, buf: Int32Array, off: number, capsOnly: boolean): number {
  const b = bd.board;
  const us = bd.side;
  const them = us ^ 1;
  let n = off;
  const cnt = bd.plCnt[us];
  const base = us * 16;
  const up = us === WHITE ? 16 : -16;
  const startRank = us === WHITE ? 1 : 6;
  const lastRank = us === WHITE ? 7 : 0;
  const ep = bd.ep;

  for (let i = 0; i < cnt; i++) {
    const from = bd.plSq[base + i];
    const type = b[from] & 7;
    if (type === PAWN) {
      let to = from + up;
      if (b[to] === 0) {
        if (to >> 4 === lastRank) {
          buf[n++] = encodeMove(from, to, QUEEN, 0);
          buf[n++] = encodeMove(from, to, ROOK, 0);
          buf[n++] = encodeMove(from, to, BISHOP, 0);
          buf[n++] = encodeMove(from, to, KNIGHT, 0);
        } else if (!capsOnly) {
          buf[n++] = encodeMove(from, to, 0, 0);
          if (from >> 4 === startRank && b[to + up] === 0) buf[n++] = encodeMove(from, to + up, 0, F_DOUBLE);
        }
      }
      for (let k = -1; k <= 1; k += 2) {
        to = from + up + k;
        if (to & 0x88) continue;
        const tp = b[to];
        if (tp !== 0) {
          if (tp >> 3 === them) {
            if (to >> 4 === lastRank) {
              buf[n++] = encodeMove(from, to, QUEEN, F_CAPTURE);
              buf[n++] = encodeMove(from, to, ROOK, F_CAPTURE);
              buf[n++] = encodeMove(from, to, BISHOP, F_CAPTURE);
              buf[n++] = encodeMove(from, to, KNIGHT, F_CAPTURE);
            } else buf[n++] = encodeMove(from, to, 0, F_CAPTURE);
          }
        } else if (to === ep) {
          buf[n++] = encodeMove(from, to, 0, F_CAPTURE | F_EP);
        }
      }
    } else if (type === KNIGHT || type === KING) {
      const offs = type === KNIGHT ? KNIGHT_OFF : KING_OFF;
      for (let k = 0; k < 8; k++) {
        const to = from + offs[k];
        if (to & 0x88) continue;
        const tp = b[to];
        if (tp === 0) { if (!capsOnly) buf[n++] = encodeMove(from, to, 0, 0); }
        else if (tp >> 3 === them) buf[n++] = encodeMove(from, to, 0, F_CAPTURE);
      }
    } else {
      // sliders
      let dirs: number[];
      let nd: number;
      if (type === BISHOP) { dirs = DIAG_DIRS; nd = 4; }
      else if (type === ROOK) { dirs = ORTH_DIRS; nd = 4; }
      else { dirs = ALL_DIRS; nd = 8; }
      for (let k = 0; k < nd; k++) {
        const d = dirs[k];
        let to = from + d;
        while (!(to & 0x88)) {
          const tp = b[to];
          if (tp === 0) { if (!capsOnly) buf[n++] = encodeMove(from, to, 0, 0); }
          else {
            if (tp >> 3 === them) buf[n++] = encodeMove(from, to, 0, F_CAPTURE);
            break;
          }
          to += d;
        }
      }
    }
  }

  if (!capsOnly && bd.castling) {
    if (us === WHITE) {
      if (bd.castling & CASTLE_WK && b[5] === 0 && b[6] === 0 &&
          !bd.isAttacked(4, BLACK) && !bd.isAttacked(5, BLACK) && !bd.isAttacked(6, BLACK))
        buf[n++] = encodeMove(4, 6, 0, F_CASTLE);
      if (bd.castling & CASTLE_WQ && b[1] === 0 && b[2] === 0 && b[3] === 0 &&
          !bd.isAttacked(4, BLACK) && !bd.isAttacked(3, BLACK) && !bd.isAttacked(2, BLACK))
        buf[n++] = encodeMove(4, 2, 0, F_CASTLE);
    } else {
      if (bd.castling & CASTLE_BK && b[117] === 0 && b[118] === 0 &&
          !bd.isAttacked(116, WHITE) && !bd.isAttacked(117, WHITE) && !bd.isAttacked(118, WHITE))
        buf[n++] = encodeMove(116, 118, 0, F_CASTLE);
      if (bd.castling & CASTLE_BQ && b[113] === 0 && b[114] === 0 && b[115] === 0 &&
          !bd.isAttacked(116, WHITE) && !bd.isAttacked(115, WHITE) && !bd.isAttacked(114, WHITE))
        buf[n++] = encodeMove(116, 114, 0, F_CASTLE);
    }
  }
  return n;
}

const pinAbs = new Uint8Array(128);

/**
 * Generates strictly legal moves into buf[off..return). Uses pin detection for ordinary moves and falls back to
 * make/test/unmake only when in check or for en passant. King moves are tested against a board with the king
 * lifted off, so sliders x-ray through the king's origin square.
 */
export function generateLegal(bd: Board, buf: Int32Array, off: number): number {
  const end = generatePseudo(bd, buf, off, false);
  const us = bd.side, them = us ^ 1;
  const b = bd.board;
  const ksq = bd.kingSq[us];
  const inCheck = bd.isAttacked(ksq, them);
  const npins = inCheck ? 0 : bd.computePins(us, pinAbs);
  let w = off;
  for (let i = off; i < end; i++) {
    const m = buf[i];
    const from = m & 127, to = (m >> 7) & 127, fl = m >> 17;
    const p = b[from];
    let legal: boolean;
    if ((p & 7) === KING) {
      if (fl & F_CASTLE) legal = true;
      else {
        b[from] = 0;
        legal = !bd.isAttacked(to, them);
        b[from] = p;
      }
    } else if (inCheck || (fl & F_EP)) {
      bd.makeMove(m);
      legal = !bd.isAttacked(ksq, them);
      bd.unmakeMove();
    } else {
      const pa = pinAbs[from];
      legal = pa === 0 || DIR_ABS[to - from + 128] === pa;
    }
    if (legal) buf[w++] = m;
  }
  if (npins) bd.clearPins(pinAbs, npins);
  return w;
}

/** True if the side to move has at least one legal move. */
export function hasLegalMove(bd: Board): boolean {
  return generateLegal(bd, SCRATCH, 0) > 0;
}

/** Convenience wrapper (allocates): all legal moves of the current position. */
export function legalMoves(bd: Board): number[] {
  const n = generateLegal(bd, SCRATCH, 0);
  return Array.from(SCRATCH.subarray(0, n));
}

const SCRATCH = new Int32Array(MOVES_PER_PLY);
