// Handcrafted tapered evaluation. Structure and starting weights follow the C++ reference; the implementation is
// a fresh one on the 0x88 board (per-file pawn tables, attack flags per square). All weights are hand-chosen and
// NOT tuned by matches.
import { Board } from './board';
import { BISHOP, BLACK, KING, KNIGHT, PAWN, QUEEN, ROOK, WHITE } from './types';
import { DIAG_DIRS, KING_OFF, KNIGHT_OFF, ORTH_DIRS } from './attacks';

// ---- material (indexed by piece type 1..6) ----
const MAT_MG = [0, 100, 320, 335, 500, 950, 0];
const MAT_EG = [0, 120, 310, 335, 540, 1000, 0];
const PIECE_VALUE = [0, 100, 320, 330, 500, 900, 0]; // used by the "hanging piece" term
const PHASE_W = [0, 0, 1, 1, 2, 4, 0];
const ATTACK_W = [0, 0, 2, 2, 3, 5, 0];
const MOB_BASE = [0, 0, 4, 6, 6, 12, 0];
const MOB_MG = [0, 0, 4, 4, 2, 1, 0];
const MOB_EG = [0, 0, 4, 5, 4, 2, 0];
const PASSED_MG = [0, 4, 8, 16, 32, 60, 100, 0];
const PASSED_EG = [0, 8, 16, 34, 66, 115, 180, 0];

// ---- piece-square tables, white point of view, indexed by type * 128 + 0x88 square ----
const PST_MG = new Int32Array(7 * 128);
const PST_EG = new Int32Array(7 * 128);
for (let r = 0; r < 8; r++) {
  for (let f = 0; f < 8; f++) {
    const sq = r * 16 + f;
    const dx = Math.abs(2 * f - 7), dy = Math.abs(2 * r - 7);
    const cen = (14 - dx - dy) / 2; // 0 (corner) .. 6 (centre)
    const fileDist = Math.min(Math.abs(f - 3), Math.abs(f - 4));
    const set = (t: number, mg: number, eg: number) => { PST_MG[t * 128 + sq] = mg; PST_EG[t * 128 + sq] = eg; };
    if (r === 0 || r === 7) set(PAWN, 0, 0);
    else set(PAWN, (3 - fileDist) * 3 + (r - 1) * 2 - (r === 1 && (f === 3 || f === 4) ? 8 : 0), (r - 1) * 3);
    set(KNIGHT, cen * 8 - 24, cen * 6 - 18);
    set(BISHOP, cen * 3 - 6 + (r === 0 ? -6 : 0), cen * 3 - 6);
    set(ROOK, (fileDist === 0 ? 6 : 0) + (r === 6 ? 8 : 0), 0);
    set(QUEEN, cen * 2 - 6, cen * 3 - 9);
    const castleSide = f <= 2 || f >= 6 ? 1 : 0;
    set(KING, -r * 20 - cen * 4 + (r === 0 ? (castleSide ? 18 : 0) : 0), cen * 12 - 30);
  }
}

// ---- scratch state (module-level typed arrays: no allocation during evaluation) ----
const attackAll = [new Uint8Array(128), new Uint8Array(128)]; // squares attacked by color c (any piece)
const pawnAtt = [new Uint8Array(128), new Uint8Array(128)]; // squares attacked by color c's pawns
const pawnCnt = [new Int32Array(8), new Int32Array(8)];
const minRel = [new Int32Array(8), new Int32Array(8)]; // lowest relative rank of c's pawns per file (8 = none)

// NEAR[d + 128] = 1 if a square at 0x88 offset d from a king is in that king's zone (the king's square or adjacent)
const NEAR = new Uint8Array(256);
NEAR[128] = 1;
for (const d of KING_OFF) NEAR[d + 128] = 1;
const sideMg = new Int32Array(2), sideEg = new Int32Array(2), matEg = new Int32Array(2);
const attackerWeight = new Int32Array(2);
const attackerCount = new Int32Array(2);
const phaseOf = new Int32Array(2);

