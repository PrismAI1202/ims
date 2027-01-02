import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { pendingCounts, type QcStageKey } from "./quality";

type Db = PrismaClient;

// The QA Inspector's home: what waits at each check with the share that failed it, and three deep dives: suppliers (what fails
// IQC), products (what fails the checks here) and customers (what their parts cost in regrind and scrap).

const DAY = 86_400_000;
/** Part of a received lot failed IQC and went apart, the rest passed. */
const partFailed = (l: { inspections: { reopenedAt: Date | null; decision: string; failQty: unknown }[] }) => { const q = l.inspections[0]; return !!q && !q.reopenedAt && q.decision !== "REJECTED" && Number(q.failQty ?? 0) > 0; };
/** Came from a supplier: on a GRN, or rejected at the dock before one. */
export const bought = { OR: [{ grnLineId: { not: null } }, { gateLine: { isNot: null } }] };
const pct = (fail: number, of: number) => (of > 0 ? Math.round((fail / of) * 1000) / 10 : null);

export interface StageKpi { stage: QcStageKey; pending: number; failPct: number | null; failed: number; checked: number; unit: "lots" | "parts" }

/** Pending at each check, and the share that failed it in the last `days`. */
export async function qualityKpis(days = 30, db: Db = defaultDb): Promise<StageKpi[]> {
  const since = new Date(Date.now() - days * DAY);
  const [pending, lots, bookings, reports] = await Promise.all([
    pendingCounts(db),
    db.lot.findMany({ where: { parentLotId: null, ...bought, qcStatus: { not: "PENDING_QC" }, receivedAt: { gte: since } }, select: { qcStatus: true } }),
    db.productionBooking.aggregate({ where: { producedAt: { gte: since } }, _sum: { goodParts: true, rejectParts: true } }),
    db.qcInspection.groupBy({ by: ["stage"], where: { stage: { in: ["FIRST_QC", "FINAL_QC", "PDI"] }, inspectedAt: { gte: since }, reopenedAt: null }, _sum: { passQty: true, failQty: true } }),
  ]);
  const rep = (s: QcStageKey) => reports.find((r) => r.stage === s)?._sum;
  const iqcFail = lots.filter((l) => l.qcStatus === "REJECTED").length;
  const press = bookings._sum.rejectParts ?? 0, made = (bookings._sum.goodParts ?? 0) + press;
  const firstFail = press + Number(rep("FIRST_QC")?.failQty ?? 0);
  const stage = (s: "FINAL_QC" | "PDI"): StageKpi => {
    const f = Number(rep(s)?.failQty ?? 0), p = Number(rep(s)?.passQty ?? 0);
    return { stage: s, pending: pending[s], failed: f, checked: f + p, failPct: pct(f, f + p), unit: "parts" };
  };
  return [
    { stage: "IQC", pending: pending.IQC, failed: iqcFail, checked: lots.length, failPct: pct(iqcFail, lots.length), unit: "lots" },
    { stage: "FIRST_QC", pending: pending.FIRST_QC, failed: firstFail, checked: made, failPct: pct(firstFail, made), unit: "parts" },
    stage("FINAL_QC"), stage("PDI"),
  ];
}

// ───────── Supplier level: failures at IQC ─────────

export interface SupplierDefect {
  supplierId: string; supplier: string; lots: number; rejected: number; deviated: number; failPct: number | null;
  returns: number; returnValue: number; lastIssue: string | null; lastAt: Date | null;
}
export interface SupplierLotIssue { lotNumber: string; code: string; name: string; uom: string; qty: number; at: Date; status: string; remarks: string | null; report: string | null; action: string | null }

async function receivedLots(since: Date, db: Db, supplierId?: string) {
  return db.lot.findMany({
    where: { parentLotId: null, receivedAt: { gte: since }, ...(supplierId ? { OR: [{ grnLine: { poLine: { po: { supplierId } } } }, { gateLine: { poLine: { po: { supplierId } } } }] } : bought) },
    orderBy: { receivedAt: "desc" },
    include: { item: true, grnLine: { include: { poLine: { include: { po: { include: { supplier: true } } } } } }, gateLine: { include: { poLine: { include: { po: { include: { supplier: true } } } } } }, inspections: { orderBy: { inspectedAt: "desc" }, take: 1 } },
  });
}

