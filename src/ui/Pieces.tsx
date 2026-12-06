// Original vector piece set (45x45 viewBox). Colours come from CSS (.pc-w / .pc-b) so it follows the theme.
import type { ReactElement } from 'react';

export const PIECE_NAMES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'] as const;

// Shared plinth: a stepped, turned base used by every piece.
const Base = ({ w = 26 }: { w?: number }) => (
  <>
    <rect className="body" x={22.5 - (w - 4) / 2} y="33.6" width={w - 4} height="2.6" rx="1.2" />
    <rect className="body" x={22.5 - w / 2} y="35.8" width={w} height="3.4" rx="1.5" />
    <path className="shine" d={`M${22.5 - w / 2 + 2} 37.1h${w - 4}`} />
  </>
);

const SHAPES: Record<number, ReactElement> = {
  1: (
    <>
      <path className="body" d="M22.5 22.6c-3.6 1.8-5.8 5.4-6.1 11h12.2c-.3-5.6-2.5-9.2-6.1-11Z" />
      <ellipse className="body" cx="22.5" cy="22.4" rx="6.2" ry="2" />
      <circle className="body" cx="22.5" cy="15.8" r="5.4" />
      <path className="shine" d="M19.8 13.6c.8-1.4 2.2-2.1 3.6-2" />
      <Base w={24} />
    </>
  ),
  2: (
    <>
      <path className="body" d="M14 33.6c.2-7 1.6-12 6-16.2-2.4.2-5 2-6.8 4.8-1.6-2.4-.7-5.8 2.6-9l1.7-5.4 3.9 3.2c3.2-2 7.7-1.3 10.6 3 3 4.5 3.2 12.2 2.4 19.6Z" />
      <path className="detail" d="M18.6 17.4c-1.6 1.4-3 3.3-3.7 5.4M26.4 14c3 1.8 5.1 5.8 5.4 10.4M24 15.6c2.4 1.4 4.2 4.8 4.4 8.8" />
      <circle className="eye" cx="19.6" cy="14.2" r="1.15" />
      <path className="detail" d="M12.9 20.6l2-1" />
      <path className="shine" d="M17.2 31c.3-3.6 1.2-6.2 3-8.6" />
      <Base w={26} />
    </>
  ),
  3: (
    <>
      <path className="body" d="M22.5 9.4c4.8 3.6 8.2 8 8.2 13 0 3.6-2.4 5.6-3.4 8.4l1.4 2.2H16.3l1.4-2.2c-1-2.8-3.4-4.8-3.4-8.4 0-5 3.4-9.4 8.2-13Z" />
      <circle className="body" cx="22.5" cy="7.6" r="2.7" />
      <path className="detail" d="M24.4 13.4l-4.4 6.6" />
      <ellipse className="body" cx="22.5" cy="31.4" rx="6.4" ry="1.7" />
      <path className="shine" d="M18.6 14.6c-1.6 2.4-2.4 5.2-1.8 8" />
      <Base w={26} />
    </>
  ),
  4: (
    <>
      <path className="body" d="M15.6 33.6 17 20h11l1.4 13.6Z" />
      <path className="body" d="M13.4 20.4v-4.6l2.4-1.8V10h3.8v2.6h2.4V10h1.8v2.6h2.4V10h3.8v4l2.4 1.8v4.6Z" />
      <rect className="body" x="13" y="19.4" width="19" height="2.4" rx="1" />
      <path className="detail" d="M16.4 26.4h12.2" />
      <path className="shine" d="M18 23.4v7.6" />
      <Base w={27} />
    </>
  ),
  5: (
    <>
      <path className="body" d="M11 15.2l4.4 17.2h14.2L34 15.2l-5.2 9.6-1.2-12.4-5.1 11.6-5.1-11.6-1.2 12.4Z" />
      <circle className="body" cx="11" cy="13.6" r="2.3" />
      <circle className="body" cx="17" cy="10.4" r="2.3" />
      <circle className="body" cx="22.5" cy="8.6" r="2.5" />
      <circle className="body" cx="28" cy="10.4" r="2.3" />
      <circle className="body" cx="34" cy="13.6" r="2.3" />
      <path className="body" d="M14.8 31.4c2.6-1.2 12.8-1.2 15.4 0l.6 2.2H14.2Z" />
      <path className="detail" d="M17 28h11" />
      <path className="shine" d="M16.4 25.8l-3.4-7.6" />
      <Base w={27} />
    </>
  ),
  6: (
    <>
      <path className="cross" d="M22.5 3.6v8.2M18.8 7.2h7.4" />
      <path className="body" d="M22.5 12.6c3.4 0 5.6 1.6 6 3.8 3.4.6 6.2 3.4 5.4 7.6l-1.6 8.4c-1.2 1.2-3 1.8-4.4 1.8h-10.8c-1.4 0-3.2-.6-4.4-1.8L11.1 24c-.8-4.2 2-7 5.4-7.6.4-2.2 2.6-3.8 6-3.8Z" />
      <path className="detail" d="M15.6 21.6c4.4 1.6 9.4 1.6 13.8 0M14.8 27.4h15.4" />
      <path className="shine" d="M15.6 18.4c-2.4.6-4 2.4-3.8 4.8" />
      <Base w={27} />
    </>
  ),
};

/** `code` is an engine piece code: type | color << 3. */
export function Piece({ code }: { code: number }) {
  const type = code & 7;
  return (
    <svg className={`pc ${code >> 3 ? 'pc-b' : 'pc-w'}`} viewBox="0 0 45 45" aria-hidden="true" focusable="false">
      {SHAPES[type]}
    </svg>
  );
}
