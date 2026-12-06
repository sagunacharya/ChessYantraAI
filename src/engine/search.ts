// Iterative-deepening alpha-beta search. Structure follows the C++ reference (negamax + PVS + aspiration windows,
// bounded transposition table, quiescence with SEE-filtered captures, TT/MVV-LVA/SEE/killer/history ordering,
// check extension, reverse futility, null move, futility, late-move pruning, SEE pruning, LMR), re-implemented
// on typed arrays and the 0x88 board.
import { Board } from './board';
import { evaluate } from './eval';
import { generateLegal, generatePseudo, MOVES_PER_PLY } from './movegen';
import { moveToUci } from './notation';
import { F_EP, KNIGHT, BISHOP, ROOK, QUEEN, PAWN, NO_MOVE, movePromo } from './types';

export const MATE = 30000;
export const INF_SCORE = 32000;
export const MAX_PLY = 128;
export const isMateScore = (s: number): boolean => s >= MATE - MAX_PLY || s <= -MATE + MAX_PLY;

export interface SearchOptions {
  useTT: boolean; aspiration: boolean; nullMove: boolean; lmr: boolean; reverseFutility: boolean;
  futility: boolean; lateMovePruning: boolean; seePruning: boolean; killers: boolean; history: boolean;
}
export const DEFAULT_OPTIONS: SearchOptions = {
  useTT: true, aspiration: true, nullMove: true, lmr: true, reverseFutility: true,
  futility: true, lateMovePruning: true, seePruning: true, killers: true, history: true,
};

export interface SearchLimits {
  /** No new iteration is started once this much time has elapsed (default 1500 ms). */
  softMs: number;
  /** The search is aborted at this point and the last completed iteration is returned (default 1800 ms). */
  hardMs: number;
  maxDepth: number;
  /** 0 = unlimited. */
  maxNodes: number;
}
export const DEFAULT_LIMITS: SearchLimits = { softMs: 1500, hardMs: 1800, maxDepth: 64, maxNodes: 0 };

export interface SearchInfo {
  depth: number;
  selDepth: number;
  /** Centipawns from the side to move's view; mate scores are +-(MATE - ply). */
  score: number;
  /** Moves to mate (positive: side to move mates, negative: is mated) when the score is a mate score. */
  mate: number | null;
  nodes: number;
  nps: number;
  timeMs: number;
  best: number;
  bestUci: string;
  pv: number[];
  pvUci: string[];
}
export interface SearchResult extends SearchInfo {
  /** Number of fully completed iterations. 0 means the static 1-ply fallback was used. */
  completedDepth: number;
  /** True if the hard limit (or node limit) interrupted an unfinished iteration. */
  aborted: boolean;
}

const ORD_VAL = [0, 100, 320, 330, 500, 900, 20000];
const S_TT = 10_000_000, S_GOOD_CAP = 5_000_000, S_QPROMO = 4_500_000, S_KILLER1 = 4_000_000, S_KILLER2 = 3_900_000;
const S_BAD = -1_000_000;

const toTT = (s: number, ply: number): number => s >= MATE - MAX_PLY ? s + ply : s <= -MATE + MAX_PLY ? s - ply : s;
const fromTT = (s: number, ply: number): number => s >= MATE - MAX_PLY ? s - ply : s <= -MATE + MAX_PLY ? s + ply : s;

const B_NONE = 0, B_UPPER = 1, B_LOWER = 2, B_EXACT = 3;

export function mateIn(score: number): number | null {
  if (score >= MATE - MAX_PLY) return Math.ceil((MATE - score) / 2);
  if (score <= -MATE + MAX_PLY) return -Math.ceil((MATE + score) / 2);
  return null;
}

export class Searcher {
  opts: SearchOptions = { ...DEFAULT_OPTIONS };

  // Transposition table, struct-of-arrays, power-of-two entry count => bounded memory (12 bytes per entry).
  private ttSize = 0;
  private ttMask = 0;
  private ttKey = new Int32Array(0);
  private ttMove = new Int32Array(0);
  private ttScore = new Int16Array(0);
  private ttDepth = new Int8Array(0);
  private ttFlag = new Uint8Array(0); // bits 0-1 bound, 2-7 age
  private age = 0;

  private readonly killers = new Int32Array(MAX_PLY * 2);
  private readonly history = new Int32Array(2 * 128 * 128);
  private readonly pvTable = new Int32Array(MAX_PLY * MAX_PLY);
  private readonly pvLen = new Int32Array(MAX_PLY);
  private readonly mv = new Int32Array(MAX_PLY * MOVES_PER_PLY);
  private readonly sc = new Int32Array(MAX_PLY * MOVES_PER_PLY);
  private readonly quiets = new Int32Array(MAX_PLY * 64);
  private readonly lmr: Int32Array = new Int32Array(64 * 64);

