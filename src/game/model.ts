// Pure game-model helpers. Every chess fact here (legal moves, status, SAN, check) comes from the engine
// modules; this file only reshapes those answers for rendering.
import { Board } from '../engine/board';
import { gameStatus, legalMovesUci, playUci } from '../engine/game';
import { WHITE, isAutomaticDraw, parseSquare, type GameStatus } from '../engine/types';
import type { SearchSummary } from '../engine/protocol';

export type Color = 'w' | 'b';
export type SidePref = Color | 'random';

export interface MoveRec {
  uci: string;
  san: string;
  from: number; // 0x88 squares
  to: number;
}

export interface Snapshot {
  /** Changes with every published position (including undo), so effects can key on it. */
  id: number;
  /** Copy of the engine's 0x88 mailbox; piece code = type | color << 3 (0 = empty). */
  pieces: Int8Array;
  side: Color;
  status: GameStatus;
  inCheck: boolean;
  /** Square of the king in check, or -1. */
  checkSq: number;
  legal: string[];
  moves: MoveRec[];
  fen: string;
  /** Pieces that should slide into place (from -> to), empty after undo / new game / drag-drop. */
  anim: { from: number; to: number }[];
}

export const sideOf = (bd: Board): Color => (bd.side === WHITE ? 'w' : 'b');

export function makeSnapshot(bd: Board, moves: MoveRec[], id: number, anim: Snapshot['anim'] = []): Snapshot {
  const inCheck = bd.inCheck();
  return {
    id,
    pieces: bd.board.slice(),
    side: sideOf(bd),
    status: gameStatus(bd),
    inCheck,
    checkSq: inCheck ? bd.kingSq[bd.side] : -1,
    legal: legalMovesUci(bd),
    moves,
    fen: bd.toFen(),
    anim,
  };
}

/**
 * Which pieces moved between two engine boards. The played move is always included; any other piece that
 * landed on a newly occupied square and has an identical piece vacating a square (the castling rook) slides too.
 * No castling/en-passant geometry is re-derived here: it falls out of diffing the engine's own boards.
 */
export function diffMoves(before: Int8Array, after: Int8Array, from: number, to: number): Snapshot['anim'] {
  const out = [{ from, to }];
  const vacated: number[] = [];
  const arrived: number[] = [];
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88 || sq === from || sq === to) continue;
    if (before[sq] !== 0 && after[sq] === 0) vacated.push(sq);
    else if (before[sq] === 0 && after[sq] !== 0) arrived.push(sq);
  }
  for (const a of arrived) {
    const src = vacated.find((v) => before[v] === after[a]);
    if (src !== undefined) out.push({ from: src, to: a });
  }
  return out;
}

/** Plays `uci` on the engine board and returns the new move record, or null if the engine rejects it. */
export function playMove(bd: Board, uci: string): MoveRec | null {
  const san = playUci(bd, uci);
  if (san === null) return null;
  return { uci, san, from: parseSquare(uci.slice(0, 2)), to: parseSquare(uci.slice(2, 4)) };
}

// ---------------------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------------------

export interface Outcome {
  over: boolean;
  /** Draw that the player may claim (threefold / 50-move) while the game is otherwise still running. */
  claimable: boolean;
  tone: 'win' | 'loss' | 'draw' | 'info';
  title: string;
  detail: string;
  /** PGN-style result token for the move list. */
  token: '1-0' | '0-1' | '1/2-1/2' | null;
}

const DRAW_TEXT: Partial<Record<GameStatus, string>> = {
  stalemate: 'Stalemate',
  'draw-insufficient-material': 'Insufficient material',
  'draw-fivefold': 'Fivefold repetition',
  'draw-75-move': 'Seventy-five-move rule',
  'draw-threefold': 'Threefold repetition',
  'draw-50-move': 'Fifty-move rule',
};

export function describeOutcome(status: GameStatus, side: Color, human: Color, claimedDraw: GameStatus | null): Outcome {
  const none = { over: false, claimable: false, tone: 'info' as const, title: '', detail: '', token: null };
  if (status === 'checkmate') {
    const winner: Color = side === 'w' ? 'b' : 'w';
    const youWon = winner === human;
    return {
      over: true, claimable: false, tone: youWon ? 'win' : 'loss',
      title: youWon ? 'Checkmate — you win!' : 'Checkmate — Yantra AI wins',
      detail: `${winner === 'w' ? 'White' : 'Black'} wins by checkmate.`,
      token: winner === 'w' ? '1-0' : '0-1',
    };
  }
  if (claimedDraw) {
    return { over: true, claimable: false, tone: 'draw', title: 'Draw agreed', detail: `Claimed: ${DRAW_TEXT[claimedDraw]}.`, token: '1/2-1/2' };
  }
  if (isAutomaticDraw(status)) {
    return {
      over: true, claimable: false, tone: 'draw',
      title: status === 'stalemate' ? 'Draw — stalemate' : 'Draw',
      detail: status === 'stalemate' ? `${side === 'w' ? 'White' : 'Black'} has no legal move and is not in check.` : `${DRAW_TEXT[status]}.`,
      token: '1/2-1/2',
    };
  }
  if (status === 'draw-threefold' || status === 'draw-50-move') {
    return { ...none, claimable: true, detail: `${DRAW_TEXT[status]} — you can claim a draw.` };
  }
  return none;
}

// ---------------------------------------------------------------------------------------------------------
// Engine analysis display
// ---------------------------------------------------------------------------------------------------------

export interface Analysis {
  /** Position that was searched (FEN), so the PV can be rendered as SAN even after the move is played. */
  fen: string;
  info: SearchSummary;
  done: boolean;
}