export async function supplierDefects(days = 90, db: Db = defaultDb): Promise<SupplierDefect[]> {
  const since = new Date(Date.now() - days * DAY);
  const [lots, rtvs] = await Promise.all([receivedLots(since, db), db.returnToVendor.findMany({ where: { createdAt: { gte: since } }, select: { supplierId: true, qty: true, unitPrice: true } })]);
  const by = new Map<string, SupplierDefect>();
  for (const l of lots) {
    const s = (l.grnLine ?? l.gateLine)!.poLine.po.supplier;
    const row = by.get(s.id) ?? { supplierId: s.id, supplier: s.name, lots: 0, rejected: 0, deviated: 0, failPct: null, returns: 0, returnValue: 0, lastIssue: null, lastAt: null };
    row.lots++;
    if (l.qcStatus === "REJECTED") row.rejected++;
    if (l.qcStatus === "DEVIATED") row.deviated++;
    const q = l.inspections[0];
    if ((l.qcStatus === "REJECTED" || l.qcStatus === "DEVIATED" || partFailed(l)) && q && (!row.lastAt || q.inspectedAt > row.lastAt)) { row.lastAt = q.inspectedAt; row.lastIssue = q.remarks; }
    by.set(s.id, row);
  }
  for (const r of rtvs) {
    const row = by.get(r.supplierId);
    if (row) { row.returns++; row.returnValue += Number(r.qty) * Number(r.unitPrice); }
  }
  return [...by.values()].map((r) => ({ ...r, failPct: pct(r.rejected, r.lots) })).sort((a, b) => b.rejected - a.rejected || b.deviated - a.deviated);
}

export async function supplierIssues(supplierId: string, days = 90, db: Db = defaultDb): Promise<{ supplier: string; lots: SupplierLotIssue[] }> {
  const since = new Date(Date.now() - days * DAY);
  const [supplier, lots] = await Promise.all([db.supplier.findUnique({ where: { id: supplierId } }), receivedLots(since, db, supplierId)]);
  return {
    supplier: supplier?.name ?? "Unknown supplier",
    lots: lots.filter((l) => l.qcStatus === "REJECTED" || l.qcStatus === "DEVIATED" || partFailed(l)).map((l) => ({
      lotNumber: l.lotNumber, code: l.item.code, name: l.item.name, uom: l.item.uom, qty: partFailed(l) ? Number(l.inspections[0].failQty) : Number(l.receivedQty), at: l.inspections[0]?.inspectedAt ?? l.receivedAt,
      status: l.qcStatus === "REJECTED" ? "Rejected" : partFailed(l) ? "Part of it failed" : "Passed on deviation", remarks: l.inspections[0]?.remarks ?? null, report: l.inspections[0]?.reportNumber ?? null, action: l.inspections[0]?.rejectAction ?? null,
    })),
  };
}

// ───────── Reject events: what failed here, and where it went ─────────

export type EventStage = "MOULDING" | "FIRST_QC" | "FINAL_QC" | "PDI" | "CUSTOMER";
export const EVENT_STAGE_LABEL: Record<EventStage, string> = { MOULDING: "At the press", FIRST_QC: "First QC", FINAL_QC: "Final QC", PDI: "PDI", CUSTOMER: "Customer return" };

export interface RejectEvent {
  at: Date; stage: EventStage; itemId: string; code: string; name: string; customerId: string | null; customer: string | null;
  parts: number | null; kg: number | null; action: "REGRIND" | "SCRAP" | "PENDING"; ref: string | null; reason: string | null;
}

