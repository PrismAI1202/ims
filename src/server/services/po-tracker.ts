import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { completionDates } from "@/lib/partner-stats";
import { allocatePart, deliveryState, poStatus, type DeliveryState, type LineProgress, type PartPools, type PoState, type StagePools } from "@/lib/po-progress";
import { storeOfLocation } from "@/lib/stores";
import { qtyByDay } from "@/lib/machine-plan";
import { dayStart, plantDay } from "@/lib/plant-time";
import { hasStarted } from "@/lib/production-day";
import { basePo, poKeyOf } from "@/lib/po-key";
import { idleJobs } from "./parts-made";
import { runOf } from "./planning";
import { podPos } from "./pod";

type Db = PrismaClient;
const DAY = 86_400_000;

// The PO tracker on Customer demand: every customer PO with each part's delivery weeks and where they stand (delivered, packed,
// QC passed, waiting QC, at assembly, in WIP, on the plan and ready by when, moulding now, not planned). A New Customer PO is one PO; older lines are
// grouped by the customer's PO number they were entered with ("No PO number" when there was none).

export interface WeekCell extends LineProgress { id: string; dueDate: string; qty: number; type: string }
export interface PartRow { fgItemId: string; code: string; name: string; qty: number; delivered: number; weeks: WeekCell[]; forecast: number }
export interface PoRow {
  key: string; poNumber: string | null; customer: string; customerId: string; customerPoId: string | null; poDate: string | null; closeDate: string | null; notes: string | null;
  status: PoState; qty: number; delivered: number; packed: number; qcPassed: number; waitingQc: number; assembly: number; wip: number; planned: number; notPlanned: number;
  nextDue: string | null; firstDue: string; lastDue: string; mouldingNow: string[]; parts: PartRow[]; forecast: number; amendments: number;
}
/** A PO in the list: figures only. Its parts (there can be a hundred) are fetched when it is opened, see poParts. */
export interface PoSummary extends Omit<PoRow, "parts" | "mouldingNow" | "packed" | "qcPassed"> { parts: number; partsLeft: number; left: number; ready: number; machines: string[] }
export const summaryOf = ({ parts, mouldingNow, packed, qcPassed, ...r }: PoRow): PoSummary => ({
  ...r, parts: parts.length, partsLeft: parts.filter((p) => p.delivered < p.qty).length, left: r.qty - r.delivered, ready: packed + qcPassed, machines: mouldingNow,
});
export type TrackerFilter = "open" | "overdue" | "at-risk" | "delivered" | "closed" | "all";
export const TRACKER_FILTERS: [TrackerFilter, string][] = [["open", "Open"], ["overdue", "Overdue"], ["at-risk", "At risk"], ["delivered", "Waiting for POD"], ["closed", "Closed"], ["all", "All"]];

const iso = (x: Date) => x.toISOString().slice(0, 10);

/** The lines that can belong to one PO key. Narrow with poKeyOf afterwards: the database can't join weekly numbers back together. */
export const whereKey = (key: string) => (key.includes("|") ? { customerId: key.slice(0, key.indexOf("|")), customerPoId: null } : { customerPoId: key });

/** Per part: packed boxes by customer, QC-passed and waiting-QC stock, and the plan from today. Only for the parts asked for.
 *  Stock from lots moulded for a PO week, and plan days linked to one, go in that week's `linked` pools. */
