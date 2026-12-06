# ChessYantra

Play chess against an AI in your browser. Pure TypeScript engine running in a Web Worker, React 19 + Vite UI.
Everything runs client-side: no server, no API, no database, no environment variables.

```
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + build to dist/
npm run preview  # serve dist/ locally
```

## Deploy on Vercel
Import the repo. Vercel detects Vite (build `npm run build`, output `dist`); `vercel.json` adds security headers
and long-lived caching for hashed assets. No env vars needed.

## Layout
* `src/engine/` — board (0x88), move generation, evaluation, search, SAN/UCI, worker protocol
* `src/game/` — game model + `useGame` hook (engine is the only source of chess rules)
* `src/ui/` — Board, MoveList, Captured, Pieces, NewGameDialog
