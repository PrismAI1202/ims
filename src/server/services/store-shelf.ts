import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { SHELF_DAYS, type Delivery, type ShelfItem } from "@/lib/store-shelf";
import type { WhyUse } from "@/lib/mrp-why";
import { basePo } from "@/lib/po-key";
import { storeOfCategory, storeOfLocation, STORES, type StoreKind } from "@/lib/stores";
import { remainingQty } from "./demand";
import { planMrp } from "./mrp";
import { stockByItem } from "./stock";
import { planNeeds } from "./store-home";
import { storeHoldings } from "./stores";

type Db = PrismaClient;
const DAY = 86_400_000;
const iso = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

export interface Shelf { items: ShelfItem[]; staging: number; toStore: number }

/** Every store: its items against what orders need, and how many lots wait in staging (`toStore`: passed by QA, so the store can act). Read only. */
export async function storeShelves(db: Db = defaultDb, now = new Date()): Promise<Record<StoreKind, Shelf>> {
  const end = new Date(new Date(now.toISOString().slice(0, 10)).getTime() + SHELF_DAYS * DAY);
  const [stock, balances, plan, needs, poLines, demand] = await Promise.all([
    stockByItem(db),
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: { in: ["STORAGE", "STAGING"] } } }, orderBy: { lot: { receivedAt: "asc" } },
      select: { qty: true, location: true, lot: { select: { itemId: true, lotNumber: true, qcStatus: true, pdiStatus: true, item: { select: { category: true } } } } },
    }),
    planMrp({ horizonDays: SHELF_DAYS, scrapPct: 2, today: now }, db),
    planNeeds(db, now),
    db.purchaseOrderLine.findMany({ where: { po: { status: { in: ["APPROVED", "PARTIAL"] } } }, include: { po: { include: { supplier: { select: { name: true } } } } } }),
    db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { lte: end } }, orderBy: { dueDate: "asc" },
      include: { customer: { select: { name: true } }, customerPo: { select: { poNumber: true } } },
    }),
  ]);

  const coming = new Map<string, Delivery[]>();
  for (const l of poLines) {
    const qty = Number(l.qty) - Number(l.receivedQty);
    if (qty > 0) push(coming, l.itemId, { poNumber: l.po.poNumber, supplier: l.po.supplier.name, qty, due: iso(l.expectedDate) });
  }
  for (const l of coming.values()) l.sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"));

  const nameOf = new Map(stock.map((s) => [s.itemId, s]));
  const orders = new Map<string, Map<string, WhyUse>>();
  for (const d of demand) {
    const qty = remainingQty(d), part = nameOf.get(d.fgItemId);
    if (qty <= 0 || !part) continue;
    const po = basePo(d.customerPo?.poNumber ?? d.customerRef ?? null), key = `${d.customer.name}|${po ?? ""}`;
    const by = orders.get(d.fgItemId) ?? orders.set(d.fgItemId, new Map()).get(d.fgItemId)!, u = by.get(key);
    if (u) { u.qty += qty; u.parts += qty; }
    else by.set(key, { code: part.code, name: part.name, customer: d.customer.name, po, kind: "order", due: iso(d.dueDate), parts: qty, qty });
  }

  // What sits where. Staging belongs to no store: a lot there counts in the store its item goes to.
  type Held = { qty: number; pdi: number; bins: Set<string>; lots: Set<string> };
  const held = new Map<string, Held>(), staged = new Map<string, number>();
  const out = Object.fromEntries(STORES.map((s) => [s.kind, { items: [], staging: 0, toStore: 0 }])) as unknown as Record<StoreKind, Shelf>;
  for (const b of balances) {
    const q = Number(b.qty), ok = b.lot.qcStatus === "APPROVED" || b.lot.qcStatus === "DEVIATED";
    const kind = storeOfLocation(b.location) ?? storeOfCategory(b.lot.item.category);
    const key = `${kind}|${b.lot.itemId}`, h = held.get(key) ?? held.set(key, { qty: 0, pdi: 0, bins: new Set(), lots: new Set() }).get(key)!;
    h.lots.add(b.lot.lotNumber);
    if (b.location.type === "STAGING") {
      out[kind].staging++;
      if (ok) { out[kind].toStore++; staged.set(b.lot.itemId, (staged.get(b.lot.itemId) ?? 0) + q); }
      continue;
    }
    h.qty += q;
    h.bins.add(b.location.code);
    if (b.lot.pdiStatus === "PENDING" || b.lot.pdiStatus === "HOLD") h.pdi += q;
  }

  const planOf = new Map(plan.rows.map((r) => [r.itemId, r]));
  for (const s of stock) {
    const row = planOf.get(s.itemId), deliveries = coming.get(s.itemId) ?? [];
    const make = (kind: StoreKind, over: Partial<ShelfItem>) => {
      const h = held.get(`${kind}|${s.itemId}`);
      out[kind].items.push({
        itemId: s.itemId, code: s.code, name: s.name, category: s.category, uom: s.uom, have: s.onHand, staged: staged.get(s.itemId) ?? 0, atQc: s.pendingQc, pdi: 0,
        min: s.minStock, rop: s.reorderPoint, max: s.maxStock, level: s.status, need: row?.gross ?? 0, today: needs.todayNeed.get(s.itemId) ?? 0,
        order: deliveries.reduce((a, d) => a + d.qty, 0), deliveries, other: 0, why: row?.why ?? [],
        bins: [...(h?.bins ?? [])].sort(), lots: [...(h?.lots ?? [])], ...over,
      });
    };
    if (s.category !== "FG") { make(storeOfCategory(s.category), {}); continue; }
    // A part shows in the store that holds it. Both stores are judged against the same customer orders.
    const why = [...(orders.get(s.itemId)?.values() ?? [])], need = why.reduce((a, u) => a + u.qty, 0);
    const wip = held.get(`WIP|${s.itemId}`), fg = held.get(`FG|${s.itemId}`);
    const part = { need, why, today: 0, order: 0, deliveries: [], atQc: 0, staged: 0 };
    if (wip?.qty) make("WIP", { ...part, have: wip.qty, pdi: wip.pdi, other: fg?.qty ?? 0 });
    if (fg?.qty) make("FG", { ...part, have: fg.qty, pdi: fg.pdi, other: wip?.qty ?? 0 });
  }
  return out;
}

