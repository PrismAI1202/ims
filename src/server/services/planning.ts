import { Prisma, type PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { forMoulding } from "./bom-math";
import {
  changeQty, closeGaps, PLAN_OEE, insertRun, moveRun, recalculate, removeRuns, secPerPart, soonest, whyNotOn,
  type PlanContext, type PlanRates, type PlanPart, type PlanRun,
} from "@/lib/machine-plan";
import { checkPlan, MAX_PLAN_ROWS, type PlanSheetRow, type PoLine } from "@/lib/plan-sheet";
import { carried, carryTo, mostParts, newShorts, freeStock, readyTimes, stopped, stopText, type AskedFor, type Incoming, type NotCounted, type PlanMaterials } from "@/lib/plan-materials";
import { coverOrders, jobsOf } from "@/lib/plan-orders";
import { DAY, dayStart, HOUR, plantDay } from "@/lib/plant-time";
import { basePo, poKeyOf } from "@/lib/po-key";
import { DomainError } from "./inventory";
import { idleJobs } from "./parts-made";
import { checkOeePct, getMouldChangeMin, getPlanOeePct, saveMouldChangeMin, savePlanOeePct } from "./settings";

type Db = PrismaClient;
type Tx = PrismaClient | Prisma.TransactionClient;

// The machine plan. Every time, mould change and knock-on move is worked out in lib/machine-plan.ts; this loads the plan, applies one
// change to it and saves what moved.

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const parseDay = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Monday (UTC) of the week containing `d`. */
export function mondayOf(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x;
}

/** Colour comes from the masterbatch in the part's BOM: none means natural. */
const colourOf = (lines: { kind: string; item: { id: string; name: string } }[]) => {
  const mb = lines.find((l) => l.kind === "MASTERBATCH");
  return mb ? { colourKey: mb.item.id, colour: mb.item.name.replace(/\s*(masterbatch|MB)\b.*$/i, "").trim() || mb.item.name } : { colourKey: "natural", colour: "Natural" };
};

/** A saved run in the plan's own terms. `idle`: see `idleJobs`. */
export const runOf = (s: { id: string; runNo?: number; machineId: string; kind: PlanRun["kind"]; startAt: Date; endAt: Date; setupMin: number; qty: number | null; fgItemId: string | null; mouldId: string | null; demandLineId: string | null; forStock: boolean; note: string | null; oeePct?: number | null }, idle = false): PlanRun => ({
  id: s.id, runNo: s.runNo, machineId: s.machineId, kind: s.kind, start: s.startAt.getTime(), end: s.endAt.getTime(), setupMin: s.setupMin, qty: s.qty,
  fgItemId: s.fgItemId, mouldId: s.mouldId, demandLineId: s.demandLineId, forStock: s.forStock, note: s.note ?? "", oeePct: s.oeePct ?? null, ...(idle && { idle }),
});

/** Everything needed to place a job: machines, parts with a BOM, and every run from `from` (or still to finish) on, plus the mould each machine had last. */
export async function planContext(db: Tx = defaultDb, now = new Date(), from = now): Promise<PlanContext> {
  const [machines, boms, slots, last, changeMin, oeePct] = await Promise.all([
    db.machine.findMany({ where: { active: true }, orderBy: { code: "asc" }, select: { id: true, code: true, tonnage: true } }),
    db.bom.findMany({
      select: {
        fgItemId: true, mouldId: true, fgItem: { select: { code: true, name: true } }, mould: { include: { runTimes: true } },
        lines: { where: { kind: "MASTERBATCH" }, select: { kind: true, item: { select: { id: true, name: true } } } },
      },
    }),
    db.planSlot.findMany({ where: { endAt: { gt: from < now ? from : now } } }),
    db.planSlot.findMany({ where: { mouldId: { not: null }, startAt: { lt: now } }, orderBy: [{ machineId: "asc" }, { startAt: "desc" }], distinct: ["machineId"] }),
    getMouldChangeMin(db), getPlanOeePct(db),
  ]);
  const parts: Record<string, PlanPart> = {};
  for (const b of boms) {
    parts[b.fgItemId] = {
      fgItemId: b.fgItemId, code: b.fgItem.code, name: b.fgItem.name, mouldId: b.mouldId, mould: b.mould.code, minTonnage: b.mould.minTonnage,
      // The mould's own run time ("Default" on Moulds & Machines); `times` are its run times on each machine.
      secPerPart: secPerPart(b.mould.cavities, b.mould.idealCycleSec === null ? null : Number(b.mould.idealCycleSec)),
      changeMin: b.mould.changeMin, homeMachineId: b.mould.machineId, ...colourOf(b.lines),
      times: Object.fromEntries(b.mould.runTimes.map((t) => [t.machineId, { secPerPart: Number(t.cycleSec) / Math.max(1, b.mould.cavities), changeMin: t.setupMin }])),
    };
  }
  const idle = await idleJobs(slots, db, now);
  const runs = new Map([...last, ...slots].map((s) => [s.id, runOf(s, idle.has(s.id))]));
  return { now: now.getTime(), changeMin, oee: oeePct / 100, machines, parts, runs: [...runs.values()].sort((a, b) => a.start - b.start) };
}

/** A part that still has parts to plan. `due` is the first order that stock and the plan don't cover yet. */
export interface PlanJob { fgItemId: string; qty: number; planned: number; due: string; demandLineId: string; customer: string; po: string | null; orders: number; overdue: boolean }
/** One open PO week (a firm or spot demand line): delivery `nth` of `of` for this part on its PO. `poOrdered` and `poSent` are the whole PO's, for this part. */
export interface PlanPoWeek extends PoLine { customer: string; poKey: string; poNo: string | null; ordered: number; sent: number; nth: number; of: number; poOrdered: number; poSent: number }

/** Parts still to plan, earliest due first, and the open PO weeks and usable stock of every part. Overdue orders count; lib/plan-orders.ts says what stock and planned runs cover.
 *  `fresh` is the same list as if every job that hasn't started were taken off the plan (Suggest plan, starting over). */
export async function planJobs(db: Tx = defaultDb, now = new Date()): Promise<{ jobs: PlanJob[]; fresh: PlanJob[]; poWeeks: Record<string, PlanPoWeek[]>; stock: Record<string, number> }> {
  const today = plantDay(now.getTime());
  const [demand, stock, slots, boms] = await Promise.all([
    db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] } }, orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      select: { id: true, fgItemId: true, qty: true, shippedQty: true, dueDate: true, customerRef: true, customerId: true, customerPoId: true, customer: { select: { name: true } }, customerPo: { select: { poNumber: true } } },
    }),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, lot: { item: { category: "FG" }, qcStatus: { in: ["APPROVED", "DEVIATED"] } } }, select: { qty: true, lot: { select: { itemId: true } } } }),
    db.planSlot.findMany({ where: { kind: "JOB", fgItemId: { not: null }, endAt: { gt: now } } }),
    db.bom.findMany({ select: { fgItemId: true } }),
  ]);
  const idle = await idleJobs(slots, db, now);
  const poWeeks: Record<string, PlanPoWeek[]> = {};
  const pos = new Map<string, { of: number; ordered: number; sent: number }>(); // per PO and part, delivered weeks included
  const numbered = demand.map((d) => {
    const key = poKeyOf(d), at = `${key}:${d.fgItemId}`, po = pos.get(at) ?? { of: 0, ordered: 0, sent: 0 };
    pos.set(at, po);
    po.ordered += d.qty; po.sent += d.shippedQty;
    return { d, key, po, nth: ++po.of };
  });
  for (const { d, key, po, nth } of numbered) {
    const open = d.qty - d.shippedQty;
    if (open > 0) (poWeeks[d.fgItemId] ??= []).push({
      id: d.id, po: d.customerPo?.poNumber ?? d.customerRef ?? "—", poNo: d.customerPo?.poNumber ?? basePo(d.customerRef), poKey: key, customer: d.customer.name, due: iso(d.dueDate), open, left: open,
      ordered: d.qty, sent: d.shippedQty, nth, of: po.of, poOrdered: po.ordered, poSent: po.sent,
    });
  }
  const have = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  for (const b of stock) add(have, b.lot.itemId, Number(b.qty));
  const toPlan = (counted: typeof slots, note = false): PlanJob[] => {
    const runs = counted.map((s) => runOf(s, idle.has(s.id))), jobs: PlanJob[] = [];
    for (const { fgItemId } of boms) {
      const weeks = poWeeks[fgItemId];
      if (!weeks) continue;
      const coming = jobsOf(runs, fgItemId, now.getTime()), planned = coming.reduce((a, j) => a + j.qty, 0);
      const { lines } = coverOrders(weeks, have.get(fgItemId) ?? 0, coming);
      if (note) for (const l of lines) l.delivery.left = Math.ceil(l.left);
      const uncovered = lines.filter((l) => l.left > 0), qty = Math.ceil(uncovered.reduce((a, l) => a + l.left, 0));
      if (qty <= 0) continue;
      const first = uncovered[0].delivery;
      jobs.push({ fgItemId, qty, planned, due: first.due, demandLineId: first.id, customer: first.customer, po: first.poNo, orders: uncovered.length, overdue: first.due < today });
    }
    return jobs.sort((a, b) => a.due.localeCompare(b.due) || b.qty - a.qty);
  };
  const jobs = toPlan(slots);
  const fresh = toPlan(slots.filter((s) => s.startAt < now), true);
  return { jobs, fresh, poWeeks, stock: Object.fromEntries(have) };
}