/** Every reject decision since `since`, from the press decisions, the QC reports and customer returns. */
export async function rejectEvents(since: Date, db: Db = defaultDb): Promise<RejectEvent[]> {
  const [press, waiting, reports, returns] = await Promise.all([
    db.scrapDisposition.findMany({
      where: { createdAt: { gte: since }, reopenedAt: null },
      include: { booking: { include: { bom: { include: { fgItem: true } } } } },
    }),
    db.productionBooking.findMany({ where: { producedAt: { gte: since }, rejectParts: { gt: 0 } }, include: { scrap: { where: { reopenedAt: null } }, bom: { include: { fgItem: true } } } }),
    db.qcInspection.findMany({
      where: { inspectedAt: { gte: since }, reopenedAt: null, stage: { in: ["FIRST_QC", "FINAL_QC", "PDI"] }, failQty: { gt: 0 } },
      include: { lot: { include: { item: true, demandLine: { include: { customer: true } } } } },
    }),
    db.lot.findMany({ where: { receivedAt: { gte: since }, returnSource: "CUSTOMER" }, include: { item: true, returnFor: { include: { customer: true, fgItem: true } } } }),
  ]);
  const fgLots = await db.lot.findMany({
    where: { id: { in: [...press.map((p) => p.booking.fgLotId), ...waiting.map((b) => b.fgLotId)].filter((x): x is string => !!x) } },
    include: { demandLine: { include: { customer: true } } },
  });
  const customerOf = new Map(fgLots.map((l) => [l.id, l.demandLine?.customer ?? null]));
  const regrindKg = new Map((await db.lot.findMany({ where: { id: { in: reports.map((r) => r.rejectLotId).filter((x): x is string => !!x) } }, select: { id: true, receivedQty: true } })).map((l) => [l.id, Number(l.receivedQty)]));

  const out: RejectEvent[] = [];
  for (const p of press) {
    const c = p.booking.fgLotId ? customerOf.get(p.booking.fgLotId) ?? null : null;
    out.push({
      at: p.createdAt, stage: "MOULDING", itemId: p.booking.bom.fgItemId, code: p.booking.bom.fgItem.code, name: p.booking.bom.fgItem.name, customerId: c?.id ?? null, customer: c?.name ?? null,
      parts: p.parts, kg: Number(p.weightKg), action: p.kind === "REGRIND" ? "REGRIND" : "SCRAP", ref: p.booking.bookingNumber, reason: p.note,
    });
  }
  for (const b of waiting) {
    const left = b.rejectParts - b.scrap.reduce((a, s) => a + s.parts, 0);
    if (left <= 0) continue;
    const c = b.fgLotId ? customerOf.get(b.fgLotId) ?? null : null;
    out.push({
      at: b.producedAt, stage: "MOULDING", itemId: b.bom.fgItemId, code: b.bom.fgItem.code, name: b.bom.fgItem.name, customerId: c?.id ?? null, customer: c?.name ?? null,
      parts: left, kg: null, action: "PENDING", ref: b.bookingNumber, reason: "Waiting for a regrind or scrap decision",
    });
  }
  for (const r of reports) {
    const c = r.lot.demandLine?.customer ?? null;
    // A report whose failed parts were split counts once for regrind and once for scrap.
    const split = ([["REGRIND", Number(r.regrindQty ?? 0)], ["SCRAP", Number(r.scrapQty ?? 0)]] as const).filter(([, parts]) => parts > 0);
    for (const [action, parts] of split) out.push({
      at: r.inspectedAt, stage: r.stage as EventStage, itemId: r.lot.itemId, code: r.lot.item.code, name: r.lot.item.name, customerId: c?.id ?? null, customer: c?.name ?? null,
      parts, kg: action === "REGRIND" && r.rejectLotId ? regrindKg.get(r.rejectLotId) ?? null : null, action, ref: r.reportNumber, reason: r.remarks,
    });
  }
  for (const l of returns) {
    const c = l.returnFor?.customer ?? null;
    out.push({
      at: l.receivedAt, stage: "CUSTOMER", itemId: l.returnFor?.fgItemId ?? l.itemId, code: l.returnFor?.fgItem.code ?? l.item.code, name: l.returnFor?.fgItem.name ?? l.item.name,
      customerId: c?.id ?? null, customer: c?.name ?? null, parts: null, kg: l.item.uom.toUpperCase().startsWith("KG") ? Number(l.receivedQty) : null,
      action: l.item.category === "REGRIND" ? "REGRIND" : "SCRAP", ref: l.reportRef ?? l.lotNumber, reason: l.returnReason,
    });
  }
  // Parts not made for a particular order still belong to a customer when only one customer orders them.
  const loose = [...new Set(out.filter((e) => !e.customerId).map((e) => e.itemId))];
  const orders = await db.demandLine.findMany({ where: { fgItemId: { in: loose } }, distinct: ["fgItemId", "customerId"], select: { fgItemId: true, customer: { select: { id: true, name: true } } } });
  const buyers = new Map<string, { id: string; name: string }[]>();
  for (const o of orders) buyers.set(o.fgItemId, [...(buyers.get(o.fgItemId) ?? []), o.customer]);
  for (const e of out) {
    const only = e.customerId ? undefined : buyers.get(e.itemId);
    if (only?.length === 1) { e.customerId = only[0].id; e.customer = only[0].name; }
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime());
}