async function poolsFor(db: Db, partIds: string[], now: Date): Promise<Map<string, PartPools>> {
  const [balances, boxes, slots] = await Promise.all([
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, lot: { itemId: { in: partIds } } },
      select: { qty: true, location: { select: { type: true, rack: true, store: true } }, lot: { select: { itemId: true, qcStatus: true, pdiStatus: true, demandLineId: true } } },
    }),
    db.fgBox.findMany({ where: { status: "IN_STOCK", lot: { itemId: { in: partIds } } }, select: { qty: true, customerId: true, demandLineId: true, location: { select: { type: true, rack: true, store: true } }, lot: { select: { itemId: true, demandLineId: true, pdiStatus: true } } } }),
    db.planSlot.findMany({
      where: { kind: "JOB", forStock: false, fgItemId: { in: partIds }, endAt: { gt: now } }, orderBy: { startAt: "asc" }, include: { machine: { select: { code: true } }, bookings: { select: { goodParts: true } } },
    }),
  ]);
  const idle = await idleJobs(slots, db, now), today = plantDay(now.getTime());
  const pools = new Map<string, PartPools>();
  const empty = (): StagePools => ({ packed: new Map(), qcPassed: 0, waitingQc: 0, assembly: 0, wip: 0, planned: [] });
  const pool = (id: string, lineId: string | null = null): StagePools => {
    let p = pools.get(id);
    if (!p) pools.set(id, (p = { ...empty(), linked: new Map() }));
    if (!lineId) return p;
    let t = p.linked!.get(lineId);
    if (!t) p.linked!.set(lineId, (t = empty()));
    return t;
  };
  for (const b of balances) {
    const p = pool(b.lot.itemId, b.lot.demandLineId);
    const q = Number(b.qty);
    const usable = b.lot.qcStatus === "APPROVED" || b.lot.qcStatus === "DEVIATED";
    if (usable && b.location.type === "ASSEMBLY") p.assembly! += q;
    else if (usable && (storeOfLocation(b.location) === "WIP" || (b.location.type === "STAGING" && b.lot.pdiStatus !== "RELEASED"))) p.wip! += q; // passed First QC, still to be put in a bin
    else if (b.lot.pdiStatus === "PENDING" || b.lot.pdiStatus === "HOLD" || b.lot.qcStatus === "PENDING_QC") p.waitingQc += q;
    else if (usable) p.qcPassed += q;
  }
  for (const b of boxes) { // boxes reserve stock that is still on the lot: move it from QC passed to packed
    if (b.lot.pdiStatus === "PENDING" || b.lot.pdiStatus === "HOLD" || storeOfLocation(b.location) === "WIP") continue; // boxed, but not ready to send: counted above
    const to = pool(b.lot.itemId, b.demandLineId ?? b.lot.demandLineId), p = pool(b.lot.itemId, b.lot.demandLineId); // the box's own PO first
    to.packed.set(b.customerId, (to.packed.get(b.customerId) ?? 0) + b.qty);
    p.qcPassed = Math.max(0, p.qcPassed - b.qty);
  }
  for (const s of slots) {
    if (!s.fgItemId) continue;
    const started = hasStarted(s.startAt.getTime(), s.startedAt?.getTime() ?? null, s.bookings.reduce((a, b) => a + b.goodParts, 0));
    // Nobody started it: the parts it should have made by now are still to come, today at the earliest.
    for (const d of qtyByDay(runOf(s), idle.has(s.id) ? s.startAt.getTime() : now.getTime(), plantDay, dayStart)) pool(s.fgItemId, s.demandLineId).planned.push({ ...d, day: d.day < today ? today : d.day, machine: s.machine.code, started });
  }
  return pools;
}

/** Every PO matching the filter and search, newest due work first, with its parts and weeks.
 *  `customerId` narrows the list to one customer after crediting: stock and plan days are shared by every customer's lines for a part.
 *  `key` loads one PO, crediting only the parts on it. */
