import { expectedConsumption, isBlend, type BomLineKind, type BomStage } from "@/server/services/bom-math";
import { roundToPacks } from "./stores";
import { num } from "@/components/partners/format";

// What a run of a part needs from the stores. Pure: the BOMs screen works it out as a quantity is typed, and the server for the plan.

export interface BomMaterial {
  itemId: string; code: string; name: string; category: string; kind: BomLineKind; uom: string;
  pct: number | null; qtyPerPart: number | null; packSize: number | null;
  supplier?: string | null; // first choice of supplier
  stage?: BomStage; // when it is needed (moulding, assembly, packing); left out, moulding for all but packaging
}
export interface BomSpec { cavities: number; partWeightG: number; runnerWeightG: number; lines: BomMaterial[] }
export interface Need { line: BomMaterial; qty: number; packs: number | null }

/** Counted in whole pieces (inserts, boxes), not weighed (resin, a poly bag bought by the kg). */
export const counted = (uom: string) => !["KG", "G", "L", "M"].includes(uom.toUpperCase());

/** Shots the mould runs to make `parts`. */
export const shotsFor = (parts: number, cavities: number) => Math.ceil(parts / Math.max(1, cavities));

/** Each material for `parts` good parts, runners included and rejects not. Anything weighed in kg to 10 g; inserts and packing in whole pieces. */
export function needsFor(b: BomSpec, parts: number): Need[] {
  const uses = expectedConsumption({
    lines: b.lines.map((l) => ({ itemId: l.itemId, kind: l.kind, pct: l.pct ?? undefined, qtyPerPart: l.qtyPerPart ?? undefined })),
    cavities: Math.max(1, b.cavities), partWeightG: b.partWeightG, runnerWeightG: b.runnerWeightG, shots: shotsFor(parts, b.cavities), goodParts: parts, rejectParts: 0,
  });
  return b.lines.map((line, i) => {
    const step = isBlend(line.kind) || !counted(line.uom) ? 100 : 1;
    const qty = Math.max(0, Math.ceil(uses[i].expectedQty * step - 1e-6)) / step;
    return { line, qty, packs: roundToPacks(qty, line.packSize).packs };
  });
}

/** For each job in running order, how much of each of its materials the jobs before it need. The last entry is what the whole plan needs. */
export function neededBefore(jobs: Need[][]): { before: Map<string, number>[]; total: Map<string, number> } {
  const total = new Map<string, number>();
  const before = jobs.map((needs) => {
    const mine = new Map(needs.map((x) => [x.line.itemId, total.get(x.line.itemId) ?? 0]));
    for (const x of needs) total.set(x.line.itemId, (total.get(x.line.itemId) ?? 0) + x.qty);
    return mine;
  });
  return { before, total };
}

/** How much of a need the stores can't cover once the jobs before it have theirs. */
export const shortBy = (need: number, stock: number, before: number) => Math.max(0, Math.round((need - Math.max(0, stock - before)) * 100) / 100);

/** How much of a material the BOM puts in: "98% of the blend", "2 in every part", "1 for every 50 parts". What to bring and the BOM page say it the same way. */
export const amountText = (line: { pct: number | null; qtyPerPart: number | null; uom?: string }) =>
  line.pct !== null ? `${line.pct}% of the blend`
    : line.uom && !counted(line.uom) ? `${Number(line.qtyPerPart!.toFixed(4))} ${line.uom.toLowerCase()} a part`
      : line.qtyPerPart! >= 1 ? `${num(line.qtyPerPart!)} in every part` : `1 for every ${num(Math.round(1 / line.qtyPerPart!))} parts`;
