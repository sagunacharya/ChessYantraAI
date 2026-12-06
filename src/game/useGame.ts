// Game controller. The engine's Board (main thread) is the single source of truth for legality, status, SAN and
// undo; the Web Worker does the searching. Nothing in the UI re-implements a chess rule.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board } from '../engine/board';
import { EngineClient } from '../engine/client';
import type { GameStatus } from '../engine/types';
import { loadPref, savePref } from './storage';
import {
  describeOutcome, diffMoves, makeSnapshot, playMove, sideOf,
  type Analysis, type Color, type MoveRec, type Outcome, type SidePref, type Snapshot,
} from './model';

/** The AI's reply is shown after a random 1-2 s so the pace feels steady and human. */
const MIN_REPLY_MS = 1000;
const MAX_REPLY_MS = 2000;

const PREFS: readonly SidePref[] = ['w', 'random', 'b'];

interface EngineHandle { client: EngineClient; ready: Promise<unknown> }

const resolveSide = (pref: SidePref): Color => (pref === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : pref);

export interface Game {
  snap: Snapshot;
  human: Color;
  pref: SidePref;
  flipped: boolean;
  thinking: boolean;
  analysis: Analysis | null;
  engineError: string | null;
  outcome: Outcome;
  /** The human may move right now. */
  canMove: boolean;
  canUndo: boolean;
  setPref(p: SidePref): void;
  /** Start a fresh game; an optional side preference is saved and used immediately. */
  newGame(p?: SidePref): void;
  undo(): void;
  flip(): void;
  claimDraw(): void;
  retryEngine(): void;
  /** Play a move chosen by the human (UCI). `animate` is false when the piece was already dragged into place. */
  playHuman(uci: string, animate: boolean): void;
}