// ───────── Product level: failures on the checks here ─────────

export interface ProductDefect {
  itemId: string; code: string; name: string; made: number; press: number; firstQc: number; finalQc: number; pdi: number; failed: number; failPct: number | null;
  regrindParts: number; scrapParts: number;
}

export async function productDefects(days = 90, db: Db = defaultDb): Promise<ProductDefect[]> {
  const since = new Date(Date.now() - days * DAY);
  const [events, made] = await Promise.all([
    rejectEvents(since, db),
    db.productionBooking.findMany({ where: { producedAt: { gte: since } }, select: { goodParts: true, rejectParts: true, bom: { select: { fgItem: { select: { id: true, code: true, name: true } } } } } }),
  ]);
  const by = new Map<string, ProductDefect>();
  const row = (id: string, code: string, name: string) => {
    let r = by.get(id);
    if (!r) { r = { itemId: id, code, name, made: 0, press: 0, firstQc: 0, finalQc: 0, pdi: 0, failed: 0, failPct: null, regrindParts: 0, scrapParts: 0 }; by.set(id, r); }
    return r;
  };
  for (const b of made) { const r = row(b.bom.fgItem.id, b.bom.fgItem.code, b.bom.fgItem.name); r.made += b.goodParts + b.rejectParts; r.press += b.rejectParts; }
  for (const e of events) {
    if (e.stage === "CUSTOMER" || e.parts === null) continue;
    const r = row(e.itemId, e.code, e.name);
    if (e.stage === "FIRST_QC") r.firstQc += e.parts;
    if (e.stage === "FINAL_QC") r.finalQc += e.parts;
    if (e.stage === "PDI") r.pdi += e.parts;
    if (e.action === "REGRIND") r.regrindParts += e.parts;
    if (e.action === "SCRAP") r.scrapParts += e.parts;
  }
  return [...by.values()]
    .map((r) => { const failed = r.press + r.firstQc + r.finalQc + r.pdi; return { ...r, failed, failPct: pct(failed, r.made) }; })
    .filter((r) => r.failed > 0 || r.made > 0)
    .sort((a, b) => (b.failPct ?? 0) - (a.failPct ?? 0) || b.failed - a.failed);
}

// ───────── Customer level: regrind and scrap behind each customer's parts ─────────

export interface CustomerDefect {
  customerId: string | null; customer: string; events: number; regrindParts: number; scrapParts: number; pendingParts: number; regrindKg: number; returns: number;
}

export async function customerDefects(days = 90, db: Db = defaultDb): Promise<CustomerDefect[]> {
  const events = await rejectEvents(new Date(Date.now() - days * DAY), db);
  const by = new Map<string, CustomerDefect>();
  for (const e of events) {
    const key = e.customerId ?? "none";
    const r = by.get(key) ?? { customerId: e.customerId, customer: e.customer ?? "No customer order", events: 0, regrindParts: 0, scrapParts: 0, pendingParts: 0, regrindKg: 0, returns: 0 };
    r.events++;
    if (e.stage === "CUSTOMER") r.returns++;
    if (e.action === "REGRIND") { r.regrindParts += e.parts ?? 0; r.regrindKg += e.kg ?? 0; }
    if (e.action === "SCRAP") r.scrapParts += e.parts ?? 0;
    if (e.action === "PENDING") r.pendingParts += e.parts ?? 0;
    by.set(key, r);
  }
  return [...by.values()].sort((a, b) => (b.regrindParts + b.scrapParts + b.pendingParts) - (a.regrindParts + a.scrapParts + a.pendingParts));
}
