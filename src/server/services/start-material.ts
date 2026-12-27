import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { needsFor } from "@/lib/bom-need";
import type { StartMaterial } from "@/lib/production-day";
import { forMoulding } from "./bom-math";

/**
 * What each job is moulded from, and how much of it the store has given on the job's slips. Start waits for some of every raw material
 * and bought-out part: a long job gets its material in parts, so not all of it has to be there. Packing and regrind never hold a job up.
 */
export async function startMaterials(slots: { id: string; fgItemId: string | null; qty: number | null }[], db: PrismaClient | Prisma.TransactionClient = defaultDb): Promise<Map<string, StartMaterial[]>> {
  if (slots.length === 0) return new Map();
  const [boms, lines] = await Promise.all([
    db.bom.findMany({ where: { fgItemId: { in: slots.flatMap((s) => s.fgItemId ?? []) } }, include: { mould: { select: { cavities: true, runnerWeightG: true } }, lines: { include: { item: { select: { code: true, name: true, uom: true, category: true } } } } } }),
    db.materialRequestLine.findMany({ where: { request: { planSlotId: { in: slots.map((s) => s.id) }, status: { not: "CANCELLED" } } }, select: { itemId: true, issuedQty: true, request: { select: { planSlotId: true } } } }),
  ]);
  const bomOf = new Map(boms.map((b) => [b.fgItemId, b]));
  return new Map(slots.map((s) => {
    const bom = s.fgItemId ? bomOf.get(s.fgItemId) : undefined;
    if (!bom) return [s.id, []];
    const needs = needsFor({
      cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG: Number(bom.mould.runnerWeightG ?? 0),
      lines: forMoulding(bom.lines).filter((l) => ["RESIN", "MASTERBATCH", "BOP"].includes(l.kind)).map((l) => ({
        itemId: l.itemId, code: l.item.code, name: l.item.name, category: l.item.category, kind: l.kind, uom: l.item.uom, pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart), packSize: null,
      })),
    }, s.qty ?? 0);
    return [s.id, needs.filter((x) => x.qty > 0).map(({ line, qty }) => ({
      code: line.code, name: line.name, uom: line.uom, need: qty,
      given: Math.round(lines.filter((l) => l.request.planSlotId === s.id && l.itemId === line.itemId).reduce((a, l) => a + Number(l.issuedQty), 0) * 1000) / 1000,
    }))];
  }));
}
