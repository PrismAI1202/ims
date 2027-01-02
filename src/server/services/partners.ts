import { missingDetails } from "@/lib/partner-gaps";
import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { completionDates, daysTaken, isoDay, onTimeRate, usualDays, type LineTiming, type OnTime, type Usual } from "@/lib/partner-stats";
import { remainingQty } from "./demand";
import { applyDuePrices, sellingPrices, sellKey } from "./prices";

type Db = PrismaClient;
const DAY = 86_400_000;
const YEAR = 365 * DAY;

// What the Customers & suppliers screen shows. Read only.
//  - "Usual" delivery days look at the last 12 months, so a short period filter does not leave one delivery to judge by.
//  - Everything else with a number of days in its name follows the period the user picked.
//  - An order counts from the day it was sent to the supplier; if that was not recorded, from its approval, or from when it was raised.

export interface Contact { contactName: string | null; phone: string | null; email: string | null; address: string | null; gstin: string | null }
const startOf = (days: number, now: Date) => new Date(now.getTime() - days * DAY);
const todayOf = (now: Date) => new Date(`${isoDay(now)}T00:00:00.000Z`);
const isOpen = (s: string) => s === "APPROVED" || s === "PARTIAL";

/** How many active suppliers and customers still have details missing, each counted once. */
export async function partnersToComplete(db: Db = defaultDb) {
  const [suppliers, customers] = await Promise.all([db.supplier.findMany({ where: { active: true }, include: { _count: { select: { prices: true } } } }), db.customer.findMany({ where: { active: true } })]);
  return { suppliers: suppliers.filter((s) => missingDetails({ ...s, items: s._count.prices }).length > 0).length, customers: customers.filter((c) => missingDetails(c).length > 0).length };
}

// ───────── Suppliers ─────────

interface BuyLine extends LineTiming {
  itemId: string; code: string; name: string; uom: string; category: string; supplierId: string; poId: string; poNumber: string; status: string; raisedAt: Date;
  qty: number; received: number; price: number; toCome: number; late: boolean;
}

async function buyLines(db: Db, supplierId: string | undefined, now: Date): Promise<BuyLine[]> {
  const lines = await db.purchaseOrderLine.findMany({
    where: { po: { supplierId, status: { in: ["APPROVED", "PARTIAL", "CLOSED"] } } },
    select: {
      itemId: true, qty: true, receivedQty: true, price: true, expectedDate: true, item: { select: { code: true, name: true, uom: true, category: true } },
      po: { select: { id: true, poNumber: true, supplierId: true, status: true, createdAt: true, decidedAt: true, sentAt: true } },
      grnLines: { select: { grn: { select: { createdAt: true } } } },
    },
  });
  const today = todayOf(now);
  return lines.map((l) => {
    const qty = Number(l.qty), received = Number(l.receivedQty), open = isOpen(l.po.status) && received < qty;
    const last = l.grnLines.reduce<Date | null>((a, g) => (!a || g.grn.createdAt > a ? g.grn.createdAt : a), null);
    return {
      itemId: l.itemId, code: l.item.code, name: l.item.name, uom: l.item.uom, category: l.item.category, supplierId: l.po.supplierId, poId: l.po.id, poNumber: l.po.poNumber, status: l.po.status,
      raisedAt: l.po.createdAt, orderedAt: l.po.sentAt ?? l.po.decidedAt ?? l.po.createdAt, due: l.expectedDate, completedAt: open ? null : last,
      qty, received, price: Number(l.price), toCome: open ? qty - received : 0, late: open && !!l.expectedDate && l.expectedDate < today,
    };
  });
}
/** A PO closed by hand with nothing received was called off: it says nothing about how fast the supplier is. */
const judged = (lines: BuyLine[]) => lines.filter((l) => l.completedAt || l.toCome > 0);
const lastYear = (lines: BuyLine[], now: Date) => lines.filter((l) => l.orderedAt.getTime() >= now.getTime() - YEAR);
const distinct = <T>(xs: T[]) => new Set(xs).size;