export interface ShelfLot {
  lotNumber: string; qty: number; bins: string[]; received: string; qc: string; from: string | null; make: string | null;
  reason: string | null; report: string | null; pod: string | null; madeFor: { text: string; q: string } | null; source: string | null;
}
export interface ShelfMove { id: string; at: string; type: string; lot: string; bin: string; qty: number }

/** The item panel: its lots in this store's bins, oldest first, and the last movements in and out of them. */
export async function shelfItemDetail(kind: StoreKind, itemId: string, db: Db = defaultDb): Promise<{ lots: ShelfLot[]; moves: ShelfMove[] }> {
  const bins = (await db.location.findMany({ where: { type: "STORAGE" } })).filter((l) => storeOfLocation(l) === kind).map((l) => l.id);
  const [held, moves] = await Promise.all([
    storeHoldings(kind, db, itemId),
    db.stockTransaction.findMany({ where: { locationId: { in: bins }, lot: { itemId } }, orderBy: { createdAt: "desc" }, take: 20, include: { lot: { select: { lotNumber: true } }, location: { select: { code: true } } } }),
  ]);
  return {
    lots: (held[0]?.lots ?? []).map((l) => ({
      lotNumber: l.lotNumber, qty: l.qty, bins: l.bins, received: iso(l.receivedAt)!, qc: l.qc, from: l.supplier, make: l.make,
      source: l.returnSource, reason: l.returnReason, report: l.reportRef, pod: l.podRef,
      madeFor: l.returnFor ? { text: `${l.returnFor.type === "FORECAST" ? "Forecast" : "PO"} ${l.returnFor.ref}, ${l.returnFor.customer}, part ${l.returnFor.part}, due ${l.returnFor.due}`, q: l.returnFor.q } : null,
    })),
    moves: moves.map((m) => ({ id: m.id, at: m.createdAt.toISOString(), type: m.type, lot: m.lot.lotNumber, bin: m.location?.code ?? "", qty: Number(m.qty) })),
  };
}
