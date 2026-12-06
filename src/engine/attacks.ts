import { BISHOP, BP, BN, BK, QUEEN, ROOK, WP, WN, WK } from './types';

export const KNIGHT_OFF = [-33, -31, -18, -14, 14, 18, 31, 33];
export const KING_OFF = [-17, -16, -15, -1, 1, 15, 16, 17];
export const DIAG_DIRS = [-17, -15, 15, 17];
export const ORTH_DIRS = [-16, -1, 1, 16];
export const ALL_DIRS = [-17, -16, -15, -1, 1, 15, 16, 17];

/**
 * DIR_ABS[(to - from) + 128] = |direction| when from and to share a rank, file or diagonal, else 0.
 * Used for pin-line checks.
 */
export const DIR_ABS = new Uint8Array(256);
for (const d of ALL_DIRS) for (let k = 1; k <= 7; k++) DIR_ABS[d * k + 128] = Math.abs(d);

/** True if `by` attacks square `t` on the given 0x88 board. */
export function squareAttacked(b: Int8Array, t: number, by: number): boolean {
  let s: number;
  if (by === 0) {
    s = t - 15;
    if (!(s & 0x88) && b[s] === WP) return true;
    s = t - 17;
    if (!(s & 0x88) && b[s] === WP) return true;
  } else {
    s = t + 15;
    if (!(s & 0x88) && b[s] === BP) return true;
    s = t + 17;
    if (!(s & 0x88) && b[s] === BP) return true;
  }
  const n = by === 0 ? WN : BN;
  for (let i = 0; i < 8; i++) {
    s = t + KNIGHT_OFF[i];
    if (!(s & 0x88) && b[s] === n) return true;
  }
  const k = by === 0 ? WK : BK;
  for (let i = 0; i < 8; i++) {
    s = t + KING_OFF[i];
    if (!(s & 0x88) && b[s] === k) return true;
  }
  const c8 = by << 3;
  const bishop = c8 | BISHOP, rook = c8 | ROOK, queen = c8 | QUEEN;
  for (let i = 0; i < 4; i++) {
    const d = DIAG_DIRS[i];
    s = t + d;
    while (!(s & 0x88)) {
      const p = b[s];
      if (p !== 0) {
        if (p === bishop || p === queen) return true;
        break;
      }
      s += d;
    }
  }
  for (let i = 0; i < 4; i++) {
    const d = ORTH_DIRS[i];
    s = t + d;
    while (!(s & 0x88)) {
      const p = b[s];
      if (p !== 0) {
        if (p === rook || p === queen) return true;
        break;
      }
      s += d;
    }
  }
  return false;
}
