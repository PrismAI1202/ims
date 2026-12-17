import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { allocatePart, poStatus, type LineProgress, type PartPools, type PoState, type StagePools } from "@/lib/po-progress";
import { partsPerDay } from "./planning";
import { getShiftMinutes } from "./settings";

type Db = PrismaClient;
const DAY = 86_400_000;

// The PO tracker on Customer demand: every customer PO with each part's delivery weeks and where they stand (delivered, packed,
// QC passed, waiting QC, on the plan and ready by when, moulding now, not planned). A New Customer PO is one PO; older lines are
// grouped by the customer's PO number they were entered with ("No PO number" when there was none).

export interface WeekCell extends LineProgress { id: string; dueDate: string; qty: number; type: string }
export interface PartRow { fgItemId: string; code: string; name: string; qty: number; delivered: number; weeks: WeekCell[]; forecast: number }
export interface PoRow {
  key: string; poNumber: string | null; customer: string; customerId: string; customerPoId: string | null; poDate: string | null; notes: string | null;
  status: PoState; qty: number; delivered: number; packed: number; qcPassed: number; waitingQc: number; planned: number; notPlanned: number;
  nextDue: string | null; firstDue: string; lastDue: string; mouldingNow: string[]; parts: PartRow[]; forecast: number;
}
export type TrackerFilter = "open" | "overdue" | "at-risk" | "delivered" | "all";
export const TRACKER_FILTERS: [TrackerFilter, string][] = [["open", "Open"], ["overdue", "Overdue"], ["at-risk", "At risk"], ["delivered", "Delivered"], ["all", "All"]];

const iso = (x: Date) => x.toISOString().slice(0, 10);

/** Older schedules were loaded with one PO number per week ("A2607-0706/W1".."/W4"): those are one PO. */
export const basePo = (ref: string | null) => (ref ? ref.replace(/\s*\/\s*W(?:K)?\s*\d{1,2}$/i, "").trim() || ref : null);

/** Per part: packed boxes by customer, QC-passed and waiting-QC stock, and the plan from today. Only for the parts asked for.
 *  Stock from lots moulded for a PO week, and plan days linked to one, go in that week's `linked` pools. */
async function poolsFor(db: Db, partIds: string[], today: Date): Promise<Map<string, PartPools>> {
  const [balances, boxes, slots, shiftMinutes] = await Promise.all([
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, lot: { itemId: { in: partIds } } },
      select: { qty: true, lot: { select: { itemId: true, qcStatus: true, pdiStatus: true, demandLineId: true } } },
    }),
    db.fgBox.findMany({ where: { status: "IN_STOCK", lot: { itemId: { in: partIds } } }, select: { qty: true, customerId: true, lot: { select: { itemId: true, demandLineId: true } } } }),
    db.planSlot.findMany({
      where: { kind: "JOB", fgItemId: { in: partIds }, day: { gte: today } }, orderBy: { day: "asc" },
      select: { day: true, fgItemId: true, demandLineId: true, machine: { select: { code: true } }, mould: { select: { cavities: true, idealCycleSec: true } } },
    }),
    getShiftMinutes(db),
  ]);
  const pools = new Map<string, PartPools>();
  const empty = (): StagePools => ({ packed: new Map(), qcPassed: 0, waitingQc: 0, planned: [] });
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
    if (b.lot.pdiStatus === "PENDING" || b.lot.pdiStatus === "HOLD" || b.lot.qcStatus === "PENDING_QC") p.waitingQc += q;
    else if (b.lot.qcStatus === "APPROVED" || b.lot.qcStatus === "DEVIATED") p.qcPassed += q;
  }
  for (const b of boxes) { // boxes reserve stock that is still on the lot: move it from QC passed to packed
    const p = pool(b.lot.itemId, b.lot.demandLineId);
    p.packed.set(b.customerId, (p.packed.get(b.customerId) ?? 0) + b.qty);
    p.qcPassed = Math.max(0, p.qcPassed - b.qty);
  }
  for (const s of slots) {
    if (!s.fgItemId) continue;
    const per = partsPerDay(s.mould?.cavities ?? 0, s.mould?.idealCycleSec == null ? null : Number(s.mould.idealCycleSec), shiftMinutes) ?? 0;
    pool(s.fgItemId, s.demandLineId).planned.push({ day: iso(s.day), qty: per, machine: s.machine.code });
  }
  return pools;
}

/** Every PO matching the filter and search, newest due work first, with its parts and weeks.
 *  `customerId` narrows the list to one customer after crediting: stock and plan days are shared by every customer's lines for a part. */
