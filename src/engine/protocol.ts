// Typed message protocol between the main thread and the engine Web Worker.
// Every request carries a numeric `id`; every response echoes the id of the request it answers.
import type { GameStatus } from './types';

export interface SearchParams {
  /** No new iteration starts after this many ms (default 1500). */
  softMs?: number;
  /** Hard abort (default 1800). */
  hardMs?: number;
  maxDepth?: number;
  maxNodes?: number;
}

export type EngineRequest =
  | { type: 'init'; id: number; hashMB?: number }
  | { type: 'newGame'; id: number }
  /** Sets the position: `fen` (default: start position) followed by UCI `moves`. Replaying moves keeps repetition history. */
  | { type: 'setPosition'; id: number; fen?: string; moves?: string[] }
  | ({ type: 'search'; id: number } & SearchParams);

export interface PositionInfo {
  fen: string;
  status: GameStatus;
  inCheck: boolean;
  sideToMove: 'w' | 'b';
  legalMoves: string[]; // UCI
}

export interface SearchSummary {
  depth: number;
  selDepth: number;
  score: number;
  /** Signed number of moves to mate, or null. */
  mate: number | null;
  nodes: number;
  nps: number;
  timeMs: number;
  pv: string[]; // UCI
}

export type EngineResponse =
  | { type: 'ready'; id: number; hashEntries: number }
  | { type: 'ok'; id: number }
  | ({ type: 'position'; id: number; ok: true } & PositionInfo)
  | { type: 'position'; id: number; ok: false; error: string }
  | ({ type: 'info'; id: number } & SearchSummary)
  | ({
      type: 'bestmove'; id: number;
      /** UCI move, or null when the side to move has no legal move. */
      move: string | null; san: string | null;
      completedDepth: number; aborted: boolean;
    } & SearchSummary)
  | { type: 'error'; id: number; message: string };

export type ResponseOf<T extends EngineResponse['type']> = Extract<EngineResponse, { type: T }>;
