import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { forMoulding, stageFor } from "./bom-math";
import { ratesOf, type MachineRate } from "@/lib/run-time";
import { neededBefore, needsFor, shortBy, type BomMaterial, type BomSpec } from "@/lib/bom-need";
import { bomSecPerPart, partsLeft } from "@/lib/machine-plan";
import { DAY } from "@/lib/plant-time";
import { idleJobs } from "./parts-made";
import { runOf } from "./planning";

type Db = PrismaClient;

// The BOMs screen: every part's recipe, which of them are on the machines soon, and whether the stores can cover them.

/** How far ahead "on the machines" looks. */
export const PLAN_DAYS = 7;

export interface BomRun { machine: string; start: number; end: number; running: boolean }
/** A part on the machines soon. `qty` is still to be made; `short` the materials the stores can't cover after the jobs before it. */
export interface BomPlan { qty: number; runs: BomRun[]; short: { code: string; name: string; qty: number; uom: string }[] }
/** What the BOM allows in place of a default material: an approved grade of it, up to a % of that material (null = all of it), or regrind up to a % of the shot weight. */
export interface BomAltView { id: string; kind: "GRADE" | "REGRIND"; forItemId: string; forCode: string; label: string; detail: string; maxPct: number | null }
export interface BomRow extends BomSpec {
  id: string; fgItemId: string; code: string; name: string; mould: string; maxRegrindPct: number | null; plan: BomPlan | null;
  /** The customer's model or project, and the BOM's name: model and part number together ("Sierra N1252282"), else the part's name. */
  model: string | null; title: string;
  mouldName: string;
  /** Parts to make the BOM page opens with (the BOM's own, else 1,000). */
  defaultQty: number;
  /** Seconds to make one part; null when neither the BOM nor its mould says. */
  secPerPart: number | null;
  /** Parts per hour where they are set: default (the mould's own), then machines with a time of their own (Moulds & Machines). */
  rates: MachineRate[];
  customers: { id: string; code: string; name: string }[];
  alternates: BomAltView[];
  /** Regrind allowed in all, as a % of the shot weight (0 when none). */
  regrindPct: number;
  stock: Record<string, number>;  // usable stock in the stores, by material
  before: Record<string, number>; // what the plan takes first, by material: jobs that start before this part, or all of them when it isn't planned
}

/** An item's name without its code in front ("D0102021 - C NUT ST-3.5" -> "C NUT ST-3.5"). */
export const shortName = (it: { code: string; name: string }) =>
  it.name.startsWith(it.code) && /^[\s\-_:·]/.test(it.name.slice(it.code.length)) ? it.name.slice(it.code.length).replace(/^[\s\-_:·]+/, "") || it.name : it.name;

/** A BOM is called by the customer's model and the part number ("Sierra N1252282"); one with no model by the part's name. */
export const bomTitle = (model: string | null, fg: { code: string; name: string }) => (model ? `${model} ${fg.code}` : fg.name);

const KIND_ORDER = ["RESIN", "MASTERBATCH", "BOP", "PACKAGING"];

type AltRow = { id: string; kind: "GRADE" | "REGRIND"; forItemId: string; maxPct: { toNumber(): number } | null; forItem: { code: string }; item: { code: string; name: string } | null; grade: { gradeName: string; supplier: { name: string } } | null };
export function altView(a: AltRow): BomAltView {
  const maxPct = a.maxPct === null ? null : a.maxPct.toNumber();
  return a.kind === "GRADE"
    ? { id: a.id, kind: "GRADE", forItemId: a.forItemId, forCode: a.forItem.code, label: a.grade?.gradeName ?? "Grade", detail: a.grade?.supplier.name ?? "", maxPct }
    : { id: a.id, kind: "REGRIND", forItemId: a.forItemId, forCode: a.forItem.code, label: a.item?.code ?? "Regrind", detail: a.item?.name ?? "", maxPct };
}

