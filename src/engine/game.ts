import { Board } from './board';
import { generateLegal, hasLegalMove, MOVES_PER_PLY } from './movegen';
import { moveToSan, moveToUci, parseSan, parseUci } from './notation';
import { GameStatus, NO_MOVE } from './types';

const buf = new Int32Array(MOVES_PER_PLY);

/** Full-rules game status of the current position (mate/stalemate/insufficient/repetition/50/75-move). */
export function gameStatus(bd: Board): GameStatus {
  return bd.status(hasLegalMove(bd));
}

/** Legal moves of the current position as UCI strings. */
export function legalMovesUci(bd: Board): string[] {
  const n = generateLegal(bd, buf, 0);
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(moveToUci(buf[i]));
  return out;
}

/** Plays a UCI move if it is legal. Returns the SAN of the move or null. */
export function playUci(bd: Board, uci: string): string | null {
  const m = parseUci(bd, uci);
  if (m === NO_MOVE) return null;
  const san = moveToSan(bd, m);
  bd.makeMove(m);
  return san;
}

/** Plays a SAN move if it is legal and unambiguous. */
export function playSan(bd: Board, san: string): boolean {
  const m = parseSan(bd, san);
  if (m === NO_MOVE) return false;
  bd.makeMove(m);
  return true;
}