  private lim: SearchLimits = DEFAULT_LIMITS;
  private t0 = 0;
  private nodes = 0;
  private selDepth = 0;
  private stopped = false;
  private rootBest = 0;

  constructor(hashMB = 16) {
    for (let d = 1; d < 64; d++)
      for (let i = 1; i < 64; i++) this.lmr[d * 64 + i] = Math.trunc(0.6 + (Math.log(d) * Math.log(i)) / 2.2);
    this.setHashMB(hashMB);
    this.newGame();
  }

  /** Resizes the transposition table (rounded DOWN to a power-of-two number of 12-byte entries; minimum 1024). */
  setHashMB(mb: number): void {
    const entries = Math.max(1024, Math.floor((mb * 1024 * 1024) / 12));
    let p = 1;
    while (p * 2 <= entries) p *= 2;
    this.ttSize = p;
    this.ttMask = p - 1;
    this.ttKey = new Int32Array(p);
    this.ttMove = new Int32Array(p);
    this.ttScore = new Int16Array(p);
    this.ttDepth = new Int8Array(p);
    this.ttFlag = new Uint8Array(p);
  }
  get hashEntries(): number { return this.ttSize; }
  get hashBytes(): number { return this.ttSize * 12; }

  newGame(): void {
    this.ttKey.fill(0); this.ttMove.fill(0); this.ttScore.fill(0); this.ttDepth.fill(0); this.ttFlag.fill(0);
    this.killers.fill(0);
    this.history.fill(0);
    this.age = 0;
  }

  private elapsed(): number { return performance.now() - this.t0; }

  private checkTime(): boolean {
    if (this.stopped) return true;
    if (this.lim.maxNodes && this.nodes >= this.lim.maxNodes) { this.stopped = true; return true; }
    if ((this.nodes & 1023) === 0 && this.elapsed() >= this.lim.hardMs) this.stopped = true;
    return this.stopped;
  }

  private scoreMoves(bd: Board, off: number, n: number, ttMove: number, ply: number): void {
    const mv = this.mv, sc = this.sc, b = bd.board;
    const us = bd.side;
    const k1 = this.killers[ply * 2], k2 = this.killers[ply * 2 + 1];
    const { killers, history } = this.opts;
    for (let i = off; i < off + n; i++) {
      const m = mv[i];
      if (m === ttMove) { sc[i] = S_TT; continue; }
      const from = m & 127, to = (m >> 7) & 127, fl = m >> 17, promo = (m >> 14) & 7;
      const attacker = b[from] & 7;
      if (fl & 1) {
        const v = (fl & F_EP) ? PAWN : b[to] & 7;
        const mvv = ORD_VAL[v] * 10 - ((ORD_VAL[attacker] / 10) | 0);
        const good = ORD_VAL[v] >= ORD_VAL[attacker] || bd.see(m) >= 0;
        let s = good ? S_GOOD_CAP + mvv : S_BAD + mvv;
        if (promo === QUEEN) s += 100000;
        sc[i] = s;
      } else if (promo) {
        sc[i] = promo === QUEEN ? S_QPROMO : S_BAD - 1000 + promo;
      } else if (killers && m === k1) sc[i] = S_KILLER1;
      else if (killers && m === k2) sc[i] = S_KILLER2;
      else sc[i] = history ? this.history[(us << 14) | (from << 7) | to] : 0;
    }
  }

  private qsearch(bd: Board, alpha: number, beta: number, ply: number, qd: number): number {
    this.nodes++;
    if (this.checkTime()) return 0;
    if (ply > this.selDepth) this.selDepth = ply;
    if (bd.isDraw()) return 0;
    if (ply >= MAX_PLY - 1) return evaluate(bd);

    const inCheck = bd.inCheck();
    const evasions = inCheck && qd > -8;
    let best: number;
    if (!evasions) {
      best = evaluate(bd);
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
    } else best = -MATE + ply;

    const off = ply * MOVES_PER_PLY;
    const mv = this.mv, sc = this.sc;
    const n = generatePseudo(bd, mv, off, !evasions) - off;
    this.scoreMoves(bd, off, n, 0, ply);
    const us = bd.side;
    let legal = 0;
    for (let i = off; i < off + n; i++) {
      let bi = i;
      for (let j = i + 1; j < off + n; j++) if (sc[j] > sc[bi]) bi = j;
      if (bi !== i) { const ts = sc[i]; sc[i] = sc[bi]; sc[bi] = ts; const tm = mv[i]; mv[i] = mv[bi]; mv[bi] = tm; }
      const m = mv[i];
      if (!evasions && sc[i] < S_BAD / 2 && !movePromo(m)) continue; // skip losing captures when not in check
      bd.makeMove(m);
      if (bd.isAttacked(bd.kingSq[us], us ^ 1)) { bd.unmakeMove(); continue; }
      legal++;
      const score = -this.qsearch(bd, -beta, -alpha, ply + 1, qd - 1);
      bd.unmakeMove();
      if (this.stopped) return 0;
      if (score > best) {
        best = score;
        if (score > alpha) { alpha = score; if (score >= beta) break; }
      }
    }
    if (evasions && legal === 0) return -MATE + ply;
    return best;
  }