function evalSide(bd: Board, c: number): void {
  const b = bd.board;
  const them = c ^ 1;
  const own8 = c << 3;
  const ownPawn = own8 | PAWN, theirPawn = (them << 3) | PAWN;
  const up = c === WHITE ? 16 : -16;
  const pstFlip = c === WHITE ? 0 : 0x70;
  const myAtt = attackAll[c];
  const theirKing = bd.kingSq[them];
  const theirPawnAtt = pawnAtt[them];
  const myMinRel = minRel[c], theirMinRel = minRel[them];
  const myCnt = pawnCnt[c], theirCnt = pawnCnt[them];
  const cnt = bd.plCnt[c];
  let aw = 0, ac = 0, phase = 0, mg = 0, eg = 0, matE = 0;

  for (let i = 0; i < cnt; i++) {
    const s = bd.plSq[c * 16 + i];
    const p = b[s];
    const t = p & 7;
    const f = s & 7;
    const r = s >> 4;
    const rr = c === WHITE ? r : 7 - r;
    if (t === PAWN) {
      { mg += MAT_MG[PAWN]; eg += MAT_EG[PAWN]; matE += MAT_EG[PAWN]; }
      { mg += PST_MG[PAWN * 128 + (s ^ pstFlip)]; eg += PST_EG[PAWN * 128 + (s ^ pstFlip)]; }
      // passed: no enemy pawn on this or an adjacent file strictly ahead of us
      const lim = 7 - rr;
      let passed = theirMinRel[f] >= lim;
      if (passed && f > 0 && theirMinRel[f - 1] < lim) passed = false;
      if (passed && f < 7 && theirMinRel[f + 1] < lim) passed = false;
      const s1 = s - up - 1, s2 = s - up + 1;
      const supported = (!(s1 & 0x88) && b[s1] === ownPawn) || (!(s2 & 0x88) && b[s2] === ownPawn);
      const phalanx = (!((s - 1) & 0x88) && b[s - 1] === ownPawn) || (!((s + 1) & 0x88) && b[s + 1] === ownPawn);
      const adjCnt = (f > 0 ? myCnt[f - 1] : 0) + (f < 7 ? myCnt[f + 1] : 0);
      if (adjCnt === 0) { mg += -12; eg += -16; } // isolated
      else {
        const behindOk = (f === 0 || myMinRel[f - 1] > rr) && (f === 7 || myMinRel[f + 1] > rr);
        if (behindOk) {
          const stop = s + up;
          if (!(stop & 0x88)) {
            const a1 = stop + up - 1, a2 = stop + up + 1;
            if ((!(a1 & 0x88) && b[a1] === theirPawn) || (!(a2 & 0x88) && b[a2] === theirPawn)) { mg += -9; eg += -12; } // backward
          }
        }
      }
      if (supported) { mg += 6 + rr; eg += 4 + rr; }
      else if (phalanx) { mg += 4; eg += 4; }
      if (passed) {
        let pmg = PASSED_MG[rr], peg = PASSED_EG[rr];
        if (supported || phalanx) { pmg += (pmg / 4) | 0; peg += (peg / 4) | 0; }
        const ahead = b[s + up];
        if (ahead !== 0 && ahead >> 3 === them) { pmg = (pmg / 2) | 0; peg = (peg / 2) | 0; }
        { mg += pmg; eg += peg; }
      }
    } else if (t !== KING) {
      { mg += MAT_MG[t]; eg += MAT_EG[t]; matE += MAT_EG[t]; }
      { mg += PST_MG[t * 128 + (s ^ pstFlip)]; eg += PST_EG[t * 128 + (s ^ pstFlip)]; }
      phase += PHASE_W[t];
      let mob = 0;
      let hit = false;
      if (t === KNIGHT) {
        for (let k = 0; k < 8; k++) {
          const to = s + KNIGHT_OFF[k];
          if (to & 0x88) continue;
          myAtt[to] = 1;
          if (NEAR[to - theirKing + 128]) hit = true;
          const tp = b[to];
          if ((tp === 0 || tp >> 3 !== c) && !theirPawnAtt[to]) mob++;
        }
      } else {
        const dirs = t === BISHOP ? DIAG_DIRS : t === ROOK ? ORTH_DIRS : null;
        for (let pass = 0; pass < (dirs ? 1 : 2); pass++) {
          const ds = dirs ? dirs : pass === 0 ? DIAG_DIRS : ORTH_DIRS;
          for (let k = 0; k < 4; k++) {
            const d = ds[k];
            let to = s + d;
            while (!(to & 0x88)) {
              myAtt[to] = 1;
              if (NEAR[to - theirKing + 128]) hit = true;
              const tp = b[to];
              if (tp === 0) { if (!theirPawnAtt[to]) mob++; }
              else {
                if (tp >> 3 !== c && !theirPawnAtt[to]) mob++;
                break;
              }
              to += d;
            }
          }
        }
      }
      { mg += MOB_MG[t] * (mob - MOB_BASE[t]); eg += MOB_EG[t] * (mob - MOB_BASE[t]); }
      if (hit) { aw += ATTACK_W[t]; ac++; }

      if (t === KNIGHT) {
        // outpost: relative rank 4-6, pawn-supported, no enemy pawn able to chase it away
        if (rr >= 3 && rr <= 5) {
          const s1 = s - up - 1, s2 = s - up + 1;
          if ((!(s1 & 0x88) && b[s1] === ownPawn) || (!(s2 & 0x88) && b[s2] === ownPawn)) {
            const lim = 7 - rr;
            const chased = (f > 0 && theirMinRel[f - 1] < lim) || (f < 7 && theirMinRel[f + 1] < lim);
            if (!chased) { mg += 22; eg += 12; }
          }
        }
      } else if (t === ROOK) {
        const ownOnFile = myCnt[f] > 0, theirOnFile = theirCnt[f] > 0;
        if (!ownOnFile && !theirOnFile) { mg += 24; eg += 12; }
        else if (!ownOnFile) { mg += 12; eg += 8; }
        if (rr === 6) {
          // enemy pawns still on their second rank, or enemy king on the back rank
          let pawnsOn7 = false;
          const rank7 = (c === WHITE ? 6 : 1) * 16;
          for (let ff = 0; ff < 8; ff++) if (b[rank7 + ff] === theirPawn) { pawnsOn7 = true; break; }
          const ek = bd.kingSq[them];
          const kingOn8 = (ek >> 4) === (c === WHITE ? 7 : 0);
          if (pawnsOn7 || kingOn8) { mg += 18; eg += 28; }
        }
      }
    }
  }
  if (bd.pieceCount[own8 | BISHOP] >= 2) { mg += 28; eg += 48; }

  // doubled pawns
  for (let f = 0; f < 8; f++) {
    const n = myCnt[f];
    if (n > 1) { mg += -10 * (n - 1); eg += -18 * (n - 1); }
  }

  // king: PST and attacked squares
  const ks = bd.kingSq[c];
  { mg += PST_MG[KING * 128 + (ks ^ pstFlip)]; eg += PST_EG[KING * 128 + (ks ^ pstFlip)]; }
  for (let k = 0; k < 8; k++) {
    const to = ks + KING_OFF[k];
    if (!(to & 0x88)) myAtt[to] = 1;
  }
  sideMg[c] = mg; sideEg[c] = eg; matEg[c] = matE;
  attackerWeight[c] = aw;
  attackerCount[c] = ac;
  phaseOf[c] = phase;
}