export async function poTracker(opts: { filter?: TrackerFilter; q?: string; customerId?: string }, db: Db = defaultDb, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const since = new Date(today.getTime() - 90 * DAY); // delivered POs are shown for 90 days
  const all = await db.demandLine.findMany({
    select: {
      id: true, customerId: true, fgItemId: true, dueDate: true, qty: true, shippedQty: true, type: true, customerRef: true, customerPoId: true,
      customer: { select: { name: true } }, fgItem: { select: { code: true, name: true } },
      customerPo: { select: { poNumber: true, poDate: true, notes: true } },
    },
  });
  const open = all.filter((l) => l.type !== "FORECAST" && l.shippedQty < l.qty);
  const keyOf = (l: (typeof all)[number]) => l.customerPoId ?? `${l.customerId}|${basePo(l.customerRef) ?? ""}`;
  // A PO is shown when it has open work, or delivered work in the last 90 days.
  const liveKeys = new Set(all.filter((l) => l.type !== "FORECAST" && (l.shippedQty < l.qty || l.dueDate >= since)).map(keyOf));
  const lines = all.filter((l) => liveKeys.has(keyOf(l)));

  const pools = await poolsFor(db, [...new Set(open.map((l) => l.fgItemId))], today);
  const progress = new Map<string, LineProgress>();
  const openByPart = new Map<string, typeof open>();
  for (const l of open) { const list = openByPart.get(l.fgItemId) ?? []; list.push(l); openByPart.set(l.fgItemId, list); }
  for (const [part, list] of openByPart) {
    const res = allocatePart(list.map((l) => ({ id: l.id, customerId: l.customerId, dueDate: l.dueDate, qty: l.qty, shipped: l.shippedQty })),
      pools.get(part) ?? { packed: new Map(), qcPassed: 0, waitingQc: 0, planned: [] }, today);
    for (const [id, p] of res) progress.set(id, p);
  }

  const byPo = new Map<string, typeof lines>();
  for (const l of lines) { const k = keyOf(l); const list = byPo.get(k) ?? []; list.push(l); byPo.set(k, list); }

  const rows: PoRow[] = [];
  for (const [key, list] of byPo) {
    const head = list[0];
    const byPart = new Map<string, PartRow>();
    for (const l of [...list].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())) {
      let part = byPart.get(l.fgItemId);
      if (!part) byPart.set(l.fgItemId, (part = { fgItemId: l.fgItemId, code: l.fgItem.code, name: l.fgItem.name, qty: 0, delivered: 0, weeks: [], forecast: 0 }));
      if (l.type === "FORECAST") { part.forecast += l.qty; continue; }
      const p = progress.get(l.id) ?? { delivered: Math.min(l.shippedQty, l.qty), packed: 0, qcPassed: 0, waitingQc: 0, planned: 0, notPlanned: 0, toDo: 0, linked: 0, readyBy: null, mouldingNow: [] };
      part.weeks.push({ id: l.id, dueDate: iso(l.dueDate), qty: l.qty, type: l.type, ...p });
      part.qty += l.qty; part.delivered += p.delivered;
    }
    const parts = [...byPart.values()].filter((p) => p.weeks.length).sort((a, b) => a.code.localeCompare(b.code));
    const weeks = parts.flatMap((p) => p.weeks);
    if (!weeks.length) continue;
    const sum = (k: "qty" | "delivered" | "packed" | "qcPassed" | "waitingQc" | "planned" | "notPlanned") => weeks.reduce((a, w) => a + w[k], 0);
    const dues = weeks.map((w) => w.dueDate).sort();
    rows.push({
      key, customerId: head.customerId, customerPoId: head.customerPoId, poNumber: head.customerPo?.poNumber ?? basePo(head.customerRef), customer: head.customer.name,
      poDate: head.customerPo ? iso(head.customerPo.poDate) : null, notes: head.customerPo?.notes ?? null,
      status: poStatus(weeks, today),
      qty: sum("qty"), delivered: sum("delivered"), packed: sum("packed"), qcPassed: sum("qcPassed"), waitingQc: sum("waitingQc"), planned: sum("planned"), notPlanned: sum("notPlanned"),
      nextDue: weeks.filter((w) => w.delivered < w.qty).map((w) => w.dueDate).sort()[0] ?? null,
      firstDue: dues[0], lastDue: dues[dues.length - 1],
      mouldingNow: [...new Set(weeks.flatMap((w) => w.mouldingNow))], parts, forecast: parts.reduce((a, p) => a + p.forecast, 0),
    });
  }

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

const RANK: Record<PoState, number> = { overdue: 0, "at-risk": 1, "on-track": 2, "not-started": 3, delivered: 4 };

function matchFilter(r: PoRow, f: TrackerFilter) {
  if (f === "all") return true;
  if (f === "open") return r.status !== "delivered";
  return r.status === f;
}