export function useGame(): Game {
  const boardRef = useRef<Board | null>(null);
  if (boardRef.current === null) boardRef.current = new Board();
  const idRef = useRef(0);

  const [pref, setPrefState] = useState<SidePref>(() => loadPref('dk.side', PREFS, 'w'));
  const [human, setHuman] = useState<Color>(() => resolveSide(pref));
  const [flipped, setFlipped] = useState(human === 'b');
  const [snap, setSnap] = useState<Snapshot>(() => makeSnapshot(boardRef.current!, [], 0));
  const snapRef = useRef(snap);
  const [claimed, setClaimed] = useState<{ ply: number; status: GameStatus } | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  // ---- engine worker lifecycle -------------------------------------------------------------------------
  const engineRef = useRef<EngineHandle | null>(null);
  const getEngine = useCallback((): EngineHandle => {
    if (engineRef.current === null) {
      const client = new EngineClient();
      const ready = client.init(16);
      ready.catch(() => { /* surfaced through the search that awaits it */ });
      engineRef.current = { client, ready };
    }
    return engineRef.current;
  }, []);
  /** The search is synchronous inside the worker; terminating is the only way to cancel it. */
  const dropEngine = useCallback(() => {
    engineRef.current?.client.terminate();
    engineRef.current = null;
  }, []);
  useEffect(() => dropEngine, [dropEngine]);

  const publish = useCallback((moves: MoveRec[], anim: Snapshot['anim']) => {
    const next = makeSnapshot(boardRef.current!, moves, ++idRef.current, anim);
    snapRef.current = next;
    setSnap(next);
  }, []);

  const commit = useCallback((uci: string, animate: boolean): boolean => {
    const bd = boardRef.current!;
    const before = bd.board.slice();
    const rec = playMove(bd, uci);
    if (rec === null) return false;
    publish([...snapRef.current.moves, rec], animate ? diffMoves(before, bd.board, rec.from, rec.to) : []);
    return true;
  }, [publish]);

  // ---- derived state -----------------------------------------------------------------------------------
  const claimedStatus = claimed !== null && claimed.ply === snap.moves.length ? claimed.status : null;
  const outcome = useMemo(
    () => describeOutcome(snap.status, snap.side, human, claimedStatus),
    [snap.status, snap.side, human, claimedStatus],
  );
  const aiToMove = !outcome.over && snap.side !== human;
  const thinking = aiToMove && engineError === null;
  const canMove = !outcome.over && snap.side === human;
  // Undo needs at least one move by the human to take back.
  const canUndo = snap.moves.length > (human === 'w' ? 0 : 1);

  // ---- AI turn -----------------------------------------------------------------------------------------
  useEffect(() => {
    if (!aiToMove) return;
    let cancelled = false;
    let inFlight = true;
    let pauseTimer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    // Every reply takes a steady 1-2 seconds, even when the search finishes almost instantly.
    const targetMs = MIN_REPLY_MS + Math.random() * (MAX_REPLY_MS - MIN_REPLY_MS);
    setEngineError(null);
    setAnalysis(null);
    const { fen, legal, moves } = snapRef.current;
    const history = moves.map((m) => m.uci);

    (async () => {
      try {
        const { client, ready } = getEngine();
        await ready;
        const pos = await client.setPosition(undefined, history);
        if (pos.fen !== fen) throw new Error('Engine and UI positions diverged');
        const res = await client.search({}, (info) => {
          if (!cancelled) setAnalysis({ fen, info, done: false });
        });
        inFlight = false;
        if (cancelled) return;
        setAnalysis({ fen, done: true, info: res });
        if (res.move === null || !legal.includes(res.move)) throw new Error('Engine returned no legal move');
        const wait = targetMs - (Date.now() - startedAt);
        if (wait > 0) await new Promise<void>((resolve) => { pauseTimer = setTimeout(resolve, wait); });
        if (cancelled) return;
        commit(res.move, true);
      } catch (e) {
        inFlight = false;
        if (!cancelled) setEngineError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      if (pauseTimer !== undefined) clearTimeout(pauseTimer);
      if (inFlight) dropEngine();
    };
    // snap.id identifies the position being searched; retryKey re-runs after an error.
  }, [aiToMove, snap.id, retryKey]);

  // ---- actions -----------------------------------------------------------------------------------------
  const startGame = useCallback((p: SidePref) => {
    const h = resolveSide(p);
    boardRef.current = new Board();
    setHuman(h);
    setFlipped(h === 'b');
    setClaimed(null);
    setAnalysis(null);
    setEngineError(null);
    engineRef.current?.client.newGame().catch(() => { /* a dead worker is replaced on the next search */ });
    publish([], []);
  }, [publish]);

  const newGame = useCallback((p?: SidePref) => {
    if (p !== undefined && PREFS.includes(p)) {
      setPrefState(p);
      savePref('dk.side', p);
      startGame(p);
    } else {
      startGame(pref);
    }
  }, [startGame, pref]);

  const setPref = useCallback((p: SidePref) => {
    setPrefState(p);
    savePref('dk.side', p);
    // Before anyone has moved there is nothing to lose, so the choice applies immediately.
    if (snapRef.current.moves.length === 0) startGame(p);
  }, [startGame]);

  const undo = useCallback(() => {
    const bd = boardRef.current!;
    let moves = snapRef.current.moves;
    if (moves.length <= (human === 'w' ? 0 : 1)) return;
    do {
      bd.unmakeMove();
      moves = moves.slice(0, -1);
    } while (moves.length > 0 && sideOf(bd) !== human);
    setClaimed(null);
    setEngineError(null);
    publish(moves, []);
  }, [human, publish]);

  const playHuman = useCallback((uci: string, animate: boolean) => {
    if (!canMove) return;
    commit(uci, animate);
  }, [canMove, commit]);

  const claimDraw = useCallback(() => {
    const s = snapRef.current;
    if (s.status === 'draw-threefold' || s.status === 'draw-50-move') {
      setClaimed({ ply: s.moves.length, status: s.status });
    }
  }, []);

  return {
    snap, human, pref, flipped, thinking, analysis, engineError, outcome, canMove, canUndo,
    setPref, newGame, undo, claimDraw, playHuman,
    flip: useCallback(() => setFlipped((f) => !f), []),
    retryEngine: useCallback(() => { dropEngine(); setRetryKey((k) => k + 1); }, [dropEngine]),
  };
}