/**
 * What the plan needs from the stores and what is there: usable stock (the same as the BOMs screen counts), what is on its way, the
 * recipes, and what was given for each job. An order counts from the day after the date the supplier promised when accepting it; until
 * then, or once that date has passed without the goods, it is only listed as `waiting`. Goods here but not through QC and put away count from tomorrow.
 */
export async function planMaterials(db: Tx = defaultDb, now = new Date()): Promise<PlanMaterials> {
  const [boms, balances, requests, orders, asks] = await Promise.all([
    db.bom.findMany({ include: { mould: { select: { cavities: true, runnerWeightG: true } }, lines: { include: { item: { select: { code: true, name: true, category: true, uom: true, packSize: true } } } } } }),
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: { in: ["STORAGE", "STAGING"] } }, lot: { qcStatus: { not: "REJECTED" }, item: { bomLines: { some: {} } } } },
      select: { qty: true, location: { select: { type: true } }, lot: { select: { itemId: true, qcStatus: true } } },
    }),
    db.materialRequest.findMany({
      where: { planSlot: { endAt: { gt: now } }, status: { not: "CANCELLED" }, parts: { not: null } }, orderBy: { createdAt: "asc" },
      select: { planSlotId: true, parts: true, jobQty: true, lines: { select: { itemId: true, qty: true, issuedQty: true, extraQty: true, stage: true } } },
    }),
    db.purchaseOrderLine.findMany({
      where: { item: { bomLines: { some: {} } }, po: { status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIAL"] } } }, orderBy: [{ expectedDate: "asc" }, { po: { poNumber: "asc" } }],
      select: { itemId: true, qty: true, receivedQty: true, expectedDate: true, po: { select: { id: true, poNumber: true, status: true, sentAt: true, acceptedAt: true, supplier: { select: { name: true } } } } },
    }),
    db.buyRequestLine.findMany({
      where: { status: { in: ["WAITING", "ORDERED"] }, OR: [{ status: "WAITING" }, { request: { fgItemId: { not: null }, createdAt: { gte: new Date(now.getTime() - 60 * DAY) } } }] }, orderBy: { request: { createdAt: "asc" } },
      select: { itemId: true, qty: true, status: true, neededBy: true, request: { select: { requestNumber: true, fgItemId: true, parts: true } } },
    }),
  ]);
  const stock: Record<string, number> = {}, asked: Record<string, AskedFor> = {};
  const incoming: Record<string, Incoming[]> = {}, waiting: Record<string, NotCounted[]> = {}, tomorrow = dayStart(plantDay(now.getTime())) + DAY;
  for (const b of balances) {
    if (b.location.type === "STORAGE" && b.lot.qcStatus !== "PENDING_QC") stock[b.lot.itemId] = (stock[b.lot.itemId] ?? 0) + Number(b.qty);
    else (incoming[b.lot.itemId] ??= []).push({ qty: Number(b.qty), at: tomorrow, po: null });
  }
  for (const l of orders) {
    const qty = Number(l.qty) - Number(l.receivedQty), due = l.expectedDate ? iso(l.expectedDate) : null, { po } = l;
    if (qty <= 0) continue;
    if (po.acceptedAt && due && dayStart(due) + DAY > now.getTime()) (incoming[l.itemId] ??= []).push({ qty, at: dayStart(due) + DAY, po: { id: po.id, number: po.poNumber, supplier: po.supplier.name, due } });
    else (waiting[l.itemId] ??= []).push({ id: po.id, po: po.poNumber, supplier: po.supplier.name, qty, why: po.status === "PENDING_APPROVAL" ? "approval" : po.acceptedAt ? "late" : po.sentAt ? "sent" : "unsent", due });
  }
  const buying: Record<string, number> = {};
  for (const l of asks) {
    if (l.status === "WAITING") (waiting[l.itemId] ??= []).push({ po: l.request.requestNumber, supplier: "", qty: Number(l.qty), why: "asked", due: l.neededBy ? iso(l.neededBy) : null });
    if (l.request.fgItemId) buying[l.request.fgItemId] = Math.max(buying[l.request.fgItemId] ?? 0, l.request.parts ?? 0);
  }
  for (const r of requests) {
    // Only what was asked for moulding: a later slip for assembly or packing says nothing about the press's material.
    const lines = r.lines.filter((l) => (l.stage ?? "MOULDING") === "MOULDING" && Number(l.extraQty) < Number(l.qty));
    if (lines.length === 0) continue;
    const a = asked[r.planSlotId!] ??= { parts: 0, jobQty: 0, given: {} };
    a.parts = r.parts ?? 0; a.jobQty = r.jobQty ?? 0; // the latest request says what is covered
    for (const l of lines) a.given[l.itemId] = (a.given[l.itemId] ?? 0) + Number(l.issuedQty);
  }
  return {
    stock, incoming, waiting, asked, buying,
    boms: Object.fromEntries(boms.map((b) => [b.fgItemId, {
      cavities: b.mould.cavities, partWeightG: Number(b.partWeightG), runnerWeightG: Number(b.mould.runnerWeightG ?? 0),
      // Only what moulding needs holds a job up: assembly and packing materials are needed after First QC.
      lines: forMoulding(b.lines).map((l) => ({
        itemId: l.itemId, code: l.item.code, name: l.item.name, category: l.item.category, kind: l.kind, uom: l.item.uom,
        pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart), packSize: l.item.packSize === null ? null : Number(l.item.packSize),
      })),
    }])),
  };
}

