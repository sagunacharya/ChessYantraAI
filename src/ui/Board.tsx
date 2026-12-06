import { useEffect, useMemo, useRef, useState } from 'react';
import { parseSquare, sqToString } from '../engine/types';
import type { Color, Snapshot } from '../game/model';
import { PIECE_NAMES, Piece } from './Pieces';

interface BoardProps {
  snap: Snapshot;
  flipped: boolean;
  humanColor: Color;
  /** The human may move right now. */
  interactive: boolean;
  onMove: (uci: string, animate: boolean) => void;
}

interface Gesture {
  pointerId: number;
  sq: number;
  own: boolean;
  wasSelected: boolean;
  started: boolean;
  x0: number;
  y0: number;
  touch: boolean;
}

const PROMO_TYPE: Record<string, number> = { q: 5, r: 4, b: 3, n: 2 };
const PROMO_ORDER = ['q', 'r', 'b', 'n'];

// Display <-> engine (0x88) square mapping. Row 0 is the top of the screen.
const displaySq = (row: number, col: number, flipped: boolean): number =>
  (flipped ? row : 7 - row) * 16 + (flipped ? 7 - col : col);
const displayPos = (sq: number, flipped: boolean) => ({
  row: flipped ? sq >> 4 : 7 - (sq >> 4),
  col: flipped ? 7 - (sq & 7) : sq & 7,
});