export async function poTracker(opts: { filter?: TrackerFilter; q?: string; customerId?: string; key?: string }, db: Db = defaultDb, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const since = new Date(today.getTime() - 90 * DAY); // delivered POs are shown for 90 days
  const onlyParts = opts.key ? [...new Set((await db.demandLine.findMany({ where: whereKey(opts.key), select: { fgItemId: true } })).map((l) => l.fgItemId))] : null;
  const all = await db.demandLine.findMany({
    where: onlyParts ? { fgItemId: { in: onlyParts } } : undefined,
    select: {
      id: true, customerId: true, fgItemId: true, dueDate: true, qty: true, shippedQty: true, type: true, customerRef: true, customerPoId: true,
      customer: { select: { name: true } }, fgItem: { select: { code: true, name: true } },
      customerPo: { select: { poNumber: true, poDate: true, closeDate: true, notes: true, _count: { select: { amendments: true } } } },
    },
  });
  const open = all.filter((l) => l.type !== "FORECAST" && l.shippedQty < l.qty);
  // A PO is shown when it has open work, or delivered work in the last 90 days. One asked for by its key always is.
  const liveKeys = new Set(all.filter((l) => l.type !== "FORECAST" && (opts.key || l.shippedQty < l.qty || l.dueDate >= since)).map(poKeyOf));
  const lines = all.filter((l) => liveKeys.has(poKeyOf(l)) && (!opts.key || poKeyOf(l) === opts.key));

  const pools = await poolsFor(db, [...new Set(open.map((l) => l.fgItemId))], now);
  const progress = new Map<string, LineProgress>();
  const openByPart = new Map<string, typeof open>();
  for (const l of open) { const list = openByPart.get(l.fgItemId) ?? []; list.push(l); openByPart.set(l.fgItemId, list); }
  for (const [part, list] of openByPart) {
    const res = allocatePart(list.map((l) => ({ id: l.id, customerId: l.customerId, dueDate: l.dueDate, qty: l.qty, shipped: l.shippedQty })),
      pools.get(part) ?? { packed: new Map(), qcPassed: 0, waitingQc: 0, planned: [] }, today);
    for (const [id, p] of res) progress.set(id, p);
  }

  const byPo = new Map<string, typeof lines>();
  for (const l of lines) { const k = poKeyOf(l); const list = byPo.get(k) ?? []; list.push(l); byPo.set(k, list); }

  const rows: PoRow[] = [];
  for (const [key, list] of byPo) {
    const head = list[0];
    const byPart = new Map<string, PartRow>();
    for (const l of [...list].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())) {
      let part = byPart.get(l.fgItemId);
      if (!part) byPart.set(l.fgItemId, (part = { fgItemId: l.fgItemId, code: l.fgItem.code, name: l.fgItem.name, qty: 0, delivered: 0, weeks: [], forecast: 0 }));
      if (l.type === "FORECAST") { part.forecast += l.qty; continue; }
      if (l.qty === 0) continue; // the PO was closed with a note before any of it was sent
      const p = progress.get(l.id) ?? { delivered: Math.min(l.shippedQty, l.qty), packed: 0, qcPassed: 0, waitingQc: 0, assembly: 0, wip: 0, planned: 0, notPlanned: 0, toDo: 0, linked: 0, readyBy: null, mouldingNow: [] };
      part.weeks.push({ id: l.id, dueDate: iso(l.dueDate), qty: l.qty, type: l.type, ...p });
      part.qty += l.qty; part.delivered += p.delivered;
    }
    const parts = [...byPart.values()].filter((p) => p.weeks.length).sort((a, b) => a.code.localeCompare(b.code));
    const weeks = parts.flatMap((p) => p.weeks);
    if (!weeks.length) continue;
    const sum = (k: "qty" | "delivered" | "packed" | "qcPassed" | "waitingQc" | "assembly" | "wip" | "planned" | "notPlanned") => weeks.reduce((a, w) => a + w[k], 0);
    const dues = weeks.map((w) => w.dueDate).sort();
    rows.push({
      key, customerId: head.customerId, customerPoId: head.customerPoId, poNumber: head.customerPo?.poNumber ?? basePo(head.customerRef), customer: head.customer.name,
      poDate: head.customerPo ? iso(head.customerPo.poDate) : null, closeDate: head.customerPo ? iso(head.customerPo.closeDate) : null, notes: head.customerPo?.notes ?? null,
      status: poStatus(weeks, today),
      qty: sum("qty"), delivered: sum("delivered"), packed: sum("packed"), qcPassed: sum("qcPassed"), waitingQc: sum("waitingQc"), assembly: sum("assembly"), wip: sum("wip"), planned: sum("planned"), notPlanned: sum("notPlanned"),
      nextDue: weeks.filter((w) => w.delivered < w.qty).map((w) => w.dueDate).sort()[0] ?? null,
      firstDue: dues[0], lastDue: dues[dues.length - 1],
      mouldingNow: [...new Set(weeks.flatMap((w) => w.mouldingNow))], parts, forecast: parts.reduce((a, p) => a + p.forecast, 0), amendments: head.customerPo?._count.amendments ?? 0,
    });
  }

  // All sent: closed once every delivery has its proof.
  const sentAll = rows.filter((r) => r.status === "delivered"), closed = new Set((await podPos(db, sentAll.map((r) => r.key))).filter((p) => p.state === "closed").map((p) => p.key));
  for (const r of sentAll) if (closed.has(r.key)) r.status = "closed";

  const mine = opts.customerId ? rows.filter((r) => r.customerId === opts.customerId) : rows;
  const counts = Object.fromEntries(TRACKER_FILTERS.map(([f]) => [f, mine.filter((r) => matchFilter(r, f)).length])) as Record<TrackerFilter, number>;
  const q = opts.q?.trim().toLowerCase();
  const filter = opts.filter ?? "open";
  const shown = mine
    .filter((r) => matchFilter(r, filter))
    .filter((r) => !q || [r.poNumber ?? "", r.customer, ...r.parts.flatMap((p) => [p.code, p.name])].join(" ").toLowerCase().includes(q))
    .sort((a, b) => RANK[a.status] - RANK[b.status] || (a.nextDue ?? a.lastDue).localeCompare(b.nextDue ?? b.lastDue));
  return { rows: shown, counts };
}

