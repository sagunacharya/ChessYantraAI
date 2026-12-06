import { useEffect, useRef } from 'react';
import type { MoveRec, Outcome } from '../game/model';

export function MoveList({ moves, outcome }: { moves: MoveRec[]; outcome: Outcome }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    el.scrollLeft = el.scrollWidth;
  }, [moves.length]);

  const rows: { n: number; w: string; b?: string }[] = [];
  for (let i = 0; i < moves.length; i += 2) rows.push({ n: i / 2 + 1, w: moves[i].san, b: moves[i + 1]?.san });
  const lastIdx = moves.length - 1;
  const token = outcome.token ? (outcome.token === '1/2-1/2' ? '½–½' : outcome.token.replace('-', '–')) : null;

  return (
    <section className="moves" aria-label="Move list">
      <h2 className="eyebrow">Moves</h2>
      <div className="moves-scroll" ref={ref} tabIndex={0}>
        {moves.length === 0 ? (
          <p className="muted empty">The game begins when White makes a move.</p>
        ) : (
          <ol className="move-rows">
            {rows.map((r, i) => (
              <li key={r.n}>
                <span className="num">{r.n}</span>
                <span className={`mv${lastIdx === i * 2 ? ' current' : ''}`} aria-current={lastIdx === i * 2 ? 'true' : undefined}>{r.w}</span>
                <span className={`mv${lastIdx === i * 2 + 1 ? ' current' : ''}`} aria-current={lastIdx === i * 2 + 1 ? 'true' : undefined}>{r.b ?? ''}</span>
              </li>
            ))}
          </ol>
        )}
        {token && <p className="result-token">{token}</p>}
      </div>
    </section>
  );
}