export function Board({ snap, flipped, humanColor, interactive, onMove }: BoardProps) {
  const [selected, setSelected] = useState<number | null>(null);
  const [promo, setPromo] = useState<{ from: number; to: number; options: string[] } | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [cursor, setCursor] = useState(0x14); // e2
  const wrapRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const colorBit = humanColor === 'w' ? 0 : 1;

  // A new position (move, undo, new game) clears any half-finished interaction.
  useEffect(() => {
    setSelected(null);
    setPromo(null);
    setDrag(null);
    setHover(null);
    gesture.current = null;
  }, [snap.id]);

  // Losing the turn mid-gesture (e.g. new game while dragging) also cancels it.
  useEffect(() => {
    if (!interactive) { setSelected(null); setPromo(null); setDrag(null); setHover(null); gesture.current = null; }
  }, [interactive]);

  /** from-square -> (to-square -> legal UCI moves, several for promotions). Straight from the engine's list. */
  const movesFrom = useMemo(() => {
    const map = new Map<number, Map<number, string[]>>();
    for (const uci of snap.legal) {
      const from = parseSquare(uci.slice(0, 2));
      const to = parseSquare(uci.slice(2, 4));
      let inner = map.get(from);
      if (!inner) map.set(from, (inner = new Map()));
      const list = inner.get(to);
      if (list) list.push(uci); else inner.set(to, [uci]);
    }
    return map;
  }, [snap.legal]);

  const targets = selected !== null ? movesFrom.get(selected) : undefined;
  const last = snap.moves.length ? snap.moves[snap.moves.length - 1] : null;
  const animTo = useMemo(() => {
    const m = new Map<number, number>();
    for (const a of snap.anim) m.set(a.to, a.from);
    return m;
  }, [snap.anim]);

  const isOwn = (sq: number): boolean => snap.pieces[sq] !== 0 && snap.pieces[sq] >> 3 === colorBit;

  const squareAt = (clientX: number, clientY: number): number | null => {
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r || r.width === 0) return null;
    const col = Math.floor(((clientX - r.left) / r.width) * 8);
    const row = Math.floor(((clientY - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return displaySq(row, col, flipped);
  };

  /** Returns true if the move was played (or the promotion picker opened). */
  const tryMove = (from: number, to: number, animate: boolean): boolean => {
    const options = movesFrom.get(from)?.get(to);
    if (!options) return false;
    if (options[0].length === 5) {
      const letters = PROMO_ORDER.filter((l) => options.some((o) => o[4] === l));
      setPromo({ from, to, options: letters });
      return true;
    }
    onMove(options[0], animate);
    return true;
  };

  const clickSquare = (sq: number, wasSelected: boolean) => {
    if (selected !== null && targets?.has(sq)) { tryMove(selected, sq, true); return; }
    if (isOwn(sq)) { setSelected(wasSelected ? null : sq); return; }
    setSelected(null);
  };

  // ---- pointer (mouse, touch, pen) ---------------------------------------------------------------------
  const onPointerDown = (e: React.PointerEvent) => {
    if (!interactive || promo) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (sq === null) return;
    const own = isOwn(sq);
    gesture.current = {
      pointerId: e.pointerId, sq, own, wasSelected: selected === sq, started: false,
      x0: e.clientX, y0: e.clientY, touch: e.pointerType !== 'mouse',
    };
    if (own) { setSelected(sq); setCursor(sq); }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not fatal */ }
  };

  const moveGhost = (clientX: number, clientY: number, touch: boolean) => {
    const r = wrapRef.current?.getBoundingClientRect();
    const g = ghostRef.current;
    if (!r || !g) return;
    const size = r.width / 8;
    g.style.transform = `translate(${clientX - r.left - size / 2}px, ${clientY - r.top - size / 2}px) scale(${touch ? 1.35 : 1.1})`;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId || !g.own) return;
    if (!g.started) {
      const slop = g.touch ? 8 : 4;
      if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < slop) return;
      g.started = true;
      setDrag(g.sq);
    }
    moveGhost(e.clientX, e.clientY, g.touch);
    const sq = squareAt(e.clientX, e.clientY);
    setHover((h) => (h === sq ? h : sq));
  };

  const endGesture = (e: React.PointerEvent, cancelled: boolean) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    setDrag(null);
    setHover(null);
    if (cancelled) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (g.started) {
      if (sq !== null && sq !== g.sq) tryMove(g.sq, sq, false);
      return;
    }
    if (sq !== null) clickSquare(sq, g.wasSelected);
  };

  // ---- keyboard ----------------------------------------------------------------------------------------
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (promo) return;
    const step: Record<string, [number, number]> = {
      ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
    };
    const d = step[e.key];
    if (d) {
      e.preventDefault();
      const p = displayPos(cursor, flipped);
      const row = Math.min(7, Math.max(0, p.row + d[0]));
      const col = Math.min(7, Math.max(0, p.col + d[1]));
      setCursor(displaySq(row, col, flipped));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (interactive) clickSquare(cursor, selected === cursor);
    } else if (e.key === 'Escape') {
      setSelected(null);
    }
  };

  const choosePromotion = (letter: string) => {
    if (!promo) return;
    const uci = sqToString(promo.from) + sqToString(promo.to) + letter;
    setPromo(null);
    onMove(uci, true);
  };

  useEffect(() => {
    if (!promo) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPromo(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [promo]);

  // ---- render ------------------------------------------------------------------------------------------
  const rows = [];
  for (let row = 0; row < 8; row++) {
    const cells = [];
    for (let col = 0; col < 8; col++) {
      const sq = displaySq(row, col, flipped);
      const file = sq & 7;
      const rank = sq >> 4;
      const code = snap.pieces[sq];
      const dark = (file + rank) % 2 === 0;
      const isTarget = targets?.has(sq) ?? false;
      const isCapture = isTarget && code !== 0;
      // En passant lands on an empty square but still captures; the engine marks it with a pawn changing file.
      const epCapture = isTarget && code === 0 && selected !== null && (snap.pieces[selected] & 7) === 1 && (selected & 7) !== file;
      const from = animTo.get(sq);
      let style: React.CSSProperties | undefined;
      if (from !== undefined) {
        const a = displayPos(from, flipped);
        style = { ['--dx' as string]: a.col - col, ['--dy' as string]: a.row - row };
      }
      const name = code ? `${code >> 3 ? 'black' : 'white'} ${PIECE_NAMES[code & 7]}` : 'empty';
      const sqName = sqToString(sq);
      const cls = [
        'sq', dark ? 'dark' : 'light',
        sq === selected ? 'selected' : '',
        last && (sq === last.from || sq === last.to) ? 'last' : '',
        hover === sq && drag !== null && (targets?.has(sq) ?? false) ? 'hover' : '',
        cursor === sq ? 'cursor' : '',
      ].filter(Boolean).join(' ');
      cells.push(
        <div key={sq} id={`sq-${sqName}`} role="gridcell" className={cls}
          aria-label={`${sqName}, ${name}${sq === selected ? ', selected' : ''}${isTarget ? ', legal move' : ''}`}
          aria-selected={sq === selected}>
          {sq === snap.checkSq && <i className="hl-check" />}
          {code !== 0 && (
            <div key={from !== undefined ? `m${snap.id}` : 'p'} className={`piece${from !== undefined ? ' slide' : ''}${drag === sq ? ' lifted' : ''}`} style={style}>
              <Piece code={code} />
            </div>
          )}
          {isTarget && <i className={isCapture || epCapture ? 'ring' : 'dot'} />}
          {col === 0 && <span className="coord rank-c">{rank + 1}</span>}
          {row === 7 && <span className="coord file-c">{String.fromCharCode(97 + file)}</span>}
        </div>,
      );
    }
    rows.push(<div key={row} role="row" className="rank">{cells}</div>);
  }

  const ghostCode = drag !== null ? snap.pieces[drag] : 0;
  let promoUi = null;
  if (promo) {
    const p = displayPos(promo.to, flipped);
    const fromTop = p.row === 0;
    promoUi = (
      <div className="promo-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setPromo(null); }}>
        <div className="promo" role="dialog" aria-label="Choose promotion piece"
          style={{ left: `${p.col * 12.5}%`, top: fromTop ? '0%' : '50%' }}>
          {(fromTop ? promo.options : [...promo.options].reverse()).map((l, i) => (
            <button key={l} type="button" className="promo-opt" autoFocus={i === (fromTop ? 0 : promo.options.length - 1)}
              aria-label={`Promote to ${PIECE_NAMES[PROMO_TYPE[l]]}`} onClick={() => choosePromotion(l)}>
              <Piece code={PROMO_TYPE[l] | (colorBit << 3)} />
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="board-wrap" ref={wrapRef}>
      <div className={`board${interactive ? ' live' : ''}`} role="grid" aria-label="Chess board" tabIndex={0}
        aria-activedescendant={`sq-${sqToString(cursor)}`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={(e) => endGesture(e, false)} onPointerCancel={(e) => endGesture(e, true)}
        onContextMenu={(e) => e.preventDefault()} onKeyDown={onKeyDown}>
        {rows}
      </div>
      <div ref={ghostRef} className="ghost" style={{ display: drag !== null ? 'block' : 'none' }} aria-hidden="true">
        {ghostCode !== 0 && <Piece code={ghostCode} />}
      </div>
      {promoUi}
    </div>
  );
}
