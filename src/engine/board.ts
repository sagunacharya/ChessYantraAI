import {
  BB, BISHOP, BK, BLACK, BN, BP, BQ, BR, CASTLE_BK, CASTLE_BQ, CASTLE_WK, CASTLE_WQ, F_CAPTURE, F_CASTLE, F_DOUBLE,
  F_EP, GameStatus, KING, KNIGHT, NO_MOVE, PAWN, QUEEN, ROOK, START_FEN, WB, WHITE, WK, WN, WP, WQ, WR,
  parseSquare, sqToString,
} from './types';
import { ALL_DIRS, DIAG_DIRS, KING_OFF, KNIGHT_OFF, ORTH_DIRS, squareAttacked } from './attacks';
import {
  Z_CASTLE_HI, Z_CASTLE_LO, Z_EP_HI, Z_EP_LO, Z_PIECE_HI, Z_PIECE_LO, Z_SIDE_HI, Z_SIDE_LO,
} from './zobrist';

const CASTLE_MASK = new Uint8Array(128).fill(15);
CASTLE_MASK[4] = 15 & ~(CASTLE_WK | CASTLE_WQ);
CASTLE_MASK[7] = 15 & ~CASTLE_WK;
CASTLE_MASK[0] = 15 & ~CASTLE_WQ;
CASTLE_MASK[116] = 15 & ~(CASTLE_BK | CASTLE_BQ);
CASTLE_MASK[119] = 15 & ~CASTLE_BK;
CASTLE_MASK[112] = 15 & ~CASTLE_BQ;

const SEE_VAL = [0, 100, 320, 330, 500, 900, 20000];
const FEN_PIECES = 'PNBRQKpnbrqk';

export type FenResult = { ok: true } | { ok: false; error: string };

export class Board {
  /** 0x88 mailbox of piece codes. */
  readonly board = new Int8Array(128);
  side = WHITE;
  castling = 0;
  /** En passant target square (set after EVERY double pawn push, as in the FEN spec) or -1. */
  ep = -1;
  /** True when `ep` is part of the hash, i.e. an en passant capture is actually legal. */
  epHashed = false;
  halfmove = 0;
  fullmove = 1;
  hashLo = 0;
  hashHi = 0;
  readonly kingSq = new Int32Array(2);

  // Piece lists: plSq[color * 16 + i] for i < plCnt[color]; plIdx[sq] = index of the piece standing on sq.
  readonly plSq = new Int32Array(32);
  readonly plCnt = new Int32Array(2);
  readonly plIdx = new Int8Array(128);
  /** Number of pieces per piece code. */
  readonly pieceCount = new Int32Array(16);

  // Undo stack (also serves as the position history for repetition detection).
  ply = 0;
  private cap = 1024;
  undoMove = new Int32Array(1024);
  undoCaptured = new Uint8Array(1024);
  undoCastling = new Uint8Array(1024);
  undoEp = new Int16Array(1024);
  undoEpHashed = new Uint8Array(1024);
  undoHalf = new Uint16Array(1024);
  undoHashLo = new Int32Array(1024);
  undoHashHi = new Int32Array(1024);

  private readonly seeGain = new Int32Array(40);
  private readonly seeSq = new Int32Array(40);
  private readonly seePc = new Int32Array(40);
  private lvaType = 0;
  private readonly pinScratch = new Int32Array(8);

  constructor(fen: string = START_FEN) {
    const r = this.setFen(fen);
    if (!r.ok) throw new Error('Invalid FEN: ' + r.error);
  }

  // ---------------------------------------------------------------------------------------------------------
  // Basic queries
  // ---------------------------------------------------------------------------------------------------------

  isAttacked(sq: number, by: number): boolean {
    return squareAttacked(this.board, sq, by);
  }

  inCheck(): boolean {
    return squareAttacked(this.board, this.kingSq[this.side], this.side ^ 1);
  }

  // ---------------------------------------------------------------------------------------------------------
  // FEN
  // ---------------------------------------------------------------------------------------------------------

