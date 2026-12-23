// BOM followed versus what was used, for one part over some dates. Pure: the loader is services/bom-variance.ts.
// Ideal = what the BOM says the good and rejected parts booked should have taken. Used = what the stores issued on MR slips for this part's
// jobs, less what came back from the machine. Regrind is counted by the lot that went out, so regrind given on a resin line shows as regrind.

export type BomKind = "RESIN" | "REGRIND" | "MASTERBATCH" | "BOP" | "PACKAGING" | "OFF_BOM";
export interface VarItem { itemId: string; code: string; name: string; uom: string }
export interface VarBomLine extends VarItem { kind: Exclude<BomKind, "OFF_BOM">; pct: number | null; qtyPerPart: number | null }
export interface VarRow extends VarItem {
  kind: BomKind; bom: string; // "20%" or "2 Nos / part"; "Not in BOM" for an alternate or other material issued for this part
  ideal: number; used: number; diff: number; diffPct: number | null;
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
  const sum = (kind: string, m: Map<string, number>) => lines.filter((l) => l.kind === kind).reduce((a, l) => a + (m.get(l.itemId) ?? 0), 0);
  const regPct = lines.filter((l) => l.kind === "REGRIND").reduce((a, l) => a + (l.pct ?? 0), 0);
  const resinPct = lines.filter((l) => l.kind === "RESIN").reduce((a, l) => a + (l.pct ?? 0), 0);
  let regrind: RegrindShare | null = null;
  if (regPct > 0 || sum("REGRIND", used) > 0) {
    const allowedPct = resinPct + regPct > 0 ? (regPct / (resinPct + regPct)) * 100 : 0;
    const reg = sum("REGRIND", used), blend = reg + sum("RESIN", used);
    const usedPct = blend > 0 ? (reg / blend) * 100 : null;
    regrind = { allowedPct: Math.round(allowedPct * 10) / 10, usedPct: usedPct === null ? null : Math.round(usedPct * 10) / 10, over: usedPct !== null && usedPct > allowedPct + 0.05 };
  }

  const row = (it: VarItem, kind: BomKind, bom: string): VarRow => {
    const i = r3(ideal.get(it.itemId) ?? 0), u = r3(used.get(it.itemId) ?? 0), diff = r3(u - i);
    const diffPct = i > 0 ? Math.round((diff / i) * 1000) / 10 : null;
    // Pieces go out whole: 16.2 boxes is 17, so less than one piece off is on the BOM.
    const off = (diffPct === null ? u > 0 : Math.abs(diffPct) > TOLERANCE_PCT) && !(/^(NOS|PCS|EA)$/i.test(it.uom) && Math.abs(diff) < 1);
    const flag = kind === "OFF_BOM" ? (u > 0 ? "off-bom" : null)
      : kind === "REGRIND" && regrind?.over && diff > 0 ? "regrind-over"
      : off && u > 0 ? (diff > 0 ? "over" : "under") : null;
    return { ...it, kind, bom, ideal: i, used: u, diff, diffPct, unlinked: r3(unlinked.get(it.itemId) ?? 0), waiting: r3(waiting.get(it.itemId) ?? 0), flag };
  };
  const rows = lines.map((l) => row(l, l.kind, l.pct !== null ? `${l.pct}%` : `${l.qtyPerPart ?? 0} ${l.uom} / part`));
  const inBom = new Set(lines.map((l) => l.itemId));
  for (const [itemId, qty] of used) {
    const it = items.get(itemId);
    if (!inBom.has(itemId) && it && Math.abs(qty) > 1e-9) rows.push(row(it, "OFF_BOM", "Not in BOM"));
  }
  return { rows, regrind };
}