  private negamax(bd: Board, depth: number, alpha: number, beta: number, ply: number, pv: boolean, canNull: boolean): number {
    this.pvLen[ply] = ply;
    const root = ply === 0;
    const us = bd.side;
    const inCheck = bd.inCheck();

    if (!root) {
      // 50-move draws do not apply when the side to move is in check (it might be mate); repetition/material always do.
      if (bd.isDraw() && !(inCheck && bd.halfmove >= 100 && bd.repetitionCount() === 0 && !bd.insufficientMaterial())) return 0;
      if (ply >= MAX_PLY - 1) return inCheck ? 0 : evaluate(bd);
      alpha = Math.max(alpha, -MATE + ply);
      beta = Math.min(beta, MATE - ply - 1);
      if (alpha >= beta) return alpha;
    }
    if (inCheck) depth++;
    if (depth <= 0) return this.qsearch(bd, alpha, beta, ply, 0);

    this.nodes++;
    if (this.checkTime()) return 0;
    if (ply > this.selDepth) this.selDepth = ply;

    // Transposition table probe
    let ttMove = 0;
    const idx = bd.hashLo & this.ttMask;
    const useTT = this.opts.useTT;
    const hit = useTT && (this.ttFlag[idx] & 3) !== B_NONE && this.ttKey[idx] === bd.hashHi;
    if (hit) {
      ttMove = this.ttMove[idx];
      if (!pv && this.ttDepth[idx] >= depth) {
        const s = fromTT(this.ttScore[idx], ply);
        const bnd = this.ttFlag[idx] & 3;
        if (bnd === B_EXACT || (bnd === B_LOWER && s >= beta) || (bnd === B_UPPER && s <= alpha)) return s;
      }
    }
    if (root && !ttMove) ttMove = this.rootBest;

    const staticEval = inCheck ? -INF_SCORE : evaluate(bd);
    const nonPawn = bd.pieceCount[(us << 3) | KNIGHT] + bd.pieceCount[(us << 3) | BISHOP] +
      bd.pieceCount[(us << 3) | ROOK] + bd.pieceCount[(us << 3) | QUEEN] > 0;
    const o = this.opts;

    if (!pv && !inCheck && Math.abs(beta) < MATE - MAX_PLY) {
      // reverse futility
      if (o.reverseFutility && depth <= 6 && nonPawn && staticEval - 85 * depth >= beta) return staticEval - 85 * depth;
      // null move (needs non-pawn material: zugzwang guard)
      if (o.nullMove && canNull && depth >= 3 && staticEval >= beta && nonPawn) {
        const R = 3 + ((depth / 4) | 0) + Math.min(((staticEval - beta) / 200) | 0, 2);
        bd.makeNull();
        const s = -this.negamax(bd, depth - 1 - R, -beta, -beta + 1, ply + 1, false, false);
        bd.unmakeNull();
        if (this.stopped) return 0;
        if (s >= beta) return isMateScore(s) ? beta : s;
      }
    }

    const off = ply * MOVES_PER_PLY;
    const mv = this.mv, sc = this.sc;
    const n = generatePseudo(bd, mv, off, false) - off;
    this.scoreMoves(bd, off, n, ttMove, ply);

    let best = -INF_SCORE;
    let bestMove = 0;
    const origAlpha = alpha;
    let legal = 0, quietSeen = 0, nq = 0;
    const qoff = ply * 64;
    const quiets = this.quiets;
    const kbase = ply * 2;

    for (let i = off; i < off + n; i++) {
      let bi = i;
      for (let j = i + 1; j < off + n; j++) if (sc[j] > sc[bi]) bi = j;
      if (bi !== i) { const ts = sc[i]; sc[i] = sc[bi]; sc[bi] = ts; const tm = mv[i]; mv[i] = mv[bi]; mv[bi] = tm; }
      const m = mv[i];
      const cap = (m >> 17) & 1, promo = (m >> 14) & 7;
      const quiet = !cap && !promo;

      bd.makeMove(m);
      if (bd.isAttacked(bd.kingSq[us], us ^ 1)) { bd.unmakeMove(); continue; }
      legal++;
      const givesCheck = bd.inCheck();
      if (quiet) quietSeen++;

      if (!pv && !inCheck && legal > 1 && !givesCheck && best > -MATE + MAX_PLY) {
        let prune = false;
        if (quiet) {
          if (o.lateMovePruning && depth <= 3 && quietSeen > 4 + depth * depth) prune = true;
          else if (o.futility && depth <= 2 && staticEval + 120 + 120 * depth <= alpha) prune = true;
        } else if (cap && o.seePruning && depth <= 4 && sc[i] < S_BAD / 2) prune = true; // losing capture
        if (prune) { bd.unmakeMove(); continue; }
      }

      const newDepth = depth - 1;
      let score: number;
      if (legal === 1) {
        score = -this.negamax(bd, newDepth, -beta, -alpha, ply + 1, pv, true);
      } else {
        let r = 0;
        if (o.lmr && depth >= 3 && quiet && !inCheck && !givesCheck && legal >= 3) {
          r = this.lmr[Math.min(depth, 63) * 64 + Math.min(legal, 63)];
          if (pv) r--;
          if (o.killers && (m === this.killers[kbase] || m === this.killers[kbase + 1])) r--;
          r = Math.max(0, Math.min(r, newDepth - 1));
        }
        score = -this.negamax(bd, newDepth - r, -alpha - 1, -alpha, ply + 1, false, true);
        if (score > alpha && r > 0) score = -this.negamax(bd, newDepth, -alpha - 1, -alpha, ply + 1, false, true);
        if (score > alpha && score < beta) score = -this.negamax(bd, newDepth, -beta, -alpha, ply + 1, true, true);
      }
      bd.unmakeMove();
      if (this.stopped) return 0;

      if (score > best) {
        best = score;
        bestMove = m;
        if (score > alpha) {
          alpha = score;
          // principal variation (triangular table)
          const pt = this.pvTable;
          pt[ply * MAX_PLY + ply] = m;
          const childLen = this.pvLen[ply + 1];
          for (let j = ply + 1; j < childLen; j++) pt[ply * MAX_PLY + j] = pt[(ply + 1) * MAX_PLY + j];
          this.pvLen[ply] = Math.max(ply + 1, childLen);
          if (score >= beta) {
            if (quiet) {
              if (this.killers[kbase] !== m) { this.killers[kbase + 1] = this.killers[kbase]; this.killers[kbase] = m; }
              const bonus = Math.min(depth * depth, 400);
              this.updateHistory(us, m, bonus);
              for (let k = 0; k < nq; k++) this.updateHistory(us, quiets[qoff + k], -bonus);
            }
            break;
          }
        }
      }
      if (quiet && nq < 64) quiets[qoff + nq++] = m;
    }

    if (legal === 0) return inCheck ? -MATE + ply : 0;

    if (useTT) {
      const bound = best >= beta ? B_LOWER : best > origAlpha ? B_EXACT : B_UPPER;
      const flag = this.ttFlag[idx];
      const occupied = (flag & 3) !== B_NONE;
      const sameKey = occupied && this.ttKey[idx] === bd.hashHi;
      const oldAge = (flag >> 2) !== this.age;
      const storedDepth = this.ttDepth[idx];
      if (!sameKey && !oldAge && occupied && storedDepth > depth + 2) {
        // keep a clearly deeper entry from the current search
      } else if (!(sameKey && storedDepth > depth && bound !== B_EXACT && !oldAge)) {
        this.ttKey[idx] = bd.hashHi;
        this.ttMove[idx] = bestMove ? bestMove : sameKey ? this.ttMove[idx] : 0;
        this.ttScore[idx] = toTT(best, ply);
        this.ttDepth[idx] = Math.min(depth, 127);
        this.ttFlag[idx] = bound | (this.age << 2);
      }
    }
    return best;
  }