/** The plan, knowing which jobs wait for a delivery, so none is moved up to before it. */
export const withReady = (ctx: PlanContext, mat: PlanMaterials): PlanContext => ({ ...ctx, ready: readyTimes(ctx.runs, mat, ctx.now) });

export interface PlanBoardData { materials: PlanMaterials; ctx: PlanContext; jobs: PlanJob[]; fresh: PlanJob[]; poWeeks: Record<string, PlanPoWeek[]>; stock: Record<string, number>; from: string; days: number; /** Parts ordered but without a BOM: they can't be planned, so they are in no list here. */ noBom: number }

/** What the Planning screen shows: the runs of these plant days and everything still to come, and the jobs to plan. */
export async function planBoard(from: string, days: number, db: Db = defaultDb, now = new Date()): Promise<PlanBoardData> {
  const [ctx, { jobs, fresh, poWeeks, stock }, materials] = await Promise.all([planContext(db, now, new Date(dayStart(from))), planJobs(db, now), planMaterials(db, now)]);
  const used = new Set([...jobs.map((j) => j.fgItemId), ...fresh.map((j) => j.fgItemId), ...ctx.runs.map((r) => r.fgItemId)]);
  const noBom = Object.keys(poWeeks).filter((id) => !ctx.parts[id] && !used.has(id)).length;
  const keep = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).filter(([id]) => used.has(id)));
  return { ctx: { ...withReady(ctx, materials), parts: keep(ctx.parts) }, jobs, fresh, poWeeks: keep(poWeeks), stock: keep(stock), materials: { ...materials, boms: keep(materials.boms) }, from, days, noBom };
}

