import { useEffect, useState } from 'react';
import type { SidePref } from '../game/model';
import { Piece } from './Pieces';

const OPTIONS: { v: SidePref; label: string; sub: string; code: number | null }[] = [
  { v: 'w', label: 'White', sub: 'You move first', code: 6 },
  { v: 'random', label: 'Surprise me', sub: 'Random side', code: null },
  { v: 'b', label: 'Black', sub: 'Yantra AI opens', code: 6 | 8 },
];

export function NewGameDialog({ initial, onStart, onClose }: { initial: SidePref; onStart: (p: SidePref) => void; onClose: () => void }) {
  const [choice, setChoice] = useState<SidePref>(initial);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="ng-title">
        <div className="sheet-grab" aria-hidden="true" />
        <h2 id="ng-title">New game</h2>
        <p className="muted">Choose your side, then face Yantra AI.</p>
        <div className="side-grid" role="radiogroup" aria-label="Play as">
          {OPTIONS.map((o) => (
            <button key={o.v} type="button" role="radio" aria-checked={choice === o.v}
              className={`side-opt${choice === o.v ? ' on' : ''}`} onClick={() => setChoice(o.v)}>
              <span className="side-ico">
                {o.code !== null ? <Piece code={o.code} /> : (
                  <span className="half"><Piece code={6} /><Piece code={6 | 8} /></span>
                )}
              </span>
              <strong>{o.label}</strong>
              <small>{o.sub}</small>
            </button>
          ))}
        </div>
        <div className="sheet-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" autoFocus onClick={() => onStart(choice)}>Start game</button>
        </div>
      </div>
    </div>
  );
}
