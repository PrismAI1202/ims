import { roundUp } from "@/server/services/mrp-engine";
import { needsFor } from "./bom-need";
import { freeInAll, type Free, type PlanMaterials } from "./plan-materials";

// What to ask the store to buy so a part can be planned. Pure.
//
// An order or a request is counted for one part only. What there is goes first to the parts due earlier and the parts that were asked for
// already; this part asks for whatever that leaves it short of. Asked in any order, the parts together ask for what they all need, once.

export interface Ask {
  itemId: string; code: string; name: string; uom: string;
  need: number; free: number; coming: number; // `coming`: ordered or asked for, but not accepted by a supplier yet
  others: number; // of free and coming, what other parts to plan need
  ask: number;
}
type ToPlan = { fgItemId: string; qty: number };
const r2 = (x: number) => Math.round(x * 100) / 100;

/** `jobs`: every part still to plan, earliest due first. */
export function whatToAsk(fgItemId: string, qty: number, jobs: ToPlan[], free: Free, mat: PlanMaterials): Ask[] {
  const bom = mat.boms[fgItemId];
  if (!bom) return [];
  const taken = new Map<string, number>(), at = jobs.findIndex((j) => j.fgItemId === fgItemId);
  jobs.forEach((j, i) => {
    if (j.fgItemId === fgItemId || !mat.boms[j.fgItemId]) return;
    const parts = i < at ? j.qty : Math.min(j.qty, mat.buying?.[j.fgItemId] ?? 0);
    if (parts > 0) for (const x of needsFor(mat.boms[j.fgItemId], parts)) taken.set(x.line.itemId, (taken.get(x.line.itemId) ?? 0) + x.qty);
  });
  return needsFor(bom, qty).flatMap(({ line, qty: need }) => {
    if (line.category === "REGRIND") return [];
    const have = freeInAll(free, line.itemId), coming = r2((mat.waiting[line.itemId] ?? []).reduce((a, o) => a + o.qty, 0));
    if (need <= have) return [];
    const others = r2(Math.min(have + coming, taken.get(line.itemId) ?? 0));
    return [{ itemId: line.itemId, code: line.code, name: line.name, uom: line.uom, need, free: have, coming, others, ask: roundUp(Math.max(0, r2(need - (have + coming - others))), line.uom) }];
  });
}