  /**
   * Strict, transactional FEN import: on failure the current position is left untouched.
   * Rejects: wrong field count, malformed placement, bad characters, anything other than exactly one king per
   * side, pawns on ranks 1/8, too many pieces/pawns/promotions, adjacent kings, the side NOT to move being in
   * check, castling rights without king/rook on their home squares, malformed or impossible en passant squares,
   * and non-numeric move counters.
   */
  setFen(fen: string): FenResult {
    const fail = (error: string): FenResult => ({ ok: false, error });
    if (typeof fen !== 'string') return fail('FEN must be a string');
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4 || parts.length > 6) return fail('FEN must have 4 to 6 space-separated fields');
    const [placement, stm, castleStr, epStr, hmStr = '0', fmStr = '1'] = parts;

    const rows = placement.split('/');
    if (rows.length !== 8) return fail('piece placement must have 8 ranks');
    const tmp = new Int8Array(128);
    const counts = new Int32Array(16);
    for (let i = 0; i < 8; i++) {
      const rank = 7 - i;
      let file = 0;
      let prevDigit = false;
      for (const ch of rows[i]) {
        if (ch >= '1' && ch <= '8') {
          if (prevDigit) return fail(`rank ${rank + 1}: two consecutive digits`);
          file += ch.charCodeAt(0) - 48;
          prevDigit = true;
          if (file > 8) return fail(`rank ${rank + 1} has more than 8 squares`);
        } else {
          const idx = FEN_PIECES.indexOf(ch);
          if (idx < 0) return fail(`invalid piece character '${ch}'`);
          if (file > 7) return fail(`rank ${rank + 1} has more than 8 squares`);
          const piece = idx < 6 ? idx + 1 : idx - 6 + 9;
          tmp[rank * 16 + file] = piece;
          counts[piece]++;
          file++;
          prevDigit = false;
        }
      }
      if (file !== 8) return fail(`rank ${rank + 1} does not have 8 squares`);
    }

    if (counts[WK] !== 1 || counts[BK] !== 1) return fail('each side must have exactly one king');
    for (let f = 0; f < 8; f++) {
      for (const r of [0, 7]) {
        const p = tmp[r * 16 + f];
        if (p === WP || p === BP) return fail('pawns cannot stand on the first or last rank');
      }
    }
    for (const c of [0, 1]) {
      const o = c << 3;
      const pawns = counts[o | PAWN];
      if (pawns > 8) return fail(`${c ? 'black' : 'white'} has more than 8 pawns`);
      let total = 0;
      for (let t = 1; t <= 6; t++) total += counts[o | t];
      if (total > 16) return fail(`${c ? 'black' : 'white'} has more than 16 pieces`);
      const extra =
        Math.max(0, counts[o | QUEEN] - 1) + Math.max(0, counts[o | ROOK] - 2) +
        Math.max(0, counts[o | BISHOP] - 2) + Math.max(0, counts[o | KNIGHT] - 2);
      if (extra > 8 - pawns) return fail(`${c ? 'black' : 'white'} has too many promoted pieces for its pawn count`);
    }