export interface SupplierRow {
  missing: string[]; // details still to fill in (lib/partner-gaps.ts)
  id: string; code: string; name: string; active: boolean; phone: string | null; contactName: string | null;
  items: string[]; agreedDays: number; usual: Usual; onTime: OnTime; orderedPos: number; orderedValue: number; openPos: number; latePos: number; everOrdered: boolean;
}

export async function supplierRows(days: number, db: Db = defaultDb, now = new Date()): Promise<SupplierRow[]> {
  const [suppliers, all] = await Promise.all([
    db.supplier.findMany({ orderBy: { code: "asc" }, include: { prices: { select: { item: { select: { code: true } } }, orderBy: { item: { code: "asc" } } } } }),
    buyLines(db, undefined, now),
  ]);
  const by = Map.groupBy(all, (l) => l.supplierId), from = startOf(days, now);
  return suppliers.map((s) => {
    const lines = by.get(s.id) ?? [], recent = lines.filter((l) => l.raisedAt >= from);
    return {
      id: s.id, code: s.code, name: s.name, active: s.active, phone: s.phone, contactName: s.contactName, items: s.prices.map((p) => p.item.code), agreedDays: s.leadTimeDays, missing: missingDetails({ ...s, items: s.prices.length }),
      usual: usualDays(lastYear(lines, now)), onTime: onTimeRate(judged(lines), from, now),
      orderedPos: distinct(recent.map((l) => l.poId)), orderedValue: recent.reduce((a, l) => a + l.qty * l.price, 0),
      openPos: distinct(lines.filter((l) => l.toCome > 0).map((l) => l.poId)), latePos: distinct(lines.filter((l) => l.late).map((l) => l.poId)), everOrdered: lines.length > 0,
    };
  });
}

export interface SupplierItem {
  itemId: string; code: string; name: string; uom: string; category: string; price: number; priceSince: string | null; waiting: number | null;
  usual: Usual; last: { days: number; on: string } | null; orderedQty: number; orderedPos: number; toCome: number; nextDue: string | null; late: boolean;
}
export interface Coming { poId: string; poNumber: string; due: string | null; daysLate: number; lines: { code: string; toCome: number; uom: string }[] }
export interface SupplierPage {
  supplier: Contact & { id: string; code: string; name: string; active: boolean; leadTimeDays: number };
  usual: Usual; onTime: OnTime; ordered: { pos: number; value: number }; received: { deliveries: number; value: number };
  rejected: { lots: number; of: number; returns: number; returnValue: number }; items: SupplierItem[]; coming: Coming[];
  orders: { id: string; poNumber: string; status: string; raised: string; due: string | null; what: string; meta: string }[];
}

