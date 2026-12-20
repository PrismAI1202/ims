import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { neededBefore, needsFor, shortBy, type BomMaterial, type BomSpec } from "@/lib/bom-need";
import { partsLeft } from "@/lib/machine-plan";
import { DAY } from "@/lib/plant-time";
import { runOf } from "./planning";

type Db = PrismaClient;

// The BOMs screen: every part's recipe, which of them are on the machines soon, and whether the stores can cover them.

/** How far ahead "on the machines" looks. */
export const PLAN_DAYS = 7;

export interface BomRun { machine: string; start: number; end: number; running: boolean }
/** A part on the machines soon. `qty` is still to be made; `short` the materials the stores can't cover after the jobs before it. */
export interface BomPlan { qty: number; runs: BomRun[]; short: { code: string; name: string; qty: number; uom: string }[] }
export interface BomRow extends BomSpec {
  id: string; fgItemId: string; code: string; name: string; mould: string; maxRegrindPct: number | null; plan: BomPlan | null;
  stock: Record<string, number>;  // usable stock in the stores, by material
  before: Record<string, number>; // what the plan takes first, by material: jobs that start before this part, or all of them when it isn't planned
}

const KIND_ORDER = ["RESIN", "REGRIND", "MASTERBATCH", "BOP", "PACKAGING"];

/** Every BOM by part code, with the plan of the next days. `planned` holds the parts on it, in the order they run. */
export async function bomRows(db: Db = defaultDb, now = new Date()): Promise<{ all: BomRow[]; planned: BomRow[] }> {
  const at = now.getTime();
  const [boms, slots, balances] = await Promise.all([
    db.bom.findMany({ include: { fgItem: { select: { code: true, name: true } }, mould: true, lines: { include: { item: true } } } }),
    db.planSlot.findMany({
      where: { kind: "JOB", fgItemId: { not: null }, endAt: { gt: now }, startAt: { lt: new Date(at + PLAN_DAYS * DAY) } },
      orderBy: { startAt: "asc" }, include: { machine: { select: { code: true } } },
    }),
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: "STORAGE" }, lot: { qcStatus: { in: ["APPROVED", "DEVIATED"] }, item: { category: { in: ["RM_RESIN", "RM_MASTERBATCH", "REGRIND", "BOP", "PACKAGING"] } } } },
      select: { qty: true, lot: { select: { itemId: true } } },
    }),
  ]);
  const stock = new Map<string, number>();
  for (const b of balances) stock.set(b.lot.itemId, (stock.get(b.lot.itemId) ?? 0) + Number(b.qty));

  const all = boms.map((b): BomRow => {
    const lines = b.lines.map((l): BomMaterial => ({
      itemId: l.itemId, code: l.item.code, name: l.item.name.startsWith(`${l.item.code} `) ? l.item.name.slice(l.item.code.length + 1) : l.item.name, category: l.item.category, kind: l.kind, uom: l.item.uom,
      pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart), packSize: l.item.packSize === null ? null : Number(l.item.packSize),
    })).sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || (y.pct ?? 0) - (x.pct ?? 0) || x.code.localeCompare(y.code));
    const limits = b.lines.filter((l) => l.kind === "RESIN" && l.item.maxRegrindPct !== null).map((l) => Number(l.item.maxRegrindPct));
    return {
      id: b.id, fgItemId: b.fgItemId, code: b.fgItem.code, name: b.fgItem.name, mould: b.mould.code, cavities: b.mould.cavities, partWeightG: Number(b.partWeightG), runnerWeightG: Number(b.mould.runnerWeightG ?? 0),
      lines, maxRegrindPct: limits.length ? Math.min(...limits) : null, plan: null, stock: Object.fromEntries(lines.map((l) => [l.itemId, stock.get(l.itemId) ?? 0])), before: {},
    };
  }).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));

  const byPart = new Map(boms.map((b) => [b.fgItemId, b.id])), byId = new Map(all.map((r) => [r.id, r]));
  const planned: BomRow[] = [];
  for (const s of slots) {
    const row = byId.get(byPart.get(s.fgItemId!) ?? "");
    if (!row) continue;
    if (!row.plan) { row.plan = { qty: 0, runs: [], short: [] }; planned.push(row); }
    row.plan.qty += partsLeft(runOf(s), at);
    row.plan.runs.push({ machine: s.machine.code, start: s.startAt.getTime(), end: s.endAt.getTime(), running: s.startAt.getTime() < at });
  }
  const needs = planned.map((r) => needsFor(r, r.plan!.qty)), { before, total } = neededBefore(needs);
  planned.forEach((r, i) => {
    r.before = Object.fromEntries(before[i]);
    r.plan!.short = needs[i].flatMap((x) => {
      const qty = shortBy(x.qty, r.stock[x.line.itemId], before[i].get(x.line.itemId) ?? 0);
      return qty > 0 ? [{ code: x.line.code, name: x.line.name, qty, uom: x.line.uom }] : [];
    });
  });
  for (const r of all) if (!r.plan) r.before = Object.fromEntries(r.lines.map((l) => [l.itemId, total.get(l.itemId) ?? 0]));
  return { all, planned };
}
