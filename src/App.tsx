import { useState, type ReactNode } from 'react';
import { useGame } from './game/useGame';
import type { Color } from './game/model';
import { Board } from './ui/Board';
import { Captured } from './ui/Captured';
import { MoveList } from './ui/MoveList';
import { NewGameDialog } from './ui/NewGameDialog';
import { Piece } from './ui/Pieces';

const colorName = (c: Color) => (c === 'w' ? 'White' : 'Black');

const Icon = {
  plus: <path d="M12 5v14M5 12h14" />,
  undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  flip: <path d="M7 4v13M3 13l4 4 4-4M17 20V7M13 11l4-4 4 4" />,
};
const Ico = ({ d }: { d: keyof typeof Icon }) => (
  <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{Icon[d]}</svg>
);

/** Shared gradients for the piece set (referenced by id from every piece svg). */
function PieceDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="pg-w" x1="0" y1="0" x2="0.9" y2="1">
          <stop offset="0" stopColor="#ffffff" /><stop offset="0.45" stopColor="#f1f3f0" /><stop offset="1" stopColor="#aeb7b4" />
        </linearGradient>
        <linearGradient id="pg-b" x1="0" y1="0" x2="0.9" y2="1">
          <stop offset="0" stopColor="#5a5f72" /><stop offset="0.45" stopColor="#262935" /><stop offset="1" stopColor="#07080c" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function PlayerCard({ name, color, active, pieces, avatar, children }: { name: string; color: Color; active: boolean; pieces: Int8Array; avatar: number; children?: ReactNode }) {
  return (
    <div className={`player${active ? ' active' : ''}`}>
      <span className={`avatar ${color === 'w' ? 'av-w' : 'av-b'}`} aria-hidden="true"><Piece code={avatar} /></span>
      <span className="pinfo">
        <span className="pname">{name}<span className="pcolor">{colorName(color)}</span></span>
        <Captured pieces={pieces} side={color} />
      </span>
      <span className="pextra">{children}</span>
    </div>
  );
}

export default function App() {
  const g = useGame();
  const { snap, human, flipped, outcome } = g;
  const [dialog, setDialog] = useState(false);
  const ai: Color = human === 'w' ? 'b' : 'w';
  const top: Color = flipped ? 'w' : 'b';
  const bottom: Color = flipped ? 'b' : 'w';

  const bar = (c: Color) => (
    <PlayerCard name={c === human ? 'You' : 'Yantra AI'} color={c} pieces={snap.pieces}
      active={!outcome.over && snap.side === c} avatar={c === human ? 1 | (c === 'w' ? 0 : 8) : 2 | (c === 'w' ? 0 : 8)}>
      {c === ai && g.thinking && (
        <span className="thinking" role="status">
          <span className="dots" aria-hidden="true"><i /><i /><i /></span>
          Thinking
        </span>
      )}
      {!outcome.over && snap.side === c && c === human && !g.thinking && <span className="turn">Your turn</span>}
    </PlayerCard>
  );

  let status: ReactNode;
  let statusTone = 'info';
  if (g.engineError) {
    statusTone = 'loss';
    status = (<><div className="s-text"><strong>Yantra AI stopped</strong><span>{g.engineError}</span></div>
      <button type="button" className="btn small" onClick={g.retryEngine}>Retry</button></>);
  } else if (outcome.over) {
    statusTone = outcome.tone;
    status = (<><div className="s-text"><strong>{outcome.title}</strong><span>{outcome.detail}</span></div>
      <button type="button" className="btn primary small" onClick={() => setDialog(true)}>Play again</button></>);
  } else if (outcome.claimable) {
    statusTone = 'draw';
    status = (<><div className="s-text"><strong>{snap.inCheck ? 'Check! ' : ''}Draw available</strong><span>{outcome.detail}</span></div>
      <button type="button" className="btn small" onClick={g.claimDraw}>Claim draw</button></>);
  } else if (g.thinking) {
    status = <div className="s-text"><strong>Yantra AI is thinking</strong><span>{snap.inCheck ? 'You gave check.' : 'Preparing its reply…'}</span></div>;
  } else {
    status = <div className="s-text"><strong>{snap.inCheck ? 'Check!' : 'Your move'}</strong><span>Playing as {colorName(human)}.</span></div>;
  }

  const startGame = (p: Parameters<typeof g.newGame>[0]) => { setDialog(false); g.newGame(p); };

  return (
    <div className="app">
      <PieceDefs />
      <div className="bg-glow" aria-hidden="true" />

      <header className="topbar">
        <img src="/favicon.svg" alt="" width="34" height="34" />
        <div className="brand"><h1>Chess<span>Yantra</span></h1><p>The art of the game</p></div>
      </header>

      <main className="layout">
        <section className="board-col" aria-label="Game">
          {bar(top)}
          <div className="frame"><Board snap={snap} flipped={flipped} humanColor={human} interactive={g.canMove} onMove={g.playHuman} /></div>
          {bar(bottom)}
          <div className={`status tone-${statusTone}`} role="status" aria-live="polite">{status}</div>
        </section>

        <aside className="side-col">
          <div className="panel brand-card">
            <div className="bc-ico"><Piece code={2} /></div>
            <div><strong>You vs Yantra AI</strong><span className="muted">{snap.moves.length === 0 ? 'Ready when you are' : `Move ${Math.floor(snap.moves.length / 2) + 1}`}</span></div>
          </div>
          <div className="panel moves-panel"><MoveList moves={snap.moves} outcome={outcome} /></div>
          <div className="panel actions">
            <button type="button" className="btn primary" onClick={() => setDialog(true)}><Ico d="plus" />New game</button>
            <button type="button" className="btn" onClick={g.undo} disabled={!g.canUndo}><Ico d="undo" />Undo</button>
            <button type="button" className="btn" onClick={g.flip}><Ico d="flip" />Flip</button>
          </div>
        </aside>
      </main>

      <nav className="dock" aria-label="Game controls">
        <button type="button" className="dock-btn" onClick={() => setDialog(true)}><Ico d="plus" /><span>New</span></button>
        <button type="button" className="dock-btn" onClick={g.undo} disabled={!g.canUndo}><Ico d="undo" /><span>Undo</span></button>
        <button type="button" className="dock-btn" onClick={g.flip}><Ico d="flip" /><span>Flip</span></button>
      </nav>

      {dialog && <NewGameDialog initial={g.pref} onStart={startGame} onClose={() => setDialog(false)} />}
    </div>
  );
}