export async function supplierPage(id: string, days: number, db: Db = defaultDb, now = new Date()): Promise<SupplierPage | null> {
  await applyDuePrices(db, now);
  const s = await db.supplier.findUnique({ where: { id } });
  if (!s) return null;
  const from = startOf(days, now);
  const [lines, prices, waiting, changed, lots, returns, pos] = await Promise.all([
    buyLines(db, id, now),
    db.priceMaster.findMany({ where: { supplierId: id }, include: { item: true }, orderBy: { item: { code: "asc" } } }),
    db.priceChange.findMany({ where: { side: "BUY", supplierId: id, status: "PENDING" }, select: { itemId: true, newPrice: true } }),
    // Only a change someone asked for: the opening row says when the history began, not when the price did.
    db.priceChange.findMany({ where: { side: "BUY", supplierId: id, status: "APPROVED", appliedAt: { not: null }, requestedById: { not: null } }, orderBy: { effectiveFrom: "asc" }, select: { itemId: true, effectiveFrom: true } }),
    db.lot.findMany({
      where: { receivedAt: { gte: from }, parentLotId: null, OR: [{ grnLine: { poLine: { po: { supplierId: id } } } }, { gateLine: { poLine: { po: { supplierId: id } } } }] },
      select: { receivedQty: true, qcStatus: true, grnLine: { select: { grnId: true, poLine: { select: { price: true } } } } },
    }),
    db.returnToVendor.findMany({ where: { supplierId: id, createdAt: { gte: from } }, select: { qty: true, unitPrice: true } }),
    db.purchaseOrder.findMany({ where: { supplierId: id }, orderBy: { createdAt: "desc" }, include: { lines: { include: { item: { select: { name: true, uom: true } } } } } }),
  ]);
  const asked = new Map(waiting.map((w) => [w.itemId, Number(w.newPrice)]));
  const since = new Map(changed.map((c) => [c.itemId, isoDay(c.effectiveFrom)]));
  const byItem = Map.groupBy(lines, (l) => l.itemId);

  const items = prices.map((p): SupplierItem => {
    const mine = byItem.get(p.itemId) ?? [], recent = mine.filter((l) => l.raisedAt >= from), open = mine.filter((l) => l.toCome > 0);
    const last = mine.filter((l) => l.completedAt).sort((a, b) => b.completedAt!.getTime() - a.completedAt!.getTime())[0];
    return {
      itemId: p.itemId, code: p.item.code, name: p.item.name, uom: p.item.uom, category: p.item.category, price: Number(p.price), priceSince: since.get(p.itemId) ?? null, waiting: asked.get(p.itemId) ?? null,
      usual: usualDays(lastYear(mine, now)), last: last ? { days: daysTaken(last)!, on: isoDay(last.completedAt!) } : null,
      orderedQty: recent.reduce((a, l) => a + l.qty, 0), orderedPos: distinct(recent.map((l) => l.poId)), toCome: open.reduce((a, l) => a + l.toCome, 0),
      nextDue: open.flatMap((l) => (l.due ? [isoDay(l.due)] : [])).sort()[0] ?? null, late: open.some((l) => l.late),
    };
  });

  const today = todayOf(now).getTime();
  const coming = [...Map.groupBy(lines.filter((l) => l.toCome > 0), (l) => l.poId).values()].map((ls): Coming => {
    const due = ls.flatMap((l) => (l.due ? [isoDay(l.due)] : [])).sort()[0] ?? null;
    return { poId: ls[0].poId, poNumber: ls[0].poNumber, due, daysLate: due ? Math.max(0, Math.round((today - Date.parse(`${due}T00:00:00Z`)) / DAY)) : 0, lines: ls.map((l) => ({ code: l.code, toCome: l.toCome, uom: l.uom })) };
  }).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));

  const recent = lines.filter((l) => l.raisedAt >= from);
  return {
    supplier: s, usual: usualDays(lastYear(lines, now)), onTime: onTimeRate(judged(lines), from, now),
    ordered: { pos: distinct(recent.map((l) => l.poId)), value: recent.reduce((a, l) => a + l.qty * l.price, 0) },
    received: { deliveries: distinct(lots.flatMap((l) => (l.grnLine ? [l.grnLine.grnId] : []))), value: lots.reduce((a, l) => a + Number(l.receivedQty) * Number(l.grnLine?.poLine.price ?? 0), 0) },
    rejected: { lots: lots.filter((l) => l.qcStatus === "REJECTED").length, of: lots.filter((l) => l.qcStatus !== "PENDING_QC").length, returns: returns.length, returnValue: returns.reduce((a, r) => a + Number(r.qty) * Number(r.unitPrice), 0) },
    items, coming,
    orders: pos.map((p) => {
      const dues = p.lines.flatMap((l) => (l.expectedDate ? [l.expectedDate.toISOString()] : [])).sort();
      return {
        id: p.id, poNumber: p.poNumber, status: p.status, raised: p.createdAt.toISOString(), due: dues.at(-1) ?? null, what: p.lines.map((l) => l.item.name).join(", "),
        meta: p.lines.map((l) => `${Number(l.qty).toLocaleString("en-IN")} ${l.item.uom}`).join(" + "),
      };
    }),
  };
}

// ───────── Customers ─────────

const ORDERS = { type: { in: ["FIRM", "SPOT"] as ("FIRM" | "SPOT")[] } }; // a forecast is not an order

