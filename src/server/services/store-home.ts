import { requestsToIssue } from "./issue-desk";
import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { STORES, storeByKind, storeOfCategory, storeOfLocation, type StoreKind } from "@/lib/stores";
import { buildStoreKpis, materialBars, materialFor, poBars, shortOf, type BomIn, type NeedBar, type PoLineIn, type StoreKpi } from "@/lib/store-home";
import { qtyBetween } from "@/lib/machine-plan";
import { dayStart, plantDay } from "@/lib/plant-time";
import { toOrderCount } from "./buy-requests";
import { consumableRows } from "./consumables";
import { runOf } from "./planning";
import { stockByItem, supplyByItem } from "./stock";
import { openIssueSlips, stagingCounts, stagingTasks } from "./stores";

type Db = PrismaClient;
const DAY = 86_400_000;

/** The RM store (resin, masterbatch, additives, BOPs): what the two raw-material tiles count. */
const RM_CATEGORIES = new Set(STORES.find((s) => s.kind === "RM")!.categories);
/** RM, consumables and packaging: what the material card shows. */
const MATERIAL_CATEGORIES = new Set(STORES.filter((s) => s.kind === "RM" || s.kind === "CONSUMABLES" || s.kind === "PKG").flatMap((s) => s.categories));

export interface StoreHome {
  kpis: StoreKpi[];
  cards: { fg: NeedBar[]; wip: NeedBar[]; rm: NeedBar[] };
  posToApprove: number;
  toOrder: number; // items the planner asked for, not ordered yet
  toCount: number; toRestock: number; // consumables not counted today, and those to order
  wipQty: number;
  /** For the card headers and quick actions: POs due and short, materials short, lots to count and store. */
  totals: { posDue: number; fgShort: number; wipShort: number; rmNeeded: number; rmShort: { code: string; short: number; uom: string }[]; toStore: number };
}

/**
 * Everything on the store incharge's Home, from three sources: store stock, the BOMs, and the machine plan for the next 7 days
 * (with the customer POs it is for). Same rules as the screens the tiles open.
 */
export async function storeHome(db: Db = defaultDb, now = new Date()): Promise<StoreHome> {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(today.getTime() + 7 * DAY);
  const [stock, supply, fgBalances, needs, demand, oldestMr, slips, staging, posToApprove, byStore, lateStaged, consumables, toOrder] = await Promise.all([
    stockByItem(db),
    supplyByItem(db),
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: { in: ["STORAGE", "ASSEMBLY"] } }, lot: { item: { category: "FG" }, qcStatus: { in: ["APPROVED", "DEVIATED"] } } },
      select: { qty: true, location: { select: { type: true, rack: true, store: true } }, lot: { select: { itemId: true } } },
    }),
    planNeeds(db, now),
    db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { lt: end } },
      include: { customer: { select: { name: true } }, customerPo: { select: { poNumber: true } }, fgItem: { select: { code: true } } },
    }),
    requestsToIssue(db),
    openIssueSlips(db, now),
    stagingTasks(db),
    db.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }),
    stagingCounts(db),
    db.stockBalance.count({ where: { qty: { gt: 0 }, location: { type: "STAGING" }, lot: { receivedAt: { lt: new Date(now.getTime() - DAY) } } } }),
    consumableRows(db, now),
    toOrderCount(db),
  ]);
  const mrToIssue = oldestMr.length;
  const { planned, todayNeed, weekNeed, forParts } = needs;

  // Finished parts by store: WIP (moulded, after first QC) and FG (moved for dispatch).
  const fg = new Map<string, number>(), wip = new Map<string, number>(), assembly = new Map<string, number>();
  for (const b of fgBalances) {
    const m = b.location.type === "ASSEMBLY" ? assembly : storeOfLocation(b.location) === "WIP" ? wip : fg;
    m.set(b.lot.itemId, (m.get(b.lot.itemId) ?? 0) + Number(b.qty));
  }

  // Customer PO weeks still to ship in the next 7 days (overdue too), grouped by their PO.
  const lines: PoLineIn[] = demand.filter((d) => d.qty > d.shippedQty).map((d) => ({
    poKey: d.customerPoId ?? `${d.customerId}:${d.customerRef ?? d.id}`,
    poLabel: d.customerPo?.poNumber ?? d.customerRef ?? `${d.type === "SPOT" ? "Spot" : "Order"} ${d.fgItem.code}`,
    customer: d.customer.name, partId: d.fgItemId, partCode: d.fgItem.code, due: d.dueDate, toShip: d.qty - d.shippedQty,
  }));
  const bars = poBars(lines, { fg, wip, assembly, planned });

  const materials = stock.filter((r) => MATERIAL_CATEGORIES.has(r.category));
  const rm = materialBars(materials.map((r) => ({
    itemId: r.itemId, code: r.code, name: r.name, uom: r.uom, onHand: r.onHand,
    onOrder: supply.get(r.itemId)?.openPoQty ?? 0, need: weekNeed.get(r.itemId) ?? 0, forParts: [...(forParts.get(r.itemId) ?? [])],
  })));

  // Lines still out on issue slips, by the store they go back to (RM, PKG ...).
  const out = new Map<StoreKind, number>();
  for (const sl of slips) for (const l of sl.lines) if (l.out > 1e-9) { const k = storeOfCategory(l.category); out.set(k, (out.get(k) ?? 0) + 1); }
  const kpis = buildStoreKpis({
    rm: materials.filter((r) => RM_CATEGORIES.has(r.category)).map((r) => ({ itemId: r.itemId, uom: r.uom, onHand: r.onHand, minStock: r.minStock, reorderPoint: r.reorderPoint })),
    todayNeed, wipPos: bars.posToRelease, mrToIssue, slipsOut: slips.length, staging,
    mrOldestMin: oldestMr[0] ? Math.max(0, Math.round((now.getTime() - oldestMr[0].getTime()) / 60_000)) : undefined,
    slipsOutBy: [...out.entries()].map(([k, n]) => ({ label: storeByKind(k).label, n })),
    stagingBy: STORES.map((st) => ({ key: st.key, label: st.label, n: byStore[st.kind] })), stagingLate: lateStaged,
  });
  // Every material the week's plan needs, for the "N needed · M short" header and the flag to the planner.
  const allRm = materialBars(materials.map((r) => ({
    itemId: r.itemId, code: r.code, name: r.name, uom: r.uom, onHand: r.onHand,
    onOrder: supply.get(r.itemId)?.openPoQty ?? 0, need: weekNeed.get(r.itemId) ?? 0, forParts: [],
  })), Infinity);
  const totals = {
    posDue: bars.due, fgShort: bars.fgShort, wipShort: bars.wipShort, rmNeeded: allRm.length, toStore: staging.store,
    rmShort: allRm.filter((b) => shortOf(b) > 0).map((b) => ({ code: b.label, short: shortOf(b), uom: b.uom })),
  };
  return { kpis, cards: { fg: bars.fg, wip: bars.wip, rm }, posToApprove, toOrder, toCount: consumables.filter((c) => !c.countedToday).length, toRestock: consumables.filter((c) => c.order > 0).length, wipQty: [...wip.values()].reduce((a, b) => a + b, 0), totals };
}