/** Each machine's hours for the next 7 days: on jobs (mould changes included) and blocked for maintenance or trials. */
export async function machineHours(db: Db = defaultDb, now = new Date()): Promise<{ code: string; jobHours: number; blockedHours: number }[]> {
  const a = now.getTime(), b = a + 7 * DAY;
  const [machines, slots] = await Promise.all([
    db.machine.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    db.planSlot.findMany({ where: { startAt: { lt: new Date(b) }, endAt: { gt: now } } }),
  ]);
  return machines.map((m) => {
    const hours = (job: boolean) => slots.filter((s) => s.machineId === m.id && (s.kind === "JOB") === job)
      .reduce((t, s) => t + (Math.min(s.endAt.getTime(), b) - Math.max(s.startAt.getTime(), a)) / HOUR, 0);
    return { code: m.code, jobHours: hours(true), blockedHours: hours(false) };
  });
}

// ── Changing the plan ──

/** One change to the plan, or to what was asked for it, at a time. */
export const lockPlan = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(7361001)`;

/** Runs one change against the plan as it is now, then saves every run that was added, moved or taken off. One change at a time. */
const change = (db: Db, now: Date, fn: PlanEdit, userId?: string) => db.$transaction((tx) => changeIn(tx, now, fn, userId), { timeout: 30_000 });
type PlanEdit = (ctx: PlanContext, tx: Prisma.TransactionClient) => Promise<PlanContext> | PlanContext;

/** The same inside a transaction you already have. `from` also loads the runs that ended since then, so one of them can be changed. */
export async function changeIn(tx: Prisma.TransactionClient, now: Date, fn: PlanEdit, userId?: string, from = now): Promise<PlanContext> {
  await lockPlan(tx);
  const before = withReady(await planContext(tx, now, from), await planMaterials(tx, now));
  const after = await fn(before, tx);
  const old = new Map(before.runs.map((r) => [r.id, r])), kept = new Set(after.runs.map((r) => r.id));
  const gone = before.runs.filter((r) => !kept.has(r.id)).map((r) => r.id);
  const asked = gone.length ? await tx.materialRequest.findMany({ where: { planSlotId: { in: gone } }, select: { id: true, planSlotId: true, planSlot: { select: { runNo: true } } } }) : [];
  if (gone.length) await tx.planSlot.deleteMany({ where: { id: { in: gone } } });
  const data = (r: PlanRun) => ({
    machineId: r.machineId, kind: r.kind, startAt: new Date(r.start), endAt: new Date(r.end), setupMin: r.setupMin, qty: r.qty,
    fgItemId: r.fgItemId, mouldId: r.mouldId, demandLineId: r.demandLineId, forStock: !!r.forStock, note: r.note || null, oeePct: r.oeePct ?? null,
  });
  const added = after.runs.filter((r) => !old.has(r.id));
  const made = added.length ? await tx.planSlot.createManyAndReturn({ data: added.map((r) => ({ ...data(r), userId: userId ?? null })) }) : [];
  if (asked.length) await carryRequests(tx, asked, old, made);
  for (const r of after.runs) {
    const o = old.get(r.id);
    if (o && JSON.stringify(data(o)) !== JSON.stringify(data(r))) await tx.planSlot.update({ where: { id: r.id }, data: data(r) });
  }
  return after;
}

/**
 * Suggest plan and an Excel import take jobs off and plan them again. Material already asked for goes with the part: to its new job on
 * the same machine, else the one that starts first. Otherwise it would be asked for twice.
 */
async function carryRequests(tx: Prisma.TransactionClient, asked: { id: string; planSlotId: string | null; planSlot: { runNo: number } | null }[], old: Map<string, PlanRun>, made: { id: string; machineId: string; fgItemId: string | null; startAt: Date }[]) {
  const to = carryTo([...new Set(asked.map((a) => a.planSlotId!))].map((id) => old.get(id)!), made.map((m) => ({ ...m, start: m.startAt.getTime() })));
  for (const [slot, planSlotId] of to) { // the rest stay, without a job
    const mine = asked.filter((a) => a.planSlotId === slot);
    await tx.materialRequest.updateMany({ where: { id: { in: mine.map((a) => a.id) } }, data: { planSlotId } });
    await tx.planSlot.update({ where: { id: planSlotId }, data: { runNo: mine[0].planSlot!.runNo } }); // the floor knows the run by the number on its MR slips
  }
}

/** Refuses these jobs when the raw material or bought-out parts for them aren't there by their start, after every other job on the plan. */
export async function checkMaterials(tx: Tx, before: PlanContext, after: PlanContext, ids: string[]) {
  const had = new Set(before.runs.map((r) => r.id)), has = new Map(after.runs.map((r) => [r.id, r]));
  const mat = carried(await planMaterials(tx, new Date(after.now)), before.runs.filter((r) => !has.has(r.id)), after.runs.filter((r) => !had.has(r.id)));
  const [id, short] = [...newShorts(after.runs, ids, mat, after.now)].find(([, s]) => stopped(s)) ?? [];
  if (!id || !short) return;
  const run = has.get(id)!, others = freeStock(after.runs.filter((r) => !ids.includes(r.id)), mat, after.now);
  throw new DomainError(stopText(`${run.qty!.toLocaleString("en-IN")} ${after.parts[run.fgItemId!]?.code ?? "parts"}`, short, ids.length === 1 && !mat.asked[id] ? mostParts(run.fgItemId!, run.qty!, others, mat) : 0), ["qty"]);
}
/** Refuses moving a job to before its material is in. One that was short already may go anywhere. */
export async function checkMove(tx: Tx, before: PlanContext, after: PlanContext, id: string) {
  const mat = await planMaterials(tx, new Date(after.now));
  if (stopped(newShorts(before.runs, [id], mat, after.now).get(id))) return;
  const short = newShorts(after.runs, [id], mat, after.now).get(id), run = after.runs.find((r) => r.id === id);
  if (run && stopped(short)) throw new DomainError(stopText(`${run.qty!.toLocaleString("en-IN")} ${after.parts[run.fgItemId!]?.code ?? "parts"}`, short!, 0), ["start"]);
}

const machineOf = (ctx: PlanContext, id: string) => {
  const m = ctx.machines.find((x) => x.id === id);
  if (!m) throw new DomainError("Choose a machine that is in service.", ["machineId"]);
  return m;
};
/** Why a part can't go on a machine, as an error. */
export function checkFit(ctx: PlanContext, machineId: string, fgItemId: string | null): PlanPart {
  const m = machineOf(ctx, machineId), part = fgItemId ? ctx.parts[fgItemId] : undefined;
  if (!part) throw new DomainError("That part has no BOM, so there is no mould to plan.");
  const why = whyNotOn(part, m);
  if (why) throw new DomainError(why, ["machineId"]);
  return part;
}
export const checkQty = (qty: number) => { if (!Number.isInteger(qty) || qty <= 0 || qty > 1e8) throw new DomainError("Quantity must be a whole number above 0.", ["qty"]); };
export const checkTime = (t: number) => { if (!Number.isFinite(t) || t > Date.now() + 3 * 366 * DAY) throw new DomainError("Choose a start date and time.", ["start"]); };
const find = (ctx: PlanContext, id: string, now: Date) => {
  const r = ctx.runs.find((x) => x.id === id);
  if (!r || r.end <= now.getTime()) throw new DomainError("That job is no longer on the plan. Refresh the page.");
  return r;
};

export interface NewJob { machineId: string; fgItemId: string; qty: number; start: number; demandLineId?: string | null; forStock?: boolean }

/** Puts jobs on machines. Jobs planned after them move back as needed. `clear` first takes off every job that hasn't started (Suggest plan, starting over). */
export async function placeJobs(jobs: NewJob[], opts: { clear?: boolean; userId?: string; /** Example data only: plans without looking at the stores. */ anyMaterial?: boolean } = {}, db: Db = defaultDb, now = new Date()) {
  if (jobs.length === 0) throw new DomainError("Nothing to plan.");
  return change(db, now, async (ctx, tx) => {
    let cur = opts.clear ? removeRuns(ctx, new Set(ctx.runs.filter((r) => r.kind === "JOB" && r.start >= ctx.now).map((r) => r.id))) : ctx;
    for (const [i, j] of jobs.entries()) {
      checkQty(j.qty); checkTime(j.start);
      const part = checkFit(ctx, j.machineId, j.fgItemId);
      const demandLineId = j.demandLineId && !j.forStock ? await checkPoWeek(j.demandLineId, j.fgItemId, tx) : null;
      cur = insertRun(cur, { id: `new:${i}`, machineId: j.machineId, kind: "JOB", start: j.start, end: j.start, setupMin: 0, qty: j.qty, fgItemId: j.fgItemId, mouldId: part.mouldId, demandLineId, forStock: !!j.forStock, note: "" });
    }
    if (!opts.anyMaterial) await checkMaterials(tx, ctx, cur, jobs.map((_, i) => `new:${i}`));
    return cur;
  }, opts.userId);
}

export async function moveJob(input: { id: string; machineId: string; start: number }, db: Db = defaultDb, now = new Date()) {
  checkTime(input.start);
  return change(db, now, async (ctx, tx) => {
    const r = find(ctx, input.id, now);
    if (r.kind === "JOB") {
      checkFit(ctx, input.machineId, r.fgItemId);
      const next = moveRun(ctx, r.id, input.machineId, input.start);
      await checkMove(tx, ctx, next, r.id);
      return next;
    }
    machineOf(ctx, input.machineId);
    const start = Math.max(input.start, soonest(ctx.now)), end = start + (r.end - r.start);
    const rest = removeRuns(ctx, new Set([r.id]));
    noFixedWork(rest, input.machineId, start, end);
    return insertRun(rest, { ...r, machineId: input.machineId, start, end });
  });
}

/** Changes a job's quantity and what it is for: a PO delivery, stock, or neither (the orders due first). The time follows from the quantity. */
/** `oeePct`: the OEE this job allows for (stops, start-up, rejects); null = the plant's; left out, the job keeps its own. */
export async function updateJob(input: { id: string; qty: number; demandLineId: string | null; forStock?: boolean; oeePct?: number | null }, db: Db = defaultDb, now = new Date()) {
  checkQty(input.qty);
  if (input.oeePct !== undefined && input.oeePct !== null) checkOeePct(input.oeePct);
  return change(db, now, async (ctx, tx) => {
    const r = find(ctx, input.id, now);
    if (r.kind !== "JOB") throw new DomainError("Only a job has a quantity and a PO.");
    const forStock = !!input.forStock, demandLineId = forStock ? null : input.demandLineId && input.demandLineId !== r.demandLineId ? await checkPoWeek(input.demandLineId, r.fgItemId, tx) : input.demandLineId;
    const oeePct = input.oeePct === undefined ? r.oeePct ?? null : input.oeePct === Math.round((ctx.oee ?? PLAN_OEE) * 100) ? null : input.oeePct; // the plant's figure is no figure of its own
    const timed = oeePct === (r.oeePct ?? null) ? ctx : { ...ctx, runs: ctx.runs.map((x) => (x.id === r.id ? { ...x, oeePct } : x)) };
    const next = input.qty === r.qty && timed === ctx ? ctx : changeQty(timed, r.id, input.qty);
    if (input.qty > (r.qty ?? 0)) await checkMaterials(tx, ctx, next, [r.id]);
    return { ...next, runs: next.runs.map((x) => (x.id === r.id ? { ...x, demandLineId, forStock } : x)) };
  });
}

/** Takes a run off the plan; what followed straight after moves up. */
export async function removeJob(id: string, db: Db = defaultDb, now = new Date()) {
  return change(db, now, (ctx) => { find(ctx, id, now); return removeRuns(ctx, new Set([id])); });
}

function noFixedWork(ctx: PlanContext, machineId: string, start: number, end: number) {
  if (ctx.runs.some((r) => r.machineId === machineId && (r.kind !== "JOB" || r.start < ctx.now) && r.start < end && r.end > start)) {
    throw new DomainError("A running job or other maintenance is already on that machine at that time. Choose a later start.", ["start"]);
  }
}

/** Keeps a machine free for maintenance or a trial. Jobs planned in that time move after it. */
export async function blockMachine(input: { machineId: string; start: number; hours: number; kind: "PM" | "TRIAL"; note?: string; userId?: string }, db: Db = defaultDb, now = new Date()) {
  checkTime(input.start);
  if (!(input.hours > 0) || input.hours > 24 * 60) throw new DomainError("Hours must be above 0.", ["hours"]);
  return change(db, now, (ctx) => {
    machineOf(ctx, input.machineId);
    const start = Math.max(input.start, soonest(ctx.now)), end = start + Math.round(input.hours * 60) * 60_000;
    noFixedWork(ctx, input.machineId, start, end);
    return insertRun(ctx, { id: "new:block", machineId: input.machineId, kind: input.kind, start, end, setupMin: 0, qty: null, fgItemId: null, mouldId: null, demandLineId: null, note: input.note?.trim().slice(0, 200) ?? "" });
  }, input.userId);
}

/** Moves every waiting job up as early as it can go: on one machine, or on all. */
export async function closePlanGaps(machineId: string | null, db: Db = defaultDb, now = new Date()) {
  return change(db, now, (ctx) => closeGaps(ctx, machineId ? [machineOf(ctx, machineId).id] : undefined));
}

/** The plant's mould change time. Jobs that haven't started are worked out again with it. */
/** The plant's planning OEE: every job without one of its own is worked out again. */
export async function setPlanOee(pct: number, db: Db = defaultDb, now = new Date()) {
  checkOeePct(pct);
  return change(db, now, async (ctx, tx) => { await savePlanOeePct(pct, tx); return recalculate({ ...ctx, oee: pct / 100 }, ctx); });
}
export async function setMouldChange(minutes: number, db: Db = defaultDb, now = new Date()) {
  return change(db, now, async (ctx, tx) => { await saveMouldChangeMin(minutes, tx); return recalculate({ ...ctx, changeMin: minutes }, ctx); });
}
/** The figures the plan works from now. Read them before editing a run time, for `recalculatePlan`. */
export const planRates = async (db: Db = defaultDb): Promise<PlanRates> => { const { parts, changeMin, oee } = await planContext(db); return { parts, changeMin, oee }; };
/** After a mould's run time, or its cycle or change time, was edited; `was` is what `planRates` said before. */
export const recalculatePlan = (was: PlanRates, db: Db = defaultDb, now = new Date()) => change(db, now, (ctx) => recalculate(ctx, was));

/** Saves a plan from Excel. The rows are checked again here against the plan as it is now. */
export async function importPlan(input: { rows: PlanSheetRow[]; replace: boolean; userId?: string }, db: Db = defaultDb, now = new Date()): Promise<{ added: number; removed: number }> {
  if (input.rows.length === 0) throw new DomainError("There are no rows to add.");
  if (input.rows.length > MAX_PLAN_ROWS) throw new DomainError("That is too many rows at once.");
  let result = { added: 0, removed: 0 };
  await change(db, now, async (ctx, tx) => {
    const { poWeeks } = await planJobs(tx, now);
    const c = checkPlan(input.rows, ctx, poWeeks, input.replace, await planMaterials(tx, now));
    if (c.errors) { const i = c.rows.findIndex((r) => r.status === "error"); throw new DomainError(`Row ${i + 1}: ${c.rows[i].messages[0]}${c.errors > 1 ? ` ${c.errors - 1} more to fix.` : ""}`); }
    result = { added: input.rows.length, removed: c.removed.length };
    return c.ctx;
  }, input.userId);
  return result;
}

/** A PO week a job may be linked to: a firm or spot line for the same part that isn't fully delivered. */
async function checkPoWeek(demandLineId: string, fgItemId: string | null, db: Tx): Promise<string> {
  const line = await db.demandLine.findUnique({ where: { id: demandLineId } });
  if (!line || line.type === "FORECAST") throw new DomainError("That PO week no longer exists.");
  if (line.fgItemId !== fgItemId) throw new DomainError("That PO week is for a different part.");
  if (line.shippedQty >= line.qty) throw new DomainError(`${line.customerRef ?? "That PO"} is already delivered for that week.`);
  return line.id;
}