  private updateHistory(us: number, m: number, bonus: number): void {
    const i = (us << 14) | ((m & 127) << 7) | ((m >> 7) & 127);
    const h = this.history[i];
    this.history[i] = h + bonus - Math.trunc((h * Math.abs(bonus)) / 16384);
  }

  /**
   * Searches `bd` (restored to its original state on return). Always returns a legal move if one exists
   * (best === 0 only when there are none). Returns the best move of the last COMPLETED iteration.
   */
  search(bd: Board, limits: Partial<SearchLimits> = {}, onInfo?: (info: SearchInfo) => void): SearchResult {
    // undefined fields (e.g. from an optional protocol message) must not override the defaults
    const lim: SearchLimits = { ...DEFAULT_LIMITS };
    for (const k of Object.keys(limits) as (keyof SearchLimits)[]) {
      const v = limits[k];
      if (typeof v === 'number' && Number.isFinite(v)) lim[k] = v;
    }
    this.lim = lim;
    this.t0 = performance.now();
    this.nodes = 0;
    this.selDepth = 0;
    this.stopped = false;
    this.rootBest = 0;
    this.age = (this.age + 1) & 63;
    this.killers.fill(0);
    for (let i = 0; i < this.history.length; i++) this.history[i] >>= 1;

    const res: SearchResult = {
      depth: 0, selDepth: 0, score: 0, mate: null, nodes: 0, nps: 0, timeMs: 0, best: NO_MOVE, bestUci: '',
      pv: [], pvUci: [], completedDepth: 0, aborted: false,
    };
    const rootBuf = new Int32Array(MOVES_PER_PLY);
    const nLegal = generateLegal(bd, rootBuf, 0);
    if (nLegal === 0) {
      res.score = bd.inCheck() ? -MATE : 0;
      res.mate = mateIn(res.score);
      return res;
    }

    // Fallback: best-looking legal move by a one-ply static look, so there is always a legal answer.
    {
      let bestS = -INF_SCORE;
      res.best = rootBuf[0];
      for (let i = 0; i < nLegal; i++) {
        bd.makeMove(rootBuf[i]);
        const s = -evaluate(bd);
        bd.unmakeMove();
        if (s > bestS) { bestS = s; res.best = rootBuf[i]; }
      }
      res.score = bestS;
      res.bestUci = moveToUci(res.best);
      res.pv = [res.best];
      res.pvUci = [res.bestUci];
    }
    const finish = (): SearchResult => {
      res.score = res.score + 0; // normalise -0 to 0
      res.nodes = this.nodes;
      res.timeMs = this.elapsed();
      res.nps = res.timeMs > 0 ? Math.round((this.nodes * 1000) / res.timeMs) : 0;
      res.aborted = this.stopped;
      res.mate = mateIn(res.score);
      return res;
    };
    if (nLegal === 1) { // forced move: no need to think
      res.depth = res.completedDepth = 1;
      this.nodes = 1;
      if (onInfo) onInfo(finish());
      return finish();
    }

    let prev = 0;
    let lastIterMs = 0;
    const maxDepth = Math.min(this.lim.maxDepth, MAX_PLY - 8);
    for (let depth = 1; depth <= maxDepth; depth++) {
      const iterStart = this.elapsed();
      // Time policy: never start an iteration after the soft limit, and skip it if (at a typical growth factor of
      // 1.6x) it could not finish before the hard limit anyway.
      if (depth > 1 && (iterStart >= this.lim.softMs || iterStart + lastIterMs * 1.6 >= this.lim.hardMs)) break;

      let delta = 25, alpha = -INF_SCORE, beta = INF_SCORE;
      if (this.opts.aspiration && depth >= 5) { alpha = Math.max(-INF_SCORE, prev - delta); beta = Math.min(INF_SCORE, prev + delta); }
      let score: number;
      for (;;) {
        score = this.negamax(bd, depth, alpha, beta, 0, true, false);
        if (this.stopped) break;
        if (score <= alpha) { beta = (alpha + beta) >> 1; alpha = Math.max(-INF_SCORE, score - delta); }
        else if (score >= beta) beta = Math.min(INF_SCORE, score + delta);
        else break;
        delta += delta >> 1;
      }
      if (this.stopped) break; // discard the unfinished iteration, keep the last completed one

      prev = score;
      res.depth = res.completedDepth = depth;
      res.score = score;
      res.selDepth = this.selDepth;
      const len = this.pvLen[0];
      res.pv = Array.from(this.pvTable.subarray(0, len));
      if (res.pv.length > 0 && res.pv[0] !== NO_MOVE) res.best = res.pv[0];
      this.rootBest = res.best;
      res.bestUci = moveToUci(res.best);
      res.pvUci = res.pv.map(moveToUci);
      lastIterMs = this.elapsed() - iterStart;
      if (onInfo) onInfo(finish());

      if (isMateScore(score) && depth >= (MATE - Math.abs(score)) + 2) break;
    }
    return finish();
  }
}