export interface PlanNeeds {
  planned: Map<string, number>; // parts the machine plan makes in the next 7 days, by part
  todayNeed: Map<string, number>; weekNeed: Map<string, number>; // material the plan takes today / over 7 days, by item
  forParts: Map<string, Set<string>>; // the parts each material is for
}

/** What the machine plan for the next 7 days makes, and what it takes from stores (by the BOMs), today and over the week. */
export async function planNeeds(db: Db = defaultDb, now = new Date()): Promise<PlanNeeds> {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(today.getTime() + 7 * DAY);
  const [boms, slots] = await Promise.all([
    db.bom.findMany({ include: { mould: true, lines: true, fgItem: { select: { code: true } } } }),
    // Runs on the machine plan that overlap the next 7 days; only the part of a run inside the window counts.
    db.planSlot.findMany({ where: { kind: "JOB", fgItemId: { not: null }, endAt: { gt: now }, startAt: { lt: end } } }),
  ]);
  const bomOf = new Map(boms.map((b) => [b.fgItemId, b]));
  const asBom = (b: (typeof boms)[number]): BomIn => ({
    cavities: b.mould.cavities, partWeightG: Number(b.partWeightG), runnerWeightG: Number(b.mould.runnerWeightG ?? 0),
    lines: b.lines.map((l) => ({ itemId: l.itemId, kind: l.kind, pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart) })),
  });
  const endOfToday = dayStart(plantDay(now.getTime())) + DAY;
  const planned = new Map<string, number>();
  const todayNeed = new Map<string, number>(), weekNeed = new Map<string, number>();
  const forParts = new Map<string, Set<string>>();
  for (const s of slots) {
    const parts = qtyBetween(runOf(s), now.getTime(), end.getTime());
    const partsToday = qtyBetween(runOf(s), now.getTime(), endOfToday);
    if (!s.fgItemId || parts <= 0) continue;
    planned.set(s.fgItemId, (planned.get(s.fgItemId) ?? 0) + parts);
    const bom = bomOf.get(s.fgItemId);
    if (!bom) continue;
    for (const [itemId, q] of materialFor(asBom(bom), parts)) {
      weekNeed.set(itemId, (weekNeed.get(itemId) ?? 0) + q);
      if (partsToday > 0) todayNeed.set(itemId, (todayNeed.get(itemId) ?? 0) + (q * partsToday) / parts);
      (forParts.get(itemId) ?? forParts.set(itemId, new Set()).get(itemId)!).add(bom.fgItem.code);
    }
  }
  return { planned, todayNeed, weekNeed, forParts };
}
