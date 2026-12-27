import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError, createPurchaseOrder } from "./inventory";
import { stageFor } from "./bom-math";
import { orderByDate, runMrp, type MrpBom, type MrpJob, type MrpRow } from "./mrp-engine";
import { stockByItem } from "./stock";
import { runLabel, runNeed, toCome } from "@/lib/job-materials";
import { partsLeft } from "@/lib/machine-plan";
import { requestSelect, toRequest } from "./job-materials";
import { idleJobs } from "./parts-made";
import { runOf } from "./planning";
import { remainingQty } from "./demand";
import { applyDuePrices } from "./prices";
import { groupForPos } from "@/lib/po-groups";
import { horizonPresets, nextMonthDays } from "@/lib/horizon";
import { whyNeeded, type WhyProduct, type WhyUse } from "@/lib/mrp-why";

type Db = PrismaClient;

export interface PlanOptions { horizonDays: number; scrapPct: number; today?: Date }


// Every active supplier with a price on file for each item, cheapest first. The first is the default; the buyer may pick another.
export interface SupplierChoice { id: string; name: string; price: number; leadTimeDays: number }
export async function suppliersFor(db: Db, itemIds: string[]) {
  await applyDuePrices(db);
  const prices = await db.priceMaster.findMany({ where: { itemId: { in: itemIds }, supplier: { active: true } }, include: { supplier: true } });
  const by = new Map<string, { id: string; name: string; price: number; leadTimeDays: number }[]>();
  for (const p of prices) {
    const list = by.get(p.itemId) ?? [];
    list.push({ id: p.supplierId, name: p.supplier.name, price: Number(p.price), leadTimeDays: p.supplier.leadTimeDays });
    by.set(p.itemId, list);
  }
  for (const list of by.values()) list.sort((x, y) => x.price - y.price || x.leadTimeDays - y.leadTimeDays);
  return by;
}

export interface DemandDriver { customer: string; segment: string; type: string; dueDate: Date; qty: number }
export interface PartDriver { fgItemId: string; code: string; name: string; parts: number; qty: number; bomId: string | null; customers: string[] }
export interface OpenPo { poId: string; poNumber: string; supplier: string; qty: number; expected: Date | null; status: string }

export interface PlanRow extends MrpRow {
  buyable: boolean;
  supplier: { id: string; name: string; price: number; leadTimeDays: number } | null; // the cheapest, used unless another is chosen
  options: { id: string; name: string; price: number; leadTimeDays: number }[]; // every active supplier with a price for it, cheapest first
  orderBy: Date | null;
  late: boolean;
  /** `incoming` split by where it comes from: open POs, and what was asked for (requests to buy and orders waiting for approval), for materials, machine-plan output for a finished good.
   *  `forStock` is planned output marked For stock: it is not in `incoming`, because it refills the stock and never covers an order. */
  onOrder: number; waiting: number; /** The part of `waiting` that is on the planner's requests, not ordered by the store yet. */ asked: number; inProduction: number; forStock: number; plannedDays: number;
  pendingQc: number;
  minStock: number; maxStock: number; reorderPointLevel: number; safetyStock: number;
  /** Quantity needed from demand in each preset horizon and the one being viewed, keyed by days. */
  needBy: Record<number, number>;
  demandLines: DemandDriver[]; // finished goods: the customer demand behind it
  partDrivers: PartDriver[];   // materials: the parts whose production asks for it
  why: WhyUse[];               // materials: the planned jobs and customer orders behind the need, adding up to it
  openPos: OpenPo[]; // approved orders still to arrive, and those waiting for approval (status says which)
  /** The last request for it, when that was rejected and nothing has been ordered since. */
  rejected: RejectedRequest | null;
}
export interface RejectedRequest { poId: string | null; poNumber: string; reason: string; by: string | null; at: Date | null }

export interface IdleItem { itemId: string; code: string; name: string; uom: string; category: string; onHand: number; pendingQc: number; onOrder: number; waiting: number; asked: number; projected: number }

const DAY_MS = 86_400_000;
/** Scrap allowed for unless somebody says otherwise. */
export const SCRAP_PCT = 2;