    let wk = -1, bk = -1;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) continue;
      if (tmp[s] === WK) wk = s;
      else if (tmp[s] === BK) bk = s;
    }
    if (Math.abs((wk & 7) - (bk & 7)) <= 1 && Math.abs((wk >> 4) - (bk >> 4)) <= 1) return fail('kings are adjacent');

    if (stm !== 'w' && stm !== 'b') return fail("side to move must be 'w' or 'b'");
    const side = stm === 'w' ? WHITE : BLACK;
    // The side that just moved must not have left its own king capturable.
    if (squareAttacked(tmp, side === WHITE ? bk : wk, side)) return fail('the side not to move is in check');

    let castling = 0;
    if (castleStr !== '-') {
      if (!/^[KQkq]{1,4}$/.test(castleStr)) return fail('invalid castling field');
      for (const ch of castleStr) {
        const bit = ch === 'K' ? CASTLE_WK : ch === 'Q' ? CASTLE_WQ : ch === 'k' ? CASTLE_BK : CASTLE_BQ;
        if (castling & bit) return fail('duplicate castling right');
        castling |= bit;
      }
      if (castling & CASTLE_WK && !(tmp[4] === WK && tmp[7] === WR)) return fail("castling right 'K' without king e1 and rook h1");
      if (castling & CASTLE_WQ && !(tmp[4] === WK && tmp[0] === WR)) return fail("castling right 'Q' without king e1 and rook a1");
      if (castling & CASTLE_BK && !(tmp[116] === BK && tmp[119] === BR)) return fail("castling right 'k' without king e8 and rook h8");
      if (castling & CASTLE_BQ && !(tmp[116] === BK && tmp[112] === BR)) return fail("castling right 'q' without king e8 and rook a8");
    }

    let ep = -1;
    if (epStr !== '-') {
      ep = parseSquare(epStr);
      if (ep < 0) return fail('invalid en passant square');
      const wantRank = side === WHITE ? 5 : 2;
      if (ep >> 4 !== wantRank) return fail('en passant square is on the wrong rank for the side to move');
      const pushed = ep + (side === WHITE ? -16 : 16); // square of the pawn that just double-pushed
      const origin = ep + (side === WHITE ? 16 : -16);
      if (tmp[pushed] !== (side === WHITE ? BP : WP)) return fail('en passant square has no pawn in front of it');
      if (tmp[ep] !== 0 || tmp[origin] !== 0) return fail('en passant square or its origin square is occupied');
    }

    if (!/^\d+$/.test(hmStr)) return fail('halfmove clock must be a non-negative integer');
    if (!/^\d+$/.test(fmStr)) return fail('fullmove number must be a positive integer');
    const hm = parseInt(hmStr, 10), fm = parseInt(fmStr, 10);
    if (hm > 9999) return fail('halfmove clock is unreasonably large');
    if (fm < 1 || fm > 99999) return fail('fullmove number out of range');

    // ---- commit ----
    this.board.fill(0);
    this.plCnt.fill(0);
    this.pieceCount.fill(0);
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) continue;
      if (tmp[s]) this.addPiece(tmp[s], s);
    }
    this.side = side;
    this.castling = castling;
    this.ep = ep;
    this.halfmove = hm;
    this.fullmove = fm;
    this.ply = 0;
    this.epHashed = ep >= 0 && this.epCapturePossible();
    this.recomputeHash();
    return { ok: true };
  }

  toFen(): string {
    let s = '';
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.board[r * 16 + f];
        if (p === 0) empty++;
        else {
          if (empty) { s += empty; empty = 0; }
          s += FEN_PIECES[p < 8 ? p - 1 : p - 9 + 6];
        }
      }
      if (empty) s += empty;
      if (r) s += '/';
    }
    s += this.side === WHITE ? ' w ' : ' b ';
    if (!this.castling) s += '-';
    else {
      if (this.castling & CASTLE_WK) s += 'K';
      if (this.castling & CASTLE_WQ) s += 'Q';
      if (this.castling & CASTLE_BK) s += 'k';
      if (this.castling & CASTLE_BQ) s += 'q';
    }
    s += ' ' + (this.ep < 0 ? '-' : sqToString(this.ep));
    return s + ' ' + this.halfmove + ' ' + this.fullmove;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Hashing
  // ---------------------------------------------------------------------------------------------------------

  /** Recomputes the Zobrist key from scratch (used for import and for verifying the incremental key). */
  computeHash(): [number, number] {
    let lo = 0, hi = 0;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) continue;
      const p = this.board[s];
      if (p) { lo ^= Z_PIECE_LO[p * 128 + s]; hi ^= Z_PIECE_HI[p * 128 + s]; }
    }
    if (this.side === BLACK) { lo ^= Z_SIDE_LO; hi ^= Z_SIDE_HI; }
    lo ^= Z_CASTLE_LO[this.castling]; hi ^= Z_CASTLE_HI[this.castling];
    if (this.ep >= 0 && this.epHashed) { lo ^= Z_EP_LO[this.ep & 7]; hi ^= Z_EP_HI[this.ep & 7]; }
    return [lo, hi];
  }

  private recomputeHash(): void {
    const [lo, hi] = this.computeHash();
    this.hashLo = lo;
    this.hashHi = hi;
  }

  /**
   * True if the side to move has a LEGAL en passant capture on the current ep square (a pinned pawn does not
   * count). Only then does the ep square distinguish positions for repetition purposes (FIDE art. 9.2.3).
   */
  epCapturePossible(): boolean {
    const ep = this.ep;
    if (ep < 0) return false;
    const b = this.board;
    const us = this.side;
    const pawn = us === WHITE ? WP : BP;
    const victim = ep + (us === WHITE ? -16 : 16);
    const ksq = this.kingSq[us];
    const c1 = us === WHITE ? ep - 15 : ep + 15;
    const c2 = us === WHITE ? ep - 17 : ep + 17;
    for (let i = 0; i < 2; i++) {
      const from = i === 0 ? c1 : c2;
      if (from & 0x88 || b[from] !== pawn) continue;
      const vp = b[victim];
      b[from] = 0; b[victim] = 0; b[ep] = pawn;
      const attacked = squareAttacked(b, ksq, us ^ 1);
      b[ep] = 0; b[victim] = vp; b[from] = pawn;
      if (!attacked) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Piece-list primitives (no hashing)
  // ---------------------------------------------------------------------------------------------------------

  private addPiece(p: number, s: number): void {
    const c = p >> 3;
    this.board[s] = p;
    this.plSq[c * 16 + this.plCnt[c]] = s;
    this.plIdx[s] = this.plCnt[c]++;
    this.pieceCount[p]++;
    if ((p & 7) === KING) this.kingSq[c] = s;
  }

  private removePiece(s: number): void {
    const p = this.board[s];
    const c = p >> 3;
    const i = this.plIdx[s];
    const last = --this.plCnt[c];
    const lastSq = this.plSq[c * 16 + last];
    this.plSq[c * 16 + i] = lastSq;
    this.plIdx[lastSq] = i;
    this.board[s] = 0;
    this.pieceCount[p]--;
  }

  private movePiece(from: number, to: number): void {
    const p = this.board[from];
    const c = p >> 3;
    const i = this.plIdx[from];
    this.plSq[c * 16 + i] = to;
    this.plIdx[to] = i;
    this.board[to] = p;
    this.board[from] = 0;
    if ((p & 7) === KING) this.kingSq[c] = to;
  }

  private ensureStack(): void {
    if (this.ply < this.cap) return;
    const n = this.cap * 2;
    const grow = <T extends Int32Array | Uint8Array | Int16Array | Uint16Array>(a: T): T => {
      const b = new (a.constructor as { new (n: number): T })(n);
      b.set(a);
      return b;
    };
    this.undoMove = grow(this.undoMove);
    this.undoCaptured = grow(this.undoCaptured);
    this.undoCastling = grow(this.undoCastling);
    this.undoEp = grow(this.undoEp);
    this.undoEpHashed = grow(this.undoEpHashed);
    this.undoHalf = grow(this.undoHalf);
    this.undoHashLo = grow(this.undoHashLo);
    this.undoHashHi = grow(this.undoHashHi);
    this.cap = n;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Make / unmake
  // ---------------------------------------------------------------------------------------------------------

  /** Plays a pseudo-legal move. The caller must verify legality (king not attacked) afterwards if needed. */
  makeMove(m: number): void {
    const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, fl = m >> 17;
    const us = this.side;
    const piece = this.board[from];
    this.ensureStack();
    const n = this.ply++;
    this.undoMove[n] = m;
    this.undoCastling[n] = this.castling;
    this.undoEp[n] = this.ep;
    this.undoEpHashed[n] = this.epHashed ? 1 : 0;
    this.undoHalf[n] = this.halfmove;
    this.undoHashLo[n] = this.hashLo;
    this.undoHashHi[n] = this.hashHi;

    let lo = this.hashLo, hi = this.hashHi;
    if (this.epHashed) { lo ^= Z_EP_LO[this.ep & 7]; hi ^= Z_EP_HI[this.ep & 7]; }

    let captured = 0;
    if (fl & F_EP) {
      const capSq = to + (us === WHITE ? -16 : 16);
      captured = this.board[capSq];
      lo ^= Z_PIECE_LO[captured * 128 + capSq]; hi ^= Z_PIECE_HI[captured * 128 + capSq];
      this.removePiece(capSq);
    } else if (fl & F_CAPTURE) {
      captured = this.board[to];
      lo ^= Z_PIECE_LO[captured * 128 + to]; hi ^= Z_PIECE_HI[captured * 128 + to];
      this.removePiece(to);
    }
    this.undoCaptured[n] = captured;

    if (promo) {
      const placed = (us << 3) | promo;
      lo ^= Z_PIECE_LO[piece * 128 + from] ^ Z_PIECE_LO[placed * 128 + to];
      hi ^= Z_PIECE_HI[piece * 128 + from] ^ Z_PIECE_HI[placed * 128 + to];
      this.removePiece(from);
      this.addPiece(placed, to);
    } else {
      lo ^= Z_PIECE_LO[piece * 128 + from] ^ Z_PIECE_LO[piece * 128 + to];
      hi ^= Z_PIECE_HI[piece * 128 + from] ^ Z_PIECE_HI[piece * 128 + to];
      this.movePiece(from, to);
    }

    if (fl & F_CASTLE) {
      const rf = to > from ? from + 3 : from - 4;
      const rt = to > from ? from + 1 : from - 1;
      const rook = this.board[rf];
      lo ^= Z_PIECE_LO[rook * 128 + rf] ^ Z_PIECE_LO[rook * 128 + rt];
      hi ^= Z_PIECE_HI[rook * 128 + rf] ^ Z_PIECE_HI[rook * 128 + rt];
      this.movePiece(rf, rt);
    }

    const oldC = this.castling;
    const newC = oldC & CASTLE_MASK[from] & CASTLE_MASK[to];
    if (newC !== oldC) {
      lo ^= Z_CASTLE_LO[oldC] ^ Z_CASTLE_LO[newC];
      hi ^= Z_CASTLE_HI[oldC] ^ Z_CASTLE_HI[newC];
      this.castling = newC;
    }

    this.ep = (fl & F_DOUBLE) ? (from + to) >> 1 : -1;
    this.halfmove = ((piece & 7) === PAWN || fl & F_CAPTURE) ? 0 : this.halfmove + 1;
    if (us === 1) this.fullmove++;
    this.side = us ^ 1;
    lo ^= Z_SIDE_LO; hi ^= Z_SIDE_HI;

    // The ep square only enters the hash if the side to move can legally capture there.
    this.epHashed = false;
    if (this.ep >= 0 && this.epCapturePossible()) {
      this.epHashed = true;
      lo ^= Z_EP_LO[this.ep & 7]; hi ^= Z_EP_HI[this.ep & 7];
    }
    this.hashLo = lo;
    this.hashHi = hi;
  }

  unmakeMove(): void {
    const n = --this.ply;
    const m = this.undoMove[n];
    const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, fl = m >> 17;
    this.side ^= 1;
    const us = this.side;
    if (us === 1) this.fullmove--;

    if (promo) {
      this.removePiece(to);
      this.addPiece((us << 3) | PAWN, from);
    } else {
      this.movePiece(to, from);
    }
    const captured = this.undoCaptured[n];
    if (fl & F_EP) this.addPiece(captured, to + (us === WHITE ? -16 : 16));
    else if (fl & F_CAPTURE) this.addPiece(captured, to);

    if (fl & F_CASTLE) {
      const rf = to > from ? from + 3 : from - 4;
      const rt = to > from ? from + 1 : from - 1;
      this.movePiece(rt, rf);
    }
    this.castling = this.undoCastling[n];
    this.ep = this.undoEp[n];
    this.epHashed = this.undoEpHashed[n] !== 0;
    this.halfmove = this.undoHalf[n];
    this.hashLo = this.undoHashLo[n];
    this.hashHi = this.undoHashHi[n];
  }

  makeNull(): void {
    this.ensureStack();
    const n = this.ply++;
    this.undoMove[n] = NO_MOVE;
    this.undoCaptured[n] = 0;
    this.undoCastling[n] = this.castling;
    this.undoEp[n] = this.ep;
    this.undoEpHashed[n] = this.epHashed ? 1 : 0;
    this.undoHalf[n] = this.halfmove;
    this.undoHashLo[n] = this.hashLo;
    this.undoHashHi[n] = this.hashHi;
    if (this.epHashed) { this.hashLo ^= Z_EP_LO[this.ep & 7]; this.hashHi ^= Z_EP_HI[this.ep & 7]; }
    this.ep = -1;
    this.epHashed = false;
    this.halfmove++;
    this.side ^= 1;
    this.hashLo ^= Z_SIDE_LO;
    this.hashHi ^= Z_SIDE_HI;
  }

  unmakeNull(): void {
    const n = --this.ply;
    this.side ^= 1;
    this.castling = this.undoCastling[n];
    this.ep = this.undoEp[n];
    this.epHashed = this.undoEpHashed[n] !== 0;
    this.halfmove = this.undoHalf[n];
    this.hashLo = this.undoHashLo[n];
    this.hashHi = this.undoHashHi[n];
  }

  // ---------------------------------------------------------------------------------------------------------
  // Draw rules
  // ---------------------------------------------------------------------------------------------------------

  /**
   * Number of EARLIER occurrences of the current position (same side to move, castling rights and — when a
   * legal capture exists — en passant file). 1 means "the second occurrence", 2 means threefold, 4 fivefold.
   */
  repetitionCount(): number {
    const n = this.ply;
    const lim = Math.min(this.halfmove, n);
    let cnt = 0;
    for (let i = 2; i <= lim; i += 2) {
      if (this.undoHashLo[n - i] === this.hashLo && this.undoHashHi[n - i] === this.hashHi) cnt++;
    }
    return cnt;
  }

  /** Dead position by material: K v K, K+minor v K, or only same-coloured bishops. */
  insufficientMaterial(): boolean {
    const pc = this.pieceCount;
    if (pc[WP] | pc[BP] | pc[WR] | pc[BR] | pc[WQ] | pc[BQ]) return false;
    const knights = pc[WN] + pc[BN];
    const bishops = pc[WB] + pc[BB];
    if (knights + bishops <= 1) return true;
    if (knights > 0) return false;
    // Only bishops: dead if all of them stand on squares of one colour.
    let colours = 0;
    for (let c = 0; c < 2; c++) {
      for (let i = 0; i < this.plCnt[c]; i++) {
        const s = this.plSq[c * 16 + i];
        if ((this.board[s] & 7) === BISHOP) colours |= 1 << (((s >> 4) + (s & 7)) & 1);
      }
    }
    return colours !== 3;
  }

  /** Search-level draw test: 50-move, insufficient material, or the position has already occurred once. */
  isDraw(): boolean {
    return this.halfmove >= 100 || this.insufficientMaterial() || this.repetitionCount() >= 1;
  }

  /** Full-rules status. Mate takes precedence over every draw rule; legality comes from the movegen module. */
  status(hasLegalMove: boolean): GameStatus {
    if (!hasLegalMove) return this.inCheck() ? 'checkmate' : 'stalemate';
    if (this.insufficientMaterial()) return 'draw-insufficient-material';
    const reps = this.repetitionCount();
    if (reps >= 4) return 'draw-fivefold';
    if (this.halfmove >= 150) return 'draw-75-move';
    if (reps >= 2) return 'draw-threefold';
    if (this.halfmove >= 100) return 'draw-50-move';
    return 'ongoing';
  }

  // ---------------------------------------------------------------------------------------------------------
  // Static exchange evaluation
  // ---------------------------------------------------------------------------------------------------------

  /** Least valuable attacker of `to` for `stm`; returns its square (or -1) and sets this.lvaType. */
  private leastAttacker(to: number, stm: number): number {
    const b = this.board;
    let s: number;
    const pawn = (stm << 3) | PAWN;
    const d = stm === WHITE ? -15 : 15;
    s = to + d;
    if (!(s & 0x88) && b[s] === pawn) { this.lvaType = PAWN; return s; }
    s = to + d - (stm === WHITE ? 2 : -2);
    if (!(s & 0x88) && b[s] === pawn) { this.lvaType = PAWN; return s; }
    const knight = (stm << 3) | KNIGHT;
    for (let i = 0; i < 8; i++) {
      s = to + KNIGHT_OFF[i];
      if (!(s & 0x88) && b[s] === knight) { this.lvaType = KNIGHT; return s; }
    }
    const bishop = (stm << 3) | BISHOP, rook = (stm << 3) | ROOK, queen = (stm << 3) | QUEEN;
    let sb = -1, sr = -1, sqn = -1;
    for (let i = 0; i < 4; i++) {
      const dd = DIAG_DIRS[i];
      s = to + dd;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) {
          if (p === bishop) { if (sb < 0) sb = s; } else if (p === queen) { if (sqn < 0) sqn = s; }
          break;
        }
        s += dd;
      }
    }
    if (sb >= 0) { this.lvaType = BISHOP; return sb; }
    for (let i = 0; i < 4; i++) {
      const dd = ORTH_DIRS[i];
      s = to + dd;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) {
          if (p === rook) { if (sr < 0) sr = s; } else if (p === queen) { if (sqn < 0) sqn = s; }
          break;
        }
        s += dd;
      }
    }
    if (sr >= 0) { this.lvaType = ROOK; return sr; }
    if (sqn >= 0) { this.lvaType = QUEEN; return sqn; }
    const king = (stm << 3) | KING;
    for (let i = 0; i < 8; i++) {
      s = to + KING_OFF[i];
      if (!(s & 0x88) && b[s] === king) { this.lvaType = KING; return s; }
    }
    return -1;
  }

  /** Static exchange evaluation of a move in centipawns from the mover's point of view. */
  see(m: number): number {
    const from = m & 127, to = (m >> 7) & 127, fl = m >> 17, promo = (m >> 14) & 7;
    const b = this.board;
    const us = b[from] >> 3;
    const gain = this.seeGain;
    let d = 0;
    gain[0] = (fl & F_EP) ? SEE_VAL[PAWN] : b[to] === 0 ? 0 : SEE_VAL[b[to] & 7];
    let pt = b[from] & 7;
    if (promo) { gain[0] += SEE_VAL[promo] - SEE_VAL[PAWN]; pt = promo; }

    let nSaved = 0;
    this.seeSq[nSaved] = from; this.seePc[nSaved++] = b[from]; b[from] = 0;
    if (fl & F_EP) {
      const capSq = to + (us === WHITE ? -16 : 16);
      this.seeSq[nSaved] = capSq; this.seePc[nSaved++] = b[capSq]; b[capSq] = 0;
    }
    let stm = us ^ 1;
    while (d < 30) {
      const lsq = this.leastAttacker(to, stm);
      if (lsq < 0) break;
      const lt = this.lvaType;
      if (lt === KING && squareAttacked(b, to, stm ^ 1)) break;
      d++;
      gain[d] = SEE_VAL[pt] - gain[d - 1];
      pt = lt;
      this.seeSq[nSaved] = lsq; this.seePc[nSaved++] = b[lsq]; b[lsq] = 0;
      stm ^= 1;
    }
    for (let i = nSaved - 1; i >= 0; i--) b[this.seeSq[i]] = this.seePc[i];
    for (let i = d; i > 0; i--) gain[i - 1] = -Math.max(-gain[i - 1], gain[i]);
    return gain[0];
  }

  /** Squares of side `c`'s pieces, for iteration by other modules. */
  pieceSquares(c: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.plCnt[c]; i++) out.push(this.plSq[c * 16 + i]);
    return out;
  }

  /** Pinned-piece scan used by the legal move generator. Returns the number of pins written to `pinAbs`. */
  computePins(us: number, pinAbs: Uint8Array): number {
    const b = this.board;
    const ksq = this.kingSq[us];
    let n = 0;
    for (let i = 0; i < 8; i++) {
      const d = ALL_DIRS[i];
      const orth = d === -16 || d === 16 || d === -1 || d === 1;
      let s = ksq + d;
      let cand = -1;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) {
          if (p >> 3 === us) {
            if (cand >= 0) break;
            cand = s;
          } else {
            if (cand >= 0) {
              const t = p & 7;
              if (t === QUEEN || t === (orth ? ROOK : BISHOP)) { pinAbs[cand] = d < 0 ? -d : d; this.pinScratch[n++] = cand; }
            }
            break;
          }
        }
        s += d;
      }
    }
    return n;
  }
  clearPins(pinAbs: Uint8Array, n: number): void {
    for (let i = 0; i < n; i++) pinAbs[this.pinScratch[i]] = 0;
  }
}