/** One PO's parts with their delivery dates, for the opened row. */
export async function poParts(key: string, db: Db = defaultDb, now = new Date()): Promise<PartRow[] | null> {
  return (await poTracker({ filter: "all", key }, db, now)).rows[0]?.parts ?? null;
}

/** One delivery of a PO, as Traceability lists it. `due` is a day (2026-12-31). */
export interface PoDelivery extends DeliveryState { id: string; fgItemId: string; code: string; name: string; due: string; qty: number; delivered: number; /** Stock, parts in process or packed boxes cover what is still to send: no job is needed. */ covered: boolean }

/** Every delivery of a PO, part by part, with whether it was or will be on time. Forecast is left out. */
export async function poDeliveries(key: string, db: Db = defaultDb, now = new Date()): Promise<PoDelivery[]> {
  const po = (await poTracker({ filter: "all", key }, db, now)).rows[0];
  if (!po) return [];
  // Orders don't store when they were completed: the customer's loads of each part are credited again, oldest due first.
  const itemIds = po.parts.map((p) => p.fgItemId);
  const [lines, loads] = await Promise.all([
    db.demandLine.findMany({ where: { customerId: po.customerId, fgItemId: { in: itemIds }, type: { in: ["FIRM", "SPOT"] } }, select: { id: true, fgItemId: true, dueDate: true, createdAt: true, qty: true, shippedQty: true } }),
    db.dispatchLine.findMany({ where: { itemId: { in: itemIds }, dispatch: { customerId: po.customerId, status: "DISPATCHED", dispatchedAt: { not: null } } }, select: { itemId: true, qty: true, dispatch: { select: { dispatchedAt: true } } } }),
  ]);
  const sent = new Map(itemIds.flatMap((id) => [...completionDates(
    lines.filter((l) => l.fgItemId === id).map((l) => ({ id: l.id, due: l.dueDate, createdAt: l.createdAt, qty: l.qty, shipped: l.shippedQty })),
    loads.filter((l) => l.itemId === id).map((l) => ({ at: l.dispatch.dispatchedAt!, qty: l.qty })),
  )]));
  const today = plantDay(now.getTime());
  return po.parts.flatMap((p) => p.weeks.map((w) => {
    const at = sent.get(w.id);
    return { id: w.id, fgItemId: p.fgItemId, code: p.code, name: p.name, due: w.dueDate, qty: w.qty, delivered: w.delivered, covered: w.toDo > 0 && w.planned === 0 && w.notPlanned === 0, ...deliveryState(w, today, at ? plantDay(at.getTime()) : null) };
  }));
}

const RANK: Record<PoState, number> = { overdue: 0, "at-risk": 1, "on-track": 2, "not-started": 3, delivered: 4, closed: 5 };

function matchFilter(r: PoRow, f: TrackerFilter) {
  if (f === "all") return true;
  if (f === "open") return r.status !== "delivered" && r.status !== "closed";
  return r.status === f;
}
