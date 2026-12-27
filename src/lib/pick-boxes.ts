/**
 * Which boxes make up exactly `want` parts, given oldest first. A load has to match its pick list, so when the oldest boxes don't add up,
 * another set of boxes that does is chosen. When no set does, as many of the oldest as fit; `left` is what they leave uncovered.
 */
export function pickBoxes<B extends { qty: number }>(boxes: B[], want: number): { picks: B[]; left: number } {
  const picks: B[] = [];
  let left = want;
  for (const b of boxes) if (b.qty <= left) { picks.push(b); left -= b.qty; }
  if (left <= 0 || boxes.length * want > 5_000_000) return { picks, left: Math.max(0, left) };
  // The box that first reached each total, going through them oldest first; walking back from `want` gives the set.
  const by = new Int32Array(want + 1).fill(-1);
  for (let i = 0; i < boxes.length && by[want] < 0; i++) {
    const q = boxes[i].qty;
    if (q <= 0) continue;
    for (let s = want; s >= q; s--) if (by[s] < 0 && (s === q || by[s - q] >= 0) && by[s - q] !== i) by[s] = i;
  }
  if (by[want] < 0) return { picks, left };
  const exact: B[] = [];
  for (let s = want; s > 0; s -= boxes[by[s]].qty) exact.unshift(boxes[by[s]]);
  return { picks: exact, left: 0 };
}

/** Box numbers to read at a glance: runs of three or more as "BX-261226-0050 to 0129", the rest one by one. */
export function boxRanges(codes: string[]): string[] {
  const split = (c: string) => { const m = /^(.*?)(\d+)$/.exec(c); return m ? { head: m[1], no: Number(m[2]), tail: m[2] } : { head: c, no: NaN, tail: "" }; };
  const out: string[] = [], sorted = [...codes].sort();
  for (let i = 0; i < sorted.length;) {
    const a = split(sorted[i]);
    let j = i;
    while (j + 1 < sorted.length) { const b = split(sorted[j + 1]); if (b.head !== a.head || b.no !== a.no + (j + 1 - i)) break; j++; }
    if (j - i >= 2) out.push(`${sorted[i]} to ${split(sorted[j]).tail}`); else out.push(...sorted.slice(i, j + 1));
    i = j + 1;
  }
  return out;
}