async function sellSide(db: Db, customerId?: string) {
  const [lines, shipped] = await Promise.all([
    db.demandLine.findMany({ where: { ...ORDERS, customerId }, select: { id: true, customerId: true, fgItemId: true, dueDate: true, createdAt: true, qty: true, shippedQty: true } }),
    db.dispatchLine.findMany({
      where: { dispatch: { customerId, status: "DISPATCHED", dispatchedAt: { not: null } } },
      select: { itemId: true, qty: true, unitPrice: true, dispatch: { select: { id: true, dcNumber: true, customerId: true, dispatchedAt: true } } },
    }),
  ]);
  return { lines, shipped: shipped.map((s) => ({ itemId: s.itemId, qty: s.qty, value: s.qty * Number(s.unitPrice ?? 0), customerId: s.dispatch.customerId, at: s.dispatch.dispatchedAt!, dispatchId: s.dispatch.id, dcNumber: s.dispatch.dcNumber })) };
}
type SellSide = Awaited<ReturnType<typeof sellSide>>;

function customerOnTime(side: SellSide, from: Date, now: Date): OnTime {
  const shipments = Map.groupBy(side.shipped, (s) => s.itemId), timing: LineTiming[] = [];
  for (const [itemId, lines] of Map.groupBy(side.lines, (l) => l.fgItemId)) {
    const done = completionDates(lines.map((l) => ({ id: l.id, due: l.dueDate, createdAt: l.createdAt, qty: l.qty, shipped: l.shippedQty })), shipments.get(itemId) ?? []);
    for (const l of lines) {
      const completedAt = done.get(l.id) ?? null;
      if (!completedAt && l.shippedQty >= l.qty) continue; // shipped, but no shipment says when: not judged
      timing.push({ orderedAt: l.createdAt, due: l.dueDate, completedAt });
    }
  }
  return onTimeRate(timing, from, now);
}

export interface CustomerRow {
  missing: string[];
  id: string; code: string; name: string; active: boolean; automotive: boolean; phone: string | null; contactName: string | null;
  toShip: number; overdueQty: number; overdueLines: number; nextDue: string | null; shippedQty: number; shippedValue: number; trips: number; onTime: OnTime; everOrdered: boolean;
}

function totals(side: SellSide, from: Date, now: Date) {
  const today = todayOf(now), open = side.lines.filter((l) => remainingQty(l) > 0), late = open.filter((l) => l.dueDate < today), sent = side.shipped.filter((s) => s.at >= from);
  const sum = (ls: { qty: number; shippedQty: number }[]) => ls.reduce((a, l) => a + remainingQty(l), 0);
  return {
    toShip: sum(open), overdueQty: sum(late), overdueLines: late.length, nextDue: open.filter((l) => l.dueDate >= today).map((l) => isoDay(l.dueDate)).sort()[0] ?? null,
    shippedQty: sent.reduce((a, s) => a + s.qty, 0), shippedValue: sent.reduce((a, s) => a + s.value, 0), trips: distinct(sent.map((s) => s.dispatchId)),
    onTime: customerOnTime(side, from, now), everOrdered: side.lines.length > 0 || side.shipped.length > 0,
  };
}

export async function customerRows(days: number, db: Db = defaultDb, now = new Date()): Promise<CustomerRow[]> {
  const [customers, side] = await Promise.all([db.customer.findMany({ orderBy: { code: "asc" } }), sellSide(db)]);
  const lines = Map.groupBy(side.lines, (l) => l.customerId), shipped = Map.groupBy(side.shipped, (s) => s.customerId), from = startOf(days, now);
  return customers.map((c) => ({
    id: c.id, code: c.code, name: c.name, active: c.active, automotive: c.segment === "AUTOMOTIVE", phone: c.phone, contactName: c.contactName, missing: missingDetails(c),
    ...totals({ lines: lines.get(c.id) ?? [], shipped: shipped.get(c.id) ?? [] }, from, now),
  }));
}

export interface CustomerPart {
  itemId: string; code: string; name: string; price: number | null; ownPrice: boolean; waiting: number | null;
  orderedQty: number; shippedQty: number; toShip: number; overdueQty: number; nextDue: string | null; last: { qty: number; on: string; dcNumber: string } | null; ready: number;
}
export type CustomerPage = ReturnType<typeof totals> & {
  customer: Contact & { id: string; code: string; name: string; active: boolean; segment: string; labelFormat: string; pdirRequired: boolean };
  crates: { code: string; qty: number }[]; parts: CustomerPart[];
  dispatches: { id: string; dcNumber: string; status: string; at: string; what: string; qty: number }[];
};

