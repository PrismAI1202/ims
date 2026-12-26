// Small helpers for the large sample-data generator: a seeded random generator (so every run gives the same plant) and number helpers.

export function makeRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** whole number from lo to hi, both included */
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    between: (lo: number, hi: number) => lo + next() * (hi - lo),
    chance: (p: number) => next() < p,
    pick: <T,>(a: readonly T[]): T => a[Math.floor(next() * a.length)],
    /** roughly bell-shaped, centred on 0 with spread about 1 */
    gauss: () => (next() + next() + next() + next() - 2) * 1.7,
  };
}
export type Rng = ReturnType<typeof makeRng>;

export const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const ceilTo = (n: number, step: number) => Math.ceil(n / step - 1e-9) * step;
export const pad = (n: number, w = 4) => String(n).padStart(w, "0");

/** Largest "nice" box size that is not above the target. */
export const NICE_BOX = [1, 2, 4, 5, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000, 2500, 3000, 5000];
export function niceBox(target: number) {
  let best = NICE_BOX[0];
  for (const n of NICE_BOX) if (n <= target) best = n;
  return best;
}
