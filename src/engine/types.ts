// Core constants and move encoding for the DeepKnight TypeScript engine.
//
// Board representation: 0x88 mailbox in an Int8Array(128).
//   square = rank * 16 + file   (a1 = 0, h1 = 7, a8 = 112, h8 = 119)
//   `sq & 0x88` is non-zero for off-board squares.
// Piece codes: type | (color << 3), i.e. white 1..6, black 9..14, empty 0.

export const WHITE = 0;
export const BLACK = 1;

export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

export const WP = 1, WN = 2, WB = 3, WR = 4, WQ = 5, WK = 6;
export const BP = 9, BN = 10, BB = 11, BR = 12, BQ = 13, BK = 14;

export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

/** A move is a positive 32-bit int: from(7) | to(7)<<7 | promo(3)<<14 | flags(4)<<17. 0 means "no move". */
export type Move = number;
export const NO_MOVE = 0;

export const F_CAPTURE = 1;
export const F_EP = 2;
export const F_CASTLE = 4;
export const F_DOUBLE = 8;

export function encodeMove(from: number, to: number, promo = 0, flags = 0): Move {
  return from | (to << 7) | (promo << 14) | (flags << 17);
}
/** Promotion piece type (KNIGHT..QUEEN) or 0. */
export const movePromo = (m: Move): number => (m >> 14) & 7;
export const moveFlags = (m: Move): number => m >> 17;
export const isCapture = (m: Move): boolean => ((m >> 17) & F_CAPTURE) !== 0;

export type GameStatus =
  | 'ongoing'
  | 'checkmate'
  | 'stalemate'
  | 'draw-insufficient-material' // automatic
  | 'draw-fivefold' // automatic
  | 'draw-75-move' // automatic
  | 'draw-threefold' // claimable
  | 'draw-50-move'; // claimable

/** Draws that end the game without a claim (FIDE art. 5.2 / 9.6). */
export const isAutomaticDraw = (s: GameStatus): boolean =>
  s === 'stalemate' || s === 'draw-insufficient-material' || s === 'draw-fivefold' || s === 'draw-75-move';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function sqToString(sq: number): string {
  return String.fromCharCode(97 + (sq & 7)) + String.fromCharCode(49 + (sq >> 4));
}
/** Parses "e4" to a 0x88 square, or -1. */
export function parseSquare(s: string): number {
  if (s.length !== 2) return -1;
  const f = s.charCodeAt(0) - 97;
  const r = s.charCodeAt(1) - 49;
  if (f < 0 || f > 7 || r < 0 || r > 7) return -1;
  return r * 16 + f;
}
