// Message handler for the engine worker. Kept free of any Worker globals so it can be unit-tested directly
// and reused by the real worker entry point (worker.ts).
import { Board } from './board';
import { gameStatus, legalMovesUci } from './game';
import { moveToSan, parseUci } from './notation';
import { Searcher, type SearchInfo } from './search';
import { NO_MOVE, START_FEN } from './types';
import type { EngineRequest, EngineResponse, PositionInfo, SearchSummary } from './protocol';

function summary(i: SearchInfo): SearchSummary {
  return {
    depth: i.depth, selDepth: i.selDepth, score: i.score, mate: i.mate, nodes: i.nodes, nps: i.nps,
    timeMs: Math.round(i.timeMs), pv: i.pvUci,
  };
}

export function createEngineHost(post: (msg: EngineResponse) => void): (req: EngineRequest) => void {
  let searcher = new Searcher(16);
  let board = new Board();

  const describe = (): PositionInfo => ({
    fen: board.toFen(),
    status: gameStatus(board),
    inCheck: board.inCheck(),
    sideToMove: board.side === 0 ? 'w' : 'b',
    legalMoves: legalMovesUci(board),
  });

  return (req: EngineRequest): void => {
    try {
      switch (req.type) {
        case 'init': {
          searcher = new Searcher(req.hashMB ?? 16);
          board = new Board();
          post({ type: 'ready', id: req.id, hashEntries: searcher.hashEntries });
          return;
        }
        case 'newGame': {
          searcher.newGame();
          board.setFen(START_FEN);
          post({ type: 'ok', id: req.id });
          return;
        }
        case 'setPosition': {
          const next = new Board(); // validate on a scratch board so a bad request never corrupts the current game
          const r = next.setFen(req.fen ?? START_FEN);
          if (!r.ok) { post({ type: 'position', id: req.id, ok: false, error: r.error }); return; }
          for (const u of req.moves ?? []) {
            const m = parseUci(next, u);
            if (m === NO_MOVE) {
              post({ type: 'position', id: req.id, ok: false, error: `illegal or malformed move '${u}' at ply ${next.ply + 1}` });
              return;
            }
            next.makeMove(m);
          }
          board = next;
          post({ type: 'position', id: req.id, ok: true, ...describe() });
          return;
        }
        case 'search': {
          const res = searcher.search(board, { softMs: req.softMs, hardMs: req.hardMs, maxDepth: req.maxDepth, maxNodes: req.maxNodes }, (i) =>
            post({ type: 'info', id: req.id, ...summary(i) }));
          const san = res.best !== NO_MOVE ? moveToSan(board, res.best) : null;
          post({
            type: 'bestmove', id: req.id, move: res.best !== NO_MOVE ? res.bestUci : null, san,
            completedDepth: res.completedDepth, aborted: res.aborted, ...summary(res),
          });
          return;
        }
        default: {
          const r = req as { id?: number; type?: string };
          post({ type: 'error', id: r.id ?? -1, message: `unknown request type '${String(r.type)}'` });
        }
      }
    } catch (e) {
      post({ type: 'error', id: (req as { id?: number }).id ?? -1, message: e instanceof Error ? e.message : String(e) });
    }
  };
}
