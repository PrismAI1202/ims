// How a PO looked after each amendment. Only what changed is stored (PoAmendment.changes, PoShortClose.lines), so the whole order is worked
// out backwards from its lines today. Pure.

/** Price is null where the reader may not see costs, and on a customer PO. */
export interface Snap { qty: number; price: number | null; date: string | null }
export interface RevisionLine { itemId: string; code: string; name: string; uom: string; before: Snap | null; after: Snap | null }
export interface LineChange { itemId: string; code: string; before: Snap | null; after: Snap | null }
type Named = { itemId: string; code: string; name: string; uom: string };

/**
 * `changes` are newest first; the answer is in the same order, each with every line of the order before and after it.
 * `cancelled`: the newest change called the whole order off. Its lines are kept on the PO, but nothing is ordered any more.
 */
export function revisions(now: (Named & Snap)[], changes: LineChange[][], names: Map<string, Omit<Named, "itemId">>, cancelled = false): RevisionLine[][] {
  const at = new Map<string, Snap>(cancelled ? [] : now.map((l) => [l.itemId, { qty: l.qty, price: l.price, date: l.date }]));
  const known = new Map([...names, ...now.map((l) => [l.itemId, { code: l.code, name: l.name, uom: l.uom }] as const)]);
  return changes.map((change) => {
    const changed = new Map(change.map((c) => [c.itemId, c]));
    const ids = [...new Set([...at.keys(), ...changed.keys()])];
    const lines = ids.map((itemId): RevisionLine => {
      const c = changed.get(itemId), same = at.get(itemId) ?? null;
      return { itemId, ...(known.get(itemId) ?? { code: c?.code ?? "?", name: "", uom: "" }), before: c ? c.before : same, after: c ? c.after : same };
    }).sort((a, b) => a.code.localeCompare(b.code));
    for (const c of change) if (c.before) at.set(c.itemId, c.before); else at.delete(c.itemId);
    return lines;
  });
}

export const lineChanged = (l: Pick<RevisionLine, "before" | "after">) =>
  !l.before || !l.after || l.before.qty !== l.after.qty || l.before.price !== l.after.price || l.before.date !== l.after.date;
/** Null when a price isn't known, so a part total is never shown as the whole. */
export const orderValue = (snaps: (Snap | null)[]): number | null =>
  snaps.some((s) => s && s.price === null) ? null : snaps.reduce((a, s) => a + (s ? s.qty * s.price! : 0), 0);
