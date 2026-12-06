// Zobrist keys as pairs of 32-bit ints (no BigInt). Deterministic seed => reproducible hashes.

function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    // xorshift32 followed by a multiply-mix for better avalanche
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    let z = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d);
    z = Math.imul(z ^ (z >>> 12), 0x297a2d39);
    return (z ^ (z >>> 15)) | 0;
  };
}
const rng = makeRng(0x9e3779b9);

export const Z_PIECE_LO = new Int32Array(16 * 128);
export const Z_PIECE_HI = new Int32Array(16 * 128);
export const Z_CASTLE_LO = new Int32Array(16);
export const Z_CASTLE_HI = new Int32Array(16);
export const Z_EP_LO = new Int32Array(8);
export const Z_EP_HI = new Int32Array(8);

for (let p = 1; p < 16; p++) {
  if (p === 7 || p === 8) continue;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) continue;
    Z_PIECE_LO[p * 128 + sq] = rng();
    Z_PIECE_HI[p * 128 + sq] = rng();
  }
}
for (let i = 0; i < 16; i++) { Z_CASTLE_LO[i] = rng(); Z_CASTLE_HI[i] = rng(); }
// Castling key 0 (no rights) must contribute nothing so that the hash of "no rights" is a clean baseline.
Z_CASTLE_LO[0] = 0; Z_CASTLE_HI[0] = 0;
for (let i = 0; i < 8; i++) { Z_EP_LO[i] = rng(); Z_EP_HI[i] = rng(); }
export const Z_SIDE_LO = rng();
export const Z_SIDE_HI = rng();