/** Every BOM by part code, with the plan of the next days. `planned` holds the parts on it, in the order they run. */
export async function bomRows(db: Db = defaultDb, now = new Date()): Promise<{ all: BomRow[]; planned: BomRow[] }> {
  const at = now.getTime();
  const [boms, slots, balances] = await Promise.all([
    db.bom.findMany({ include: {
      fgItem: { select: { code: true, name: true } }, mould: { include: { runTimes: { include: { machine: { select: { code: true } } } } } }, lines: { include: { item: true, supplier: { select: { name: true } } } },
      customers: { include: { customer: { select: { id: true, code: true, name: true } } } },
      alternates: { include: { forItem: { select: { code: true } }, item: { select: { code: true, name: true } }, grade: { include: { supplier: { select: { name: true } } } } }, orderBy: { createdAt: "asc" } },
    } }),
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
      itemId: l.itemId, code: l.item.code, name: shortName(l.item), category: l.item.category, kind: l.kind, uom: l.item.uom,
      pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart), packSize: l.item.packSize === null ? null : Number(l.item.packSize),
      supplier: l.supplier?.name ?? null, stage: stageFor(l.kind, l.stage),
    })).sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || (y.pct ?? 0) - (x.pct ?? 0) || x.code.localeCompare(y.code));
    const limits = b.lines.filter((l) => l.kind === "RESIN" && l.item.maxRegrindPct !== null).map((l) => Number(l.item.maxRegrindPct));
    return {
      id: b.id, fgItemId: b.fgItemId, code: b.fgItem.code, name: b.fgItem.name, mould: b.mould.code, mouldName: b.mould.name,
      model: b.model, title: bomTitle(b.model, b.fgItem), defaultQty: b.defaultQty ?? 1000, secPerPart: bomSecPerPart(b), rates: ratesOf(b.mould),
      customers: b.customers.map((c) => c.customer).sort((x, y) => x.name.localeCompare(y.name)), cavities: b.mould.cavities, partWeightG: Number(b.partWeightG), runnerWeightG: Number(b.mould.runnerWeightG ?? 0),
      lines, maxRegrindPct: limits.length ? Math.min(...limits) : null, plan: null,
      alternates: b.alternates.map(altView), regrindPct: b.alternates.reduce((a, x) => a + (x.kind === "REGRIND" ? Number(x.maxPct ?? 0) : 0), 0), stock: Object.fromEntries(lines.map((l) => [l.itemId, stock.get(l.itemId) ?? 0])), before: {},
    };
  }).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));

  const byPart = new Map(boms.map((b) => [b.fgItemId, b.id])), byId = new Map(all.map((r) => [r.id, r]));
  const planned: BomRow[] = [], idle = await idleJobs(slots, db, new Date(at));
  for (const s of slots) {
    const row = byId.get(byPart.get(s.fgItemId!) ?? "");
    if (!row) continue;
    if (!row.plan) { row.plan = { qty: 0, runs: [], short: [] }; planned.push(row); }
    row.plan.qty += partsLeft(runOf(s, idle.has(s.id)), at);
    row.plan.runs.push({ machine: s.machine.code, start: s.startAt.getTime(), end: s.endAt.getTime(), running: s.startAt.getTime() < at });
  }
  // Whether the stores can cover the run: only what moulding needs (assembly and packing materials are needed later).
  const needs = planned.map((r) => needsFor({ ...r, lines: forMoulding(r.lines) }, r.plan!.qty)), { before, total } = neededBefore(needs);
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

type EditorAlt = { kind: "GRADE"; forItemId: string; gradeId: string; maxPct: number | null } | { kind: "REGRIND"; forItemId: string; itemId: string; maxPct: number };

/** What the BOM editor opens with for a part that has a BOM: its fields, materials in running order, alternates and customers. */
export async function bomForEditor(fgItemId: string, db: Db = defaultDb) {
  const bom = await db.bom.findUnique({ where: { fgItemId }, include: { mould: true, lines: true, alternates: { orderBy: { createdAt: "asc" } }, customers: true } });
  if (!bom) return null;
  const order = (k: string) => KIND_ORDER.indexOf(k);
  return {
    id: bom.id, fgItemId, mouldId: bom.mouldId, partWeightG: Number(bom.partWeightG), model: bom.model ?? "", defaultQty: bom.defaultQty, customerIds: bom.customers.map((c) => c.customerId),
    lines: [...bom.lines].sort((a, b) => order(a.kind) - order(b.kind) || Number(b.pct ?? 0) - Number(a.pct ?? 0))
      .map((l) => ({ itemId: l.itemId, value: Number(l.pct ?? l.qtyPerPart), supplierId: l.supplierId, stage: stageFor(l.kind, l.stage) })),
    alternates: bom.alternates.flatMap((a): EditorAlt[] => a.kind === "GRADE" && a.gradeId ? [{ kind: "GRADE" as const, forItemId: a.forItemId, gradeId: a.gradeId, maxPct: a.maxPct === null ? null : Number(a.maxPct) }]
      : a.kind === "REGRIND" && a.itemId ? [{ kind: "REGRIND" as const, forItemId: a.forItemId, itemId: a.itemId, maxPct: Number(a.maxPct ?? 0) }] : []),
  };
}
