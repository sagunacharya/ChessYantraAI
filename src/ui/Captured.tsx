import { Piece } from './Pieces';
import type { Color } from '../game/model';


const START_COUNTS: Record<number, number> = { 1: 8, 2: 2, 3: 2, 4: 2, 5: 1 };
const VALUE: Record<number, number> = { 1: 1, 2: 3, 3: 3, 4: 5, 5: 9 };
const ORDER = [5, 4, 3, 2, 1];


/** Material on the board, derived from the mailbox only for display (captures + balance). */
export function material(pieces: Int8Array) {
  const count = { w: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as Record<number, number>, b: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as Record<number, number> };
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) continue;
    const c = pieces[sq];
    if (!c) continue;
    const t = c & 7;
    if (t >= 1 && t <= 5) count[c >> 3 ? 'b' : 'w'][t]++;
  }
  const value = (side: Color) => ORDER.reduce((n, t) => n + VALUE[t] * count[side][t], 0);
  // Pieces `side` has captured = opponent's missing pieces.
  const captured = (side: Color) => {
    const opp: Color = side === 'w' ? 'b' : 'w';
    const out: number[] = [];
    for (const t of ORDER) {
      const missing = Math.max(0, START_COUNTS[t] - count[opp][t]);
      for (let i = 0; i < missing; i++) out.push(t);
    }
    return out;
  };
  return { captured, advantage: (side: Color) => value(side) - value(side === 'w' ? 'b' : 'w') };
}

export function Captured({ pieces, side }: { pieces: Int8Array; side: Color }) {
  const m = material(pieces);
  const list = m.captured(side);
  const adv = m.advantage(side);
  const oppBit = side === 'w' ? 1 : 0;
  if (list.length === 0 && adv <= 0) return <span className="captured" aria-hidden="true" />;
  return (
    <span className="captured" aria-label={`Captured pieces${adv > 0 ? `, ahead by ${adv}` : ''}`}>
      {list.map((t, i) => (
        <span key={i} className={`cap${i > 0 && list[i - 1] !== t ? ' gap' : ''}`}><Piece code={t | (oppBit << 3)} /></span>
      ))}
      {adv > 0 && <b className="adv">+{adv}</b>}
    </span>
  );
}