export async function customerPage(id: string, days: number, db: Db = defaultDb, now = new Date()): Promise<CustomerPage | null> {
  const c = await db.customer.findUnique({ where: { id } });
  if (!c) return null;
  const from = startOf(days, now), today = todayOf(now);
  const [side, waiting, boxes, crates, dispatches] = await Promise.all([
    sellSide(db, id),
    db.priceChange.findMany({ where: { side: "SELL", status: "PENDING", OR: [{ customerId: id }, { customerId: null }] }, orderBy: { customerId: "asc" }, select: { itemId: true, customerId: true, newPrice: true } }),
    // Packed for this customer and cleared by final inspection: what could go on a truck now.
    db.fgBox.findMany({ where: { customerId: id, status: "IN_STOCK", lot: { pdiStatus: { notIn: ["PENDING", "HOLD"] } } }, select: { qty: true, lot: { select: { itemId: true } } } }),
    db.returnableLedger.findMany({ where: { customerId: id }, select: { move: true, qty: true, item: { select: { code: true } } } }),
    db.dispatch.findMany({ where: { customerId: id }, orderBy: { createdAt: "desc" }, include: { lines: { include: { item: { select: { name: true } } } } } }),
  ]);
  const itemIds = [...new Set([...side.lines.map((l) => l.fgItemId), ...side.shipped.map((s) => s.itemId), ...boxes.map((b) => b.lot.itemId)])];
  const [items, prices] = await Promise.all([
    db.item.findMany({ where: { id: { in: itemIds } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
    sellingPrices(itemIds.map((itemId) => ({ customerId: id, itemId })), db, now),
  ]);
  const lines = Map.groupBy(side.lines, (l) => l.fgItemId), shipped = Map.groupBy(side.shipped, (s) => s.itemId);
  const asked = new Map<string, number>();
  for (const own of [false, true]) for (const w of waiting) if (!!w.customerId === own) asked.set(w.itemId, Number(w.newPrice)); // the customer's own request wins over a standard one
  const ready = new Map<string, number>();
  for (const b of boxes) ready.set(b.lot.itemId, (ready.get(b.lot.itemId) ?? 0) + b.qty);
  const held = new Map<string, number>();
  for (const r of crates) held.set(r.item.code, (held.get(r.item.code) ?? 0) + (r.move === "ISSUED" ? r.qty : -r.qty));

  const parts = items.map((i): CustomerPart => {
    const mine = lines.get(i.id) ?? [], sent = shipped.get(i.id) ?? [], open = mine.filter((l) => remainingQty(l) > 0), price = prices.get(sellKey(id, i.id));
    const last = [...sent].sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    const left = (ls: typeof open) => ls.reduce((a, l) => a + remainingQty(l), 0);
    return {
      itemId: i.id, code: i.code, name: i.name, price: price?.price ?? null, ownPrice: price?.own ?? false, waiting: asked.get(i.id) ?? null,
      orderedQty: mine.filter((l) => l.dueDate >= from && l.dueDate < new Date(today.getTime() + DAY)).reduce((a, l) => a + l.qty, 0),
      shippedQty: sent.filter((s) => s.at >= from).reduce((a, s) => a + s.qty, 0), toShip: left(open), overdueQty: left(open.filter((l) => l.dueDate < today)),
      nextDue: open.filter((l) => l.dueDate >= today).map((l) => isoDay(l.dueDate)).sort()[0] ?? null, last: last ? { qty: last.qty, on: isoDay(last.at), dcNumber: last.dcNumber } : null, ready: ready.get(i.id) ?? 0,
    };
  });
  return {
    customer: c, ...totals(side, from, now), crates: [...held].filter(([, q]) => q > 0).map(([code, qty]) => ({ code, qty })).sort((a, b) => b.qty - a.qty), parts,
    dispatches: dispatches.map((d) => ({ id: d.id, dcNumber: d.dcNumber, status: d.status, at: (d.dispatchedAt ?? d.createdAt).toISOString(), what: d.lines.map((l) => l.item.name).join(", ") || "Dispatch", qty: d.lines.reduce((a, l) => a + l.qty, 0) })),
  };
}
