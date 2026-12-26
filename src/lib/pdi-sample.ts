// How many packed boxes QA opens at PDI, and which. The usual rule for packages is √N + 1 (never more than the lot has), taken spread
// through the lot (first, last and evenly between) so one end of the run doesn't stand in for all of it.

/** Boxes to open from a lot of `boxes`: √N + 1, rounded up, at most N. */
export function pdiSampleSize(boxes: number): number {
  if (!(boxes > 0)) return 0;
  return Math.min(boxes, Math.ceil(Math.sqrt(boxes)) + 1);
}

/** `size` of the codes, spread evenly from the first to the last, in their order. */
export function spreadSample<T>(codes: T[], size: number): T[] {
  const k = Math.min(Math.max(0, Math.floor(size)), codes.length);
  if (k === 0) return [];
  if (k === 1) return [codes[0]];
  const picked = new Set<number>();
  for (let i = 0; i < k; i++) picked.add(Math.round((i * (codes.length - 1)) / (k - 1)));
  return [...picked].sort((a, b) => a - b).map((i) => codes[i]);
}