async function loadInputs(db: Db, today: Date, maxDays: number) {
  const startOfToday = new Date(today.toISOString().slice(0, 10));
  const horizonEnd = new Date(startOfToday.getTime() + maxDays * DAY_MS);
  const [stock, openPo, boms, demandAll, itemRows, slots, rejectedLines, asks] = await Promise.all([
    stockByItem(db),
    db.purchaseOrderLine.findMany({ where: { po: { status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIAL"] } } }, include: { po: { include: { supplier: true } } } }),
    db.bom.findMany({ include: { mould: true, lines: true } }),
    db.demandLine.findMany({ where: { dueDate: { lte: horizonEnd } }, include: { customer: true, customerPo: { select: { poNumber: true } } } }),
    db.item.findMany({ where: { active: true } }),
    db.planSlot.findMany({ where: { kind: "JOB", fgItemId: { not: null }, endAt: { gt: today }, startAt: { lt: new Date(horizonEnd.getTime() + DAY_MS) } } }),
    db.purchaseOrderLine.findMany({ where: { po: { status: "REJECTED" } }, include: { po: true }, orderBy: { po: { createdAt: "asc" } } }),
    db.buyRequestLine.findMany({ where: { status: { not: "CANCELLED" } }, include: { request: true }, orderBy: { request: { createdAt: "asc" } } }),
  ]);
  // A rejection matters until the item is asked for again. It is a supplier order or a request to buy, whichever was turned down last.
  const no = [
    ...rejectedLines.map((l) => ({ itemId: l.itemId, at: l.po.createdAt, r: { poId: l.poId, poNumber: l.po.poNumber, reason: l.po.rejectReason ?? "No reason was given.", by: l.po.decidedBy, at: l.po.decidedAt } })),
    ...asks.filter((l) => l.status === "REJECTED").map((l) => ({ itemId: l.itemId, at: l.request.createdAt, r: { poId: null, poNumber: l.request.requestNumber, reason: l.reason ?? "No reason was given.", by: l.decidedBy, at: l.decidedAt } })),
  ].sort((x, y) => x.at.getTime() - y.at.getTime());
  const rejected = new Map<string, RejectedRequest>();
  if (no.length > 0) {
    const since = [
      ...(await db.purchaseOrderLine.findMany({
        where: { itemId: { in: [...new Set(no.map((l) => l.itemId))] }, po: { status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIAL", "CLOSED"] } } },
        select: { itemId: true, po: { select: { createdAt: true } } },
      })).map((l) => ({ itemId: l.itemId, at: l.po.createdAt })),
      ...asks.filter((l) => l.status !== "REJECTED").map((l) => ({ itemId: l.itemId, at: l.request.createdAt })),
    ];
    for (const l of no) {
      if (since.some((s) => s.itemId === l.itemId && s.at > l.at)) rejected.delete(l.itemId);
      else rejected.set(l.itemId, l.r);
    }
  }
  // Only what is still to ship counts: a completed order has been made and sent, and must not be planned again.
  const demand = demandAll.filter((d) => remainingQty(d) > 0).map((d) => ({ ...d, qty: remainingQty(d) }));
  const [idle, slips] = await Promise.all([
    idleJobs(slots, db, today),
    db.materialRequest.findMany({ where: { planSlotId: { in: slots.map((s) => s.id) }, status: { not: "CANCELLED" }, parts: { not: null } }, orderBy: { createdAt: "asc" }, select: requestSelect }),
  ]);
  return { idle, slips, now: today, startOfToday, stock, openPo, boms, demand, itemRows, slots, rejected, asks: asks.filter((l) => l.status === "WAITING") };
}
type Inputs = Awaited<ReturnType<typeof loadInputs>>;

/** What each job on the plan still has to get from the stores, for every stage. Material already given has left the stock, so it isn't counted. */
function jobTakes(inp: Inputs, scrapPct: number): (MrpJob & { start: number })[] {
  const boms = new Map(inp.boms.map((b) => [b.fgItemId, b])), uom = new Map(inp.itemRows.map((i) => [i.id, i.uom])), auto = new Set(inp.demand.filter((d) => d.customer.segment === "AUTOMOTIVE").map((d) => d.fgItemId));
  return inp.slots.flatMap((s) => {
    const bom = boms.get(s.fgItemId!);
    if (!bom || !s.qty) return [];
    const spec = {
      cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG: Number(bom.mould.runnerWeightG ?? 0),
      lines: bom.lines.map((l) => ({ itemId: l.itemId, code: "", name: "", category: "", uom: uom.get(l.itemId) ?? "NOS", kind: l.kind, stage: stageFor(l.kind, l.stage), pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart), packSize: null })),
    };
    const left = partsLeft(runOf(s, inp.idle.has(s.id)), inp.now.getTime());
    const need = runNeed(spec, { qty: s.qty, left, parts: s.qty }, inp.slips.filter((r) => r.planSlotId === s.id).map(toRequest));
    const by = new Map<string, number>();
    for (const l of [...need.lines, ...need.later]) by.set(l.line.itemId, (by.get(l.line.itemId) ?? 0) + toCome(l) / (1 - Math.min(scrapPct, 99) / 100));
    return [{ label: runLabel(s.runNo), fgItemId: s.fgItemId!, parts: left, start: s.startAt.getTime(), at: s.startAt < inp.startOfToday ? inp.startOfToday : s.startAt, policy: auto.has(s.fgItemId!) ? "KANBAN" as const : "ROP" as const, lines: [...by].map(([itemId, qty]) => ({ itemId, qty })) }];
  });
}

/**
 * The engine's rows for one horizon. A finished good counts what the jobs starting in that time will make as already coming, except jobs
 * marked For stock, which only refill the stock. Those jobs' material counts as needed: it is in the stores, but it is spoken for.
 */
function rowsFor(inp: Inputs, days: number, scrapPct: number) {
  const horizonEnd = new Date(inp.startOfToday.getTime() + days * DAY_MS);
  const levels = new Map(inp.itemRows.map((i) => [i.id, i]));

  // What has been asked for counts as coming, or the plan would ask for it a second time while it waits for approval.
  const onOrder = new Map<string, number>(), waiting = new Map<string, number>();
  for (const l of inp.openPo) {
    const to = l.po.status === "PENDING_APPROVAL" ? waiting : onOrder;
    to.set(l.itemId, (to.get(l.itemId) ?? 0) + Math.max(Number(l.qty) - Number(l.receivedQty), 0));
  }
  for (const l of inp.asks) waiting.set(l.itemId, (waiting.get(l.itemId) ?? 0) + Number(l.qty)); // asked for, not ordered by the store yet

  const made = new Map<string, { parts: number; forStock: number; days: number }>();
  for (const sl of inp.slots) {
    if (!sl.fgItemId || sl.startAt.getTime() >= horizonEnd.getTime() + DAY_MS) continue;
    const parts = partsLeft(runOf(sl, inp.idle.has(sl.id)), inp.now.getTime()); // the whole job, as its whole material is taken
    const cur = made.get(sl.fgItemId) ?? { parts: 0, forStock: 0, days: 0 };
    cur[sl.forStock ? "forStock" : "parts"] += parts; cur.days += 1;
    made.set(sl.fgItemId, cur);
  }

  const mrpBoms: MrpBom[] = inp.boms.map((b) => ({
    fgItemId: b.fgItemId, cavities: b.mould.cavities, partWeightG: Number(b.partWeightG),
    runnerWeightG: Number(b.mould.runnerWeightG ?? 0), scrapPct,
    lines: b.lines.map((l) => ({ itemId: l.itemId, kind: l.kind, pct: l.pct === null ? undefined : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? undefined : Number(l.qtyPerPart) })),
  }));
  const demand = inp.demand.filter((d) => d.dueDate.getTime() <= horizonEnd.getTime());

  const rows = runMrp({
    items: inp.stock.map((s) => ({
      id: s.itemId, code: s.code, name: s.name, uom: s.uom, category: s.category,
      minStock: s.minStock, reorderPoint: s.reorderPoint, maxStock: s.maxStock,
      safetyStock: Number(levels.get(s.itemId)?.safetyStock ?? 0), onHand: s.onHand,
      incoming: (onOrder.get(s.itemId) ?? 0) + (waiting.get(s.itemId) ?? 0) + (made.get(s.itemId)?.parts ?? 0),
      forStock: made.get(s.itemId)?.forStock ?? 0,
    })),
    boms: mrpBoms,
    demand: demand.map((d) => ({ segment: d.customer.segment, fgItemId: d.fgItemId, dueDate: d.dueDate, qty: d.qty })),
    horizonEnd, jobs: jobTakes(inp, scrapPct).filter((j) => j.start < horizonEnd.getTime() + DAY_MS),
  });
  return { rows, horizonEnd, demand, onOrder, waiting, made };
}

export interface DemandBucket { key: string; label: string; lines: number; parts: number }

/** How the loaded customer demand is spread over time, so it is clear why a wider horizon does (or does not) add anything. */
function spreadOf(inp: Inputs, beyond: { lines: number; parts: number }): DemandBucket[] {
  const month = nextMonthDays(inp.startOfToday);
  const out: DemandBucket[] = [
    ["overdue", "Overdue"], ["week", "Next 7 days"], ["month", `8 to ${month} days`], ["quarter", `${month + 1} to 90 days`], ["later", "Beyond 90 days"],
  ].map(([key, label]) => ({ key, label, lines: 0, parts: 0 }));
  // Upper edges are inclusive, like the horizons themselves: a line due in exactly 7 days is inside the 7-day horizon.
  for (const d of inp.demand) {
    const age = (d.dueDate.getTime() - inp.startOfToday.getTime()) / DAY_MS;
    const i = age < 0 ? 0 : age <= 7 ? 1 : age <= month ? 2 : age <= 90 ? 3 : 4;
    out[i].lines += 1; out[i].parts += d.qty;
  }
  out[4].lines += beyond.lines; out[4].parts += beyond.parts;
  return out;
}

export async function planMrp(opts: PlanOptions, db: Db = defaultDb): Promise<{ rows: PlanRow[]; idle: IdleItem[]; horizonEnd: Date; demandLines: number; demandSpread: DemandBucket[] }> {
  const today = opts.today ?? new Date();
  // Load once for the longest horizon shown, then run the engine for each: the preset horizons only add a "needed by" figure per row.
  const horizons = [...new Set<number>([...horizonPresets(today).map((h) => h.days), opts.horizonDays])].sort((a, b) => a - b);
  const inp = await loadInputs(db, today, horizons[horizons.length - 1]);
  const lastEnd = new Date(inp.startOfToday.getTime() + horizons[horizons.length - 1] * DAY_MS);
  const laterLines = (await db.demandLine.findMany({ where: { dueDate: { gt: lastEnd } }, select: { qty: true, shippedQty: true } })).filter((d) => remainingQty(d) > 0);
  const later = { _count: laterLines.length, _sum: { qty: laterLines.reduce((a, d) => a + remainingQty(d), 0) } };
  const main = rowsFor(inp, opts.horizonDays, opts.scrapPct);
  const needByHorizon = new Map(horizons.map((h) => [h, new Map(rowsFor(inp, h, opts.scrapPct).rows.map((r) => [r.itemId, r.gross]))]));

  const needBuy = main.rows.filter((r) => r.suggested > 0 && r.role !== "FG" && !r.inHouse);
  const suppliers = await suppliersFor(db, needBuy.map((r) => r.itemId));
  const stockOf = new Map(inp.stock.map((s) => [s.itemId, s]));
  const levels = new Map(inp.itemRows.map((i) => [i.id, i]));
  const itemOf = new Map(inp.itemRows.map((i) => [i.id, i]));
  const bomOf = new Map(inp.boms.map((b) => [b.fgItemId, b.id]));

  const demandBy = new Map<string, DemandDriver[]>();
  for (const d of main.demand) {
    const list = demandBy.get(d.fgItemId) ?? [];
    list.push({ customer: d.customer.name, segment: d.customer.segment, type: d.type, dueDate: d.dueDate, qty: d.qty });
    demandBy.set(d.fgItemId, list);
  }
  // For "why is this needed": each product that has to be made, with its orders and what already covers them.
  const products = new Map<string, WhyProduct>(main.rows.filter((r) => r.role === "FG" && r.suggested > 0).map((r) => [r.itemId, { code: r.code, name: r.name, make: r.suggested, covered: r.onHand + r.incoming, demand: [] }]));
  for (const d of main.demand) products.get(d.fgItemId)?.demand.push({ customer: d.customer.name, po: d.customerPo?.poNumber ?? d.customerRef, estimate: d.type === "FORECAST", due: d.dueDate.toISOString().slice(0, 10), qty: d.qty });
  const posBy = new Map<string, OpenPo[]>();
  for (const l of inp.openPo) {
    const left = Number(l.qty) - Number(l.receivedQty);
    if (left <= 0) continue;
    const list = posBy.get(l.itemId) ?? [];
    list.push({ poId: l.poId, poNumber: l.po.poNumber, supplier: l.po.supplier.name, qty: left, expected: l.expectedDate, status: l.po.status });
    posBy.set(l.itemId, list);
  }

  const askedOf = new Map<string, number>();
  for (const l of inp.asks) askedOf.set(l.itemId, (askedOf.get(l.itemId) ?? 0) + Number(l.qty));

  const planned: PlanRow[] = main.rows.map((r) => {
    const buyable = r.role !== "FG" && !r.inHouse && r.suggested > 0;
    const options = buyable ? suppliers.get(r.itemId) ?? [] : [];
    const supplier = options[0] ?? null;
    const ob = supplier ? orderByDate(r.earliestDue, supplier.leadTimeDays, today) : null;
    const inProduction = r.role === "FG" ? main.made.get(r.itemId)?.parts ?? 0 : 0, forStock = r.role === "FG" ? main.made.get(r.itemId)?.forStock ?? 0 : 0;
    const lv = levels.get(r.itemId);
    return {
      ...r, buyable, supplier, options, orderBy: ob?.orderBy ?? null, late: ob?.late ?? false,
      onOrder: main.onOrder.get(r.itemId) ?? 0, waiting: main.waiting.get(r.itemId) ?? 0, asked: askedOf.get(r.itemId) ?? 0, inProduction, forStock, plannedDays: r.role === "FG" ? main.made.get(r.itemId)?.days ?? 0 : 0,
      pendingQc: stockOf.get(r.itemId)?.pendingQc ?? 0,
      minStock: Number(lv?.minStock ?? 0), maxStock: Number(lv?.maxStock ?? 0), reorderPointLevel: Number(lv?.reorderPoint ?? 0), safetyStock: Number(lv?.safetyStock ?? 0),
      needBy: Object.fromEntries(horizons.map((h) => [h, needByHorizon.get(h)?.get(r.itemId) ?? 0])),
      demandLines: (demandBy.get(r.itemId) ?? []).sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime()),
      partDrivers: r.drivers.map((d) => ({
        fgItemId: d.fgItemId, code: itemOf.get(d.fgItemId)?.code ?? "?", name: itemOf.get(d.fgItemId)?.name ?? "", parts: d.parts, qty: d.qty,
        bomId: bomOf.get(d.fgItemId) ?? null, customers: [...new Set((demandBy.get(d.fgItemId) ?? []).map((x) => x.customer))],
      })).sort((a, b) => b.qty - a.qty),
      why: whyNeeded(r.drivers, products, r.jobs.map((j) => ({ run: j.label, code: itemOf.get(j.fgItemId)?.code ?? "?", name: itemOf.get(j.fgItemId)?.name ?? "", at: j.at.toISOString().slice(0, 10), parts: j.parts, qty: j.qty }))),
      openPos: (posBy.get(r.itemId) ?? []).sort((a, b) => (a.expected?.getTime() ?? 1e15) - (b.expected?.getTime() ?? 1e15)),
      rejected: r.suggested > 0 ? inp.rejected.get(r.itemId) ?? null : null,
    };
  });
  // Materials the plan has nothing to say about: no demand, and enough in stock.
  const inPlan = new Set(planned.map((r) => r.itemId));
  const idle = inp.stock.filter((s) => !inPlan.has(s.itemId) && s.category !== "FG" && s.category !== "RETURNABLE").map((s) => {
    const onOrder = main.onOrder.get(s.itemId) ?? 0, waiting = main.waiting.get(s.itemId) ?? 0;
    return { itemId: s.itemId, code: s.code, name: s.name, uom: s.uom, category: s.category, onHand: s.onHand, pendingQc: s.pendingQc, onOrder, waiting, asked: askedOf.get(s.itemId) ?? 0, projected: s.onHand + onOrder + waiting };
  });
  return { rows: planned, idle, horizonEnd: main.horizonEnd, demandLines: main.demand.length, demandSpread: spreadOf(inp, { lines: later._count, parts: later._sum.qty ?? 0 }) };
}

/** How many materials to buy, as Materials to buy opens: to the end of next month, with the usual scrap. */
export const toBuyCount = async (db: Db = defaultDb, today = new Date()) => (await planMrp({ horizonDays: nextMonthDays(today), scrapPct: SCRAP_PCT, today }, db)).rows.filter((r) => r.buyable).length;

/** Settles each item's supplier (the cheapest unless one was chosen) and price. A supplier needs a price on file for the item, and a different price needs a reason. */
export function supplierLines(items: { itemId: string; code: string; policy: "KANBAN" | "ROP"; options: SupplierChoice[]; supplierId?: string; qty: number; price?: number; expectedDate?: Date }[], priceReason?: string) {
  const offFile: string[] = [];
  const lines = items.map(({ itemId, code, policy, options, supplierId, qty, price: asked, expectedDate }) => {
    if (options.length === 0) throw new DomainError(`${code} has no supplier price on file. Add one on the item first.`);
    const chosen = supplierId ? options.find((o) => o.id === supplierId) : options[0];
    if (!chosen) throw new DomainError(`That supplier has no price on file for ${code}. Choose one of its suppliers, or add the price on the item.`);
    if (!(qty > 0)) throw new DomainError(`Quantity for ${code} must be above 0.`);
    const price = asked ?? chosen.price;
    if (!(price > 0)) throw new DomainError(`Price for ${code} must be above 0.`, [`price_${itemId}`]);
    if (Math.round(price * 1e4) !== Math.round(chosen.price * 1e4)) offFile.push(code);
    return { itemId, supplierId: chosen.id, policy, qty, price, expectedDate };
  });
  if (offFile.length && (priceReason?.trim().length ?? 0) < 5) {
    throw new DomainError(`The price of ${offFile.join(", ")} isn't the supplier's price on file. Say why, so the admin knows.`, ["priceReason"]);
  }
  return lines;
}

// Turns chosen suggestions into POs (approved, or waiting for the Store Incharge with `needsApproval`). Quantities and prices are recomputed on the server; the client says which items, and
// optionally a different quantity, supplier, price or expected date. A supplier other than the cheapest must have a price on file for the
// item. A price other than the one on file (agreed with the supplier) needs `priceReason`, checked before any PO is made. Lines for the same supplier go on one PO unless `club` is false (see lib/po-groups).
export async function createPosFromPlan(
  input: {
    selections: { itemId: string; qty?: number; supplierId?: string; expectedDate?: Date; price?: number }[];
    opts: PlanOptions; club?: boolean; expedite?: boolean; expediteNote?: string; userId?: string; priceReason?: string;
    needsApproval?: boolean; userName?: string; // see CreatePoInput
  },
  db: Db = defaultDb,
) {
  if (input.selections.length === 0) throw new DomainError("Select at least one item to order.");
  const { rows } = await planMrp(input.opts, db);
  const byItem = new Map(rows.map((r) => [r.itemId, r]));

  const lines = supplierLines(input.selections.map((sel) => {
    const r = byItem.get(sel.itemId);
    if (!r || !r.buyable) throw new DomainError("One of the selected items no longer needs ordering. Refresh the plan.");
    return { ...sel, code: r.code, policy: r.policy, options: r.options, qty: sel.qty ?? r.suggested, expectedDate: sel.expectedDate ?? r.earliestDue ?? undefined };
  }), input.priceReason);

  const created = [];
  for (const g of groupForPos(lines, input.club ?? true)) {
    created.push(await createPurchaseOrder({
      supplierId: g.supplierId, segment: g.segment, userId: input.userId, userName: input.userName, needsApproval: input.needsApproval, expedite: input.expedite, expediteNote: input.expediteNote, priceReason: input.priceReason,
      lines: g.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, price: l.price, expectedDate: l.expectedDate })),
    }, db));
  }
  return created;
}