function setup(bd: Board): void {
  const b = bd.board;
  for (let c = 0; c < 2; c++) {
    attackAll[c].fill(0);
    pawnAtt[c].fill(0);
    pawnCnt[c].fill(0);
    minRel[c].fill(8);
  }
  for (let c = 0; c < 2; c++) {
    const cnt = bd.plCnt[c];
    const pawn = (c << 3) | PAWN;
    for (let i = 0; i < cnt; i++) {
      const s = bd.plSq[c * 16 + i];
      if (b[s] !== pawn) continue;
      const f = s & 7;
      const rr = c === WHITE ? s >> 4 : 7 - (s >> 4);
      pawnCnt[c][f]++;
      if (rr < minRel[c][f]) minRel[c][f] = rr;
      const a1 = s + (c === WHITE ? 15 : -17), a2 = s + (c === WHITE ? 17 : -15);
      if (!(a1 & 0x88)) { pawnAtt[c][a1] = 1; attackAll[c][a1] = 1; }
      if (!(a2 & 0x88)) { pawnAtt[c][a2] = 1; attackAll[c][a2] = 1; }
    }
  }
}

/** Static evaluation in centipawns from the side to move's point of view. */
export function evaluate(bd: Board): number {
  setup(bd);
  evalSide(bd, WHITE);
  evalSide(bd, BLACK);
  const b = bd.board;

  // king safety and threats (each side evaluated using the opponent's attackers)
  for (let c = 0; c < 2; c++) {
    const them = c ^ 1;
    const ks = bd.kingSq[c];
    const kf = ks & 7, kr = ks >> 4;
    const ownPawn = (c << 3) | PAWN;
    let shield = 0, openFiles = 0;
    for (let f = Math.max(0, kf - 1); f <= Math.min(7, kf + 1); f++) {
      for (let d = 1; d <= 2; d++) {
        const rr = c === WHITE ? kr + d : kr - d;
        if (rr >= 0 && rr < 8 && b[rr * 16 + f] === ownPawn) { shield++; break; }
      }
      if (pawnCnt[c][f] === 0) openFiles += pawnCnt[them][f] > 0 ? 1 : 2;
    }
    let kmg = shield * 10 - 30;
    kmg -= openFiles * 12;
    if (attackerCount[them] >= 2) {
      const w = Math.min(attackerWeight[them], 20);
      kmg -= ((w * w) / 2) | 0;
    }
    if (bd.pieceCount[(them << 3) | QUEEN] === 0) kmg = (kmg / 2) | 0;
    sideMg[c] += kmg;

    // hanging pieces (attacked by the enemy and not defended) and pieces attacked by enemy pawns
    const cnt = bd.plCnt[c];
    for (let i = 0; i < cnt; i++) {
      const s = bd.plSq[c * 16 + i];
      const t = b[s] & 7;
      if (t < KNIGHT || t > QUEEN) continue;
      if (attackAll[them][s] && !attackAll[c][s]) {
        const v = (PIECE_VALUE[t] / 12) | 0;
        sideMg[c] -= v; sideEg[c] -= v;
      }
      if (pawnAtt[them][s]) { sideMg[c] -= 8; sideEg[c] -= 6; }
    }
  }

  const mg = sideMg[0] - sideMg[1];
  let eg = sideEg[0] - sideEg[1];
  const phase = Math.min(24, phaseOf[0] + phaseOf[1]);

  // Mop-up: with a decisive material edge and no enemy pawns, drive the lone king to the edge and close in.
  let mop = 0;
  {
    const matW = matEg[0], matB = matEg[1];
    const win = matW > matB ? WHITE : BLACK;
    const lose = win ^ 1;
    if (Math.abs(matW - matB) >= 400 && bd.pieceCount[(lose << 3) | PAWN] === 0) {
      const lk = bd.kingSq[lose], wk = bd.kingSq[win];
      const lcen = (14 - Math.abs(2 * (lk & 7) - 7) - Math.abs(2 * (lk >> 4) - 7)) / 2;
      const dist = Math.abs((lk & 7) - (wk & 7)) + Math.abs((lk >> 4) - (wk >> 4));
      mop = (win === WHITE ? 1 : -1) * ((6 - lcen) * 10 + (14 - dist) * 4);
    }
  }
  eg += mop;
  let score = ((mg * phase + eg * (24 - phase)) / 24) | 0;
  score += bd.side === WHITE ? 10 : -10; // tempo
  return bd.side === WHITE ? score : -score;
}
