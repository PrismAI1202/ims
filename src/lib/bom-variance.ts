// BOM followed versus what was used, for one part over some dates. Pure: the loader is services/bom-variance.ts.
// Ideal = what the BOM says the good and rejected parts booked should have taken. Used = what the stores issued on MR slips for this part's
// jobs, less what came back from the machine. Regrind is counted by the lot that went out, so regrind given on a resin line shows as regrind.
// Regrind is an alternate: what of it went in stands in for its resin, so the resin is compared with resin + regrind, and regrind itself
// is only flagged when it is more than the share the BOM allows.

export type BomKind = "RESIN" | "REGRIND" | "MASTERBATCH" | "BOP" | "PACKAGING" | "OFF_BOM";
export interface VarItem { itemId: string; code: string; name: string; uom: string }
/** A default line of the BOM, or (kind REGRIND) regrind it allows in place of `forItemId`, up to `pct` of the shot weight. */
export interface VarBomLine extends VarItem { kind: Exclude<BomKind, "OFF_BOM">; pct: number | null; qtyPerPart: number | null; forItemId?: string }
export interface VarRow extends VarItem {
  kind: BomKind; bom: string; // "20%" or "2 Nos / part"; "Up to 15% for RM-1" for regrind; "Not in BOM" for other material issued for this part
  ideal: number; used: number; diff: number; diffPct: number | null;
  /** Regrind that went in place of this resin, already counted in `diff`. */
  inPlace: number;
  /** Issued for no job in these dates (old or machine-only requests): it may be for this part, so it is shown beside, not counted. */
  unlinked: number;
  /** Issued for this part's jobs that have no run booked in these dates yet: still at the machine, so shown beside, not counted. */
  waiting: number;
  flag: "over" | "under" | "regrind-over" | "off-bom" | null;
}
export interface RegrindShare { allowedPct: number; usedPct: number | null; over: boolean }

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** Within this much of the ideal is on the BOM: weighing and whole sacks make small differences. */
export const TOLERANCE_PCT = 2;

export function varianceRows(lines: VarBomLine[], ideal: Map<string, number>, used: Map<string, number>, unlinked: Map<string, number>, items: Map<string, VarItem>, waiting: Map<string, number> = new Map()): { rows: VarRow[]; regrind: RegrindShare | null } {
  const get = (m: Map<string, number>, id: string) => m.get(id) ?? 0;
  const regrindLines = lines.filter((l) => l.kind === "REGRIND");
  const resinLines = lines.filter((l) => l.kind === "RESIN");
  // Regrind of a resin: the alternates naming it (an old BOM row without `forItemId` counts for every resin).
  const regrindOf = (resinId: string) => regrindLines.filter((r) => !r.forItemId || r.forItemId === resinId);

  let regrind: RegrindShare | null = null;
  const regUsed = regrindLines.reduce((a, l) => a + get(used, l.itemId), 0);
  const regAllowed = regrindLines.reduce((a, l) => a + (l.pct ?? 0), 0);
  if (regAllowed > 0 || regUsed > 0) {
    const resinPct = resinLines.filter((l) => regrindOf(l.itemId).length > 0).reduce((a, l) => a + (l.pct ?? 0), 0);
    const allowedPct = resinPct > 0 ? Math.min((regAllowed / resinPct) * 100, 100) : 0;
    const blend = regUsed + resinLines.reduce((a, l) => a + get(used, l.itemId), 0);
    const usedPct = blend > 0 ? (regUsed / blend) * 100 : null;
    regrind = { allowedPct: Math.round(allowedPct * 10) / 10, usedPct: usedPct === null ? null : Math.round(usedPct * 10) / 10, over: usedPct !== null && usedPct > allowedPct + 0.05 };
  }

  const row = (it: VarItem, kind: BomKind, bom: string, inPlace = 0, idealPlus = 0): VarRow => {
    const i = r3(get(ideal, it.itemId) + idealPlus), u = r3(get(used, it.itemId)), diff = r3(u + inPlace - i);
    const diffPct = i > 0 ? Math.round((diff / i) * 1000) / 10 : null;
    // Pieces go out whole: 16.2 boxes is 17, so less than one piece off is on the BOM.
    const off = (diffPct === null ? u > 0 : Math.abs(diffPct) > TOLERANCE_PCT) && !(/^(NOS|PCS|EA)$/i.test(it.uom) && Math.abs(diff) < 1);
    const flag = kind === "OFF_BOM" ? (u > 0 ? "off-bom" : null)
      : kind === "REGRIND" ? (regrind?.over && u > 0 ? "regrind-over" : null)
      : off && u + inPlace > 0 ? (diff > 0 ? "over" : "under") : null;
    return { ...it, kind, bom, ideal: i, used: u, diff, diffPct, inPlace: r3(inPlace), unlinked: r3(get(unlinked, it.itemId)), waiting: r3(get(waiting, it.itemId)), flag };
  };
  const code = new Map(lines.map((l) => [l.itemId, l.code]));
  const rows = lines.map((l) => {
    if (l.kind === "REGRIND") return { ...row(l, "REGRIND", `Up to ${l.pct ?? 0}%${l.forItemId ? ` for ${code.get(l.forItemId) ?? "the resin"}` : ""}`), diff: 0, diffPct: null };
    if (l.kind !== "RESIN") return row(l, l.kind, l.pct !== null ? `${l.pct}%` : `${l.qtyPerPart ?? 0} ${l.uom} / part`);
    // Regrind shared by several resins is put on them in proportion to their %.
    const mine = regrindOf(l.itemId).reduce((a, r) => {
      const sharers = resinLines.filter((x) => !r.forItemId || r.forItemId === x.itemId), total = sharers.reduce((s, x) => s + (x.pct ?? 0), 0) || 1;
      const part = (l.pct ?? 0) / total;
      return { used: a.used + get(used, r.itemId) * part, ideal: a.ideal + get(ideal, r.itemId) * part };
    }, { used: 0, ideal: 0 });
    return row(l, "RESIN", `${l.pct ?? 0}%`, mine.used, mine.ideal);
  });
  const inBom = new Set(lines.map((l) => l.itemId));
  for (const [itemId, qty] of used) {
    const it = items.get(itemId);
    if (!inBom.has(itemId) && it && Math.abs(qty) > 1e-9) rows.push(row(it, "OFF_BOM", "Not in BOM"));
  }
  return { rows, regrind };
}
