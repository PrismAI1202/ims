import { mrSlips } from "./issue-desk";
import { storeTodos, type Todo } from "@/lib/store-todo";
import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { STORES, storeByKind, storeOfCategory, storeOfLocation, type StoreKind } from "@/lib/stores";
import { buildStoreKpis, materialBars, materialFor, poBars, shortOf, type BomIn, type NeedBar, type PoLineIn, type StoreKpi } from "@/lib/store-home";
import { qtyBetween } from "@/lib/machine-plan";
import { dayStart, plantDay } from "@/lib/plant-time";
import { toOrderCount } from "./buy-requests";
import { consumableRows } from "./consumables";
import { idleJobs } from "./parts-made";
import { runOf } from "./planning";
import { dockToReceive } from "./receiving";
import { stockByItem, supplyByItem } from "./stock";
import { openIssueSlips, stagingCounts, stagingTasks } from "./stores";

type Db = PrismaClient;
const DAY = 86_400_000;

/** The RM store (resin, masterbatch, additives, BOPs): what the two raw-material tiles count. */
const RM_CATEGORIES = new Set(STORES.find((s) => s.kind === "RM")!.categories);
/** RM, consumables and packaging: what the material card shows. */
const MATERIAL_CATEGORIES = new Set(STORES.filter((s) => s.kind === "RM" || s.kind === "CONSUMABLES" || s.kind === "PKG").flatMap((s) => s.categories));

export interface StoreHome {
  todos: Todo[]; // the work that waits, most urgent first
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
  const [stock, supply, fgBalances, needs, demand, requests, slips, staging, posToApprove, byStore, lateStaged, consumables, toOrder, openPos, staged, gate, askedFor, held] = await Promise.all([
    stockByItem(db),
    supplyByItem(db),
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: { in: ["STORAGE", "ASSEMBLY"] } }, lot: { item: { category: "FG" }, qcStatus: { in: ["APPROVED", "DEVIATED"] } } },
      select: { qty: true, location: { select: { type: true, rack: true, store: true } }, lot: { select: { itemId: true } } },
    }),
    planNeeds(db, now),
    db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { lte: end } },
      include: { customer: { select: { name: true } }, customerPo: { select: { poNumber: true } }, fgItem: { select: { code: true } } },
    }),
    mrSlips(db, now),
    openIssueSlips(db, now),
    stagingTasks(db),
    db.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }),
    stagingCounts(db),
    db.stockBalance.count({ where: { qty: { gt: 0 }, location: { type: "STAGING" }, lot: { receivedAt: { lt: new Date(now.getTime() - DAY) } } } }),
    consumableRows(db, now),
    toOrderCount(db),
    db.purchaseOrder.findMany({ where: { status: { in: ["APPROVED", "PARTIAL"] } }, orderBy: { createdAt: "asc" }, select: { id: true, poNumber: true, supplier: { select: { name: true } }, gateEntries: { where: { status: "OPEN" }, select: { id: true } }, lines: { select: { itemId: true, qty: true, receivedQty: true, expectedDate: true, item: { select: { code: true } } } } } }),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STAGING" } }, select: { lot: { select: { qcStatus: true, receivedAt: true, item: { select: { category: true } } } } } }),
    dockToReceive(db),
    db.buyRequestLine.findMany({ where: { status: "WAITING" }, distinct: ["itemId"], orderBy: { neededBy: "asc" }, select: { item: { select: { code: true } } } }),
    db.returnToVendor.count({ where: { sentAt: null } }),
  ]);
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
    todayNeed, wipPos: bars.posToRelease, slipsOut: slips.length, staging,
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
  const qcOf = new Map(stock.map((s) => [s.itemId, s.pendingQc]));
  const todos = storeTodos({
    now, gate, held, slipsOut: slips.length, posToApprove, toOrder: askedFor.map((l) => l.item.code), toRelease: bars.posToRelease,
    toCount: consumables.filter((c) => !c.countedToday).length, toRestock: consumables.filter((c) => c.order > 0).length,
    slips: requests.filter((r) => r.status !== "ISSUED").map((r) => ({
      id: r.id, number: r.number, machine: r.machine, job: r.job, startsAt: r.startsAt, waitedMin: r.waitedMin, supply: r.supply,
      lines: r.lines.filter((l) => l.issued < l.qty).map((l) => ({ itemId: l.itemId, code: l.code, uom: l.uom, left: Math.round((l.qty - l.issued) * 1000) / 1000, have: l.have, pendingQc: qcOf.get(l.itemId) ?? 0 })),
    })),
    pos: openPos.flatMap((p) => {
      const left = p.lines.filter((l) => Number(l.receivedQty) < Number(l.qty));
      const expected = left.flatMap((l) => (l.expectedDate ? [l.expectedDate.toISOString().slice(0, 10)] : [])).sort()[0] ?? null;
      return left.length ? [{ id: p.id, number: p.poNumber, supplier: p.supplier.name, expected, atDock: p.gateEntries.length > 0, items: left.map((l) => ({ itemId: l.itemId, code: l.item.code })) }] : [];
    }).sort((a, b) => (a.expected ?? "9").localeCompare(b.expected ?? "9")),
    staging: staged.map(({ lot }) => ({ category: lot.item.category, since: lot.receivedAt, state: lot.qcStatus === "PENDING_QC" ? "qc" : lot.qcStatus === "REJECTED" ? "rejected" : "store" })),
  });
  return { todos, kpis, cards: { fg: bars.fg, wip: bars.wip, rm }, posToApprove, toOrder, toCount: consumables.filter((c) => !c.countedToday).length, toRestock: consumables.filter((c) => c.order > 0).length, wipQty: [...wip.values()].reduce((a, b) => a + b, 0), totals };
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
  const idle = await idleJobs(slots, db, now);
  const endOfToday = dayStart(plantDay(now.getTime())) + DAY;
  const planned = new Map<string, number>();
  const todayNeed = new Map<string, number>(), weekNeed = new Map<string, number>();
  const forParts = new Map<string, Set<string>>();
  for (const s of slots) {
    const from = idle.has(s.id) ? s.startAt.getTime() : now.getTime(); // nobody started it: the parts it should have made are still to come
    const parts = qtyBetween(runOf(s), from, end.getTime());
    const partsToday = qtyBetween(runOf(s), from, endOfToday);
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
