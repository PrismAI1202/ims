import type { PlanChange, Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { endRun, extendRun, changeQty, insertRun, moveRun, soonest, type PlanContext } from "@/lib/machine-plan";
import { hasStarted, inRange, jobStatus, notGivenText, rangeOf, STATUS, type StartMaterial, type JobStatus, type PlannedJob, type Range } from "@/lib/production-day";
import { DAY, fmtMoment } from "@/lib/plant-time";
import { runLabel } from "@/lib/job-materials";
import type { JobNeeds } from "@/lib/plan-materials";
import { DomainError } from "./inventory";
import { gradeItemsOf } from "./equivalents";
import { jobLabels, loadPlan } from "./job-materials";
import { partsMade } from "./parts-made";
import { changeIn, checkMaterials, checkMove, checkFit, checkQty, checkTime, lockPlan, runOf } from "./planning";
import { needsOnPlan } from "./plan-deliveries";
import { getShiftMinutes } from "./settings";
import { startMaterials } from "./start-material";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

// Production follows the machine plan. It books parts against a job, says whether the job is done, and may change the job itself when
// the floor needs it. Every change it makes is written down with a reason (PlanChange) for the Planner, who reads it on Planning.

const n = (x: number) => x.toLocaleString("en-IN");
const GONE = "That job is no longer on the plan. Refresh the page.";
const slotSelect = { machine: { select: { code: true } } } satisfies Prisma.PlanSlotInclude;

export interface PlanNews { machine: string; part: string; what: string }

async function jobSlot(db: Db | Tx, id: string) {
  const slot = await db.planSlot.findUnique({ where: { id }, include: slotSelect });
  if (!slot || slot.kind !== "JOB" || !slot.fgItemId) throw new DomainError(GONE);
  return { ...slot, fgItemId: slot.fgItemId };
}
type Slot = Awaited<ReturnType<typeof jobSlot>>;
async function openSlot(db: Db | Tx, id: string): Promise<Slot> {
  const slot = await jobSlot(db, id);
  if (slot.result) throw new DomainError(`This job is already marked ${slot.result === "DONE" ? "done" : "not done"}. Open it again first.`);
  return slot;
}

const madeFor = async (tx: Db | Tx, slot: Slot) => (await partsMade([slot], tx)).get(slot.id) ?? 0;

async function tell(tx: Tx, slot: Slot, what: string, reason: string, userId: string | undefined, now: Date): Promise<PlanNews> {
  const part = (await tx.item.findUniqueOrThrow({ where: { id: slot.fgItemId }, select: { code: true } })).code;
  await tx.planChange.create({ data: { planSlotId: slot.id, machine: slot.machine.code, part, what, reason, userId, createdAt: now } });
  return { machine: slot.machine.code, part, what };
}
const why = (reason: string | undefined) => {
  const r = reason?.trim().slice(0, 300) ?? "";
  if (r.length < 3) throw new DomainError("Say why, so the planner knows.", ["reason"]);
  return r;
};

// ── Booking parts ──

/** The job a booking is for, checked against what is booked. */
export async function jobToBook(id: string, of: { machineId: string; fgItemId: string }, db: Db = defaultDb, now = new Date()): Promise<{ id: string; demandLineId: string | null }> {
  const slot = await openSlot(db, id);
  if (slot.machineId !== of.machineId || slot.fgItemId !== of.fgItemId) throw new DomainError("The planner changed this job. Refresh the page.");
  if (slot.startAt > now) throw new DomainError(`This job starts ${fmtMoment(slot.startAt.getTime())}. If it is already running, press Start first.`);
  const noMaterial = notGivenText((await startMaterials([slot], db)).get(id) ?? [], "book");
  if (noMaterial) throw new DomainError(noMaterial);
  return slot;
}
/** Closes the job once all its parts are made. Says whether it did. */
export async function afterBooking(tx: Tx, id: string, userId?: string, now = new Date()): Promise<boolean> {
  const slot = await openSlot(tx, id), made = await madeFor(tx, slot);
  if (!slot.qty || made < slot.qty) return false;
  await closeIn(tx, slot, made, { result: "DONE", userId }, now);
  return true;
}

/**
 * Takes back a booking entered by mistake (twice, or on the wrong job), while nothing has happened to what it made: its parts still wait
 * untouched where they were put (no QC decision, count, pack, box or move) and its runner regrind hasn't been used or moved. Both lots
 * get reversing ledger rows (ADJUST, refType BOOKING_UNDO) so the ledger keeps the story; the booking itself goes, so made, OEE and
 * variance no longer count it. A job this booking closed opens again when it now has parts to make. The planner reads it with the reason.
 */
export async function undoBooking(input: { bookingId: string; reason: string; userId?: string }, db: Db = defaultDb, now = new Date()): Promise<PlanNews> {
  const reason = why(input.reason);
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const b = await tx.productionBooking.findUnique({
      where: { id: input.bookingId },
      select: { id: true, bookingNumber: true, goodParts: true, rejectParts: true, fgLotId: true, regrindLotId: true, planSlotId: true, machine: { select: { code: true } }, bom: { select: { fgItem: { select: { code: true } } } }, _count: { select: { scrap: { where: { reopenedAt: null } } } } },
    });
    if (!b) throw new DomainError("That entry is already gone. Refresh the page.");
    const blocked = (what: string) => new DomainError(`${b.bookingNumber} can't be taken back: ${what}. Undo that first, or add a correction.`);
    if (b._count.scrap > 0) throw blocked("QA has already decided its rejected parts");
    for (const [lotId, first] of [[b.fgLotId, "PRODUCTION_IN"], [b.regrindLotId, "REGRIND_IN"]] as const) {
      if (!lotId) continue;
      const lot = await tx.lot.findUniqueOrThrow({ where: { id: lotId }, select: { lotNumber: true, _count: { select: { inspections: true, packs: true, boxes: true } } } });
      const other = await tx.stockTransaction.count({ where: { lotId, NOT: { type: first, refType: "PRODUCTION", refId: b.bookingNumber } } });
      const issued = await tx.issueLine.count({ where: { lotId } });
      if (first === "PRODUCTION_IN" && (lot._count.inspections || lot._count.packs || lot._count.boxes || other)) throw blocked(`its parts (lot ${lot.lotNumber}) have been checked, counted, packed or moved`);
      if (first === "REGRIND_IN" && (other || issued)) throw blocked(`its runner regrind (lot ${lot.lotNumber}) has been used or moved`);
      for (const bal of await tx.stockBalance.findMany({ where: { lotId, qty: { not: 0 } } })) {
        await tx.stockTransaction.create({ data: { type: "ADJUST", lotId, locationId: bal.locationId, qty: bal.qty.negated(), refType: "BOOKING_UNDO", refId: b.bookingNumber, userId: input.userId, createdAt: now } });
        await tx.stockBalance.update({ where: { id: bal.id }, data: { qty: 0 } });
      }
    }
    await tx.productionBooking.delete({ where: { id: b.id } });

    const what = `Took back ${b.bookingNumber} (${n(b.goodParts)} good, ${n(b.rejectParts)} rejected)`;
    const slot = b.planSlotId ? await tx.planSlot.findUnique({ where: { id: b.planSlotId }, include: slotSelect }) : null;
    if (slot?.kind === "JOB" && slot.fgItemId) {
      const job = { ...slot, fgItemId: slot.fgItemId };
      // Closed by this booking (all parts made), it is short again: open it, as "Open again" would.
      if (job.result === "DONE" && (await madeFor(tx, job)) < (job.qty ?? 0)) {
        await tx.planSlot.update({ where: { id: job.id }, data: { result: null, resultNote: null, closedAt: null, closedById: null } });
        return tell(tx, job, `${what}; the job is open again`, reason, input.userId, now);
      }
      return tell(tx, job, what, reason, input.userId, now);
    }
    await tx.planChange.create({ data: { machine: b.machine.code, part: b.bom.fgItem.code, what, reason, userId: input.userId, createdAt: now } });
    return { machine: b.machine.code, part: b.bom.fgItem.code, what };
  }, { timeout: 30_000 });
}

// ── Started ──

/**
 * Someone at the machine started the job. Before its planned time, the job moves up to now, when its machine is free, and the planner is
 * told. After its planned time has passed it runs from now for as long as it was planned, and the jobs behind it wait. It needs its material: the store must have given some of each. Pressing Start is not needed to book: parts booked on a job show it ran (`hasStarted`), only the exact time isn't known.
 */
export async function startJob(id: string, userId?: string, db: Db = defaultDb, now = new Date()): Promise<PlanNews | null> {
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const slot = await openSlot(tx, id), planned = slot.startAt.getTime(), made = await madeFor(tx, slot);
    if (hasStarted(planned, slot.startedAt?.getTime() ?? null, made)) throw new DomainError(slot.startedAt ? `This job was already started, ${fmtMoment(slot.startedAt.getTime())}.` : "Parts are already booked for this job, so it has started.");
    const noMaterial = notGivenText((await startMaterials([slot], tx)).get(id) ?? []);
    if (noMaterial) throw new DomainError(noMaterial);
    // Two jobs can't run on one machine: the one on it has to be answered first.
    const others = await tx.planSlot.findMany({ where: { machineId: slot.machineId, kind: "JOB", result: null, id: { not: id }, startAt: { lte: now }, endAt: { gt: now } }, include: slotSelect });
    const on = await partsMade(others, tx), running = others.find((o) => hasStarted(o.startAt.getTime(), o.startedAt?.getTime() ?? null, on.get(o.id) ?? 0));
    if (running) throw new DomainError(`${runLabel(running.runNo)} is still running on ${slot.machine.code}. Mark it done or not done first.`);
    let news: PlanNews | null = null;
    if (planned > now.getTime()) {
      let moved = 0;
      await changeIn(tx, now, async (ctx) => {
        checkFit(ctx, slot.machineId, slot.fgItemId);
        const cur = moveRun(ctx, id, slot.machineId, now.getTime());
        if (cur.runs.find((r) => r.id === id)!.start > soonest(now.getTime())) throw new DomainError(`${slot.machine.code} has something else planned until then. Mark that job done or not done first, or change this job.`);
        await checkMove(tx, ctx, cur, id);
        moved = shifted(ctx, cur, id);
        return { ...cur, runs: cur.runs.map((r) => (r.id === id ? { ...r, start: now.getTime() } : r)) }; // the plan works in steps of 5 minutes; it started now
      }, userId);
      news = await tell(tx, slot, `Started early, was planned for ${fmtMoment(planned)}${andLater(moved)}`, "Production started it", userId, now);
    }
    if (slot.endAt <= now) {
      const length = slot.endAt.getTime() - planned, end = now.getTime() + length;
      let moved = 0;
      await changeIn(tx, now, (ctx) => {
        checkFit(ctx, slot.machineId, slot.fgItemId);
        checkBlocks(ctx, slot, end, "Do it first, or change the plan.");
        const next = extendRun(ctx, id, end);
        moved = shifted(ctx, next, id);
        return { ...next, runs: next.runs.map((r) => (r.id === id ? { ...r, start: now.getTime() } : r)) };
      }, userId, new Date(slot.endAt.getTime() - 1));
      news = await tell(tx, slot, `Started late, was planned for ${fmtMoment(planned)}${andLater(moved)}`, "Production started it", userId, now);
    }
    await tx.planSlot.update({ where: { id }, data: { startedAt: now, startedById: userId } });
    return news;
  }, { timeout: 30_000 });
}

/** A job can't run on into maintenance or a trial that is still to come (or on now) on its machine. */
function checkBlocks(ctx: PlanContext, slot: Slot, end: number, hint: string, fields?: string[]) {
  if (ctx.runs.some((r) => r.machineId === slot.machineId && r.kind !== "JOB" && r.start > slot.startAt.getTime() && r.start < end && r.end > ctx.now)) throw new DomainError(`${slot.machine.code} is blocked for maintenance or a trial before then. ${hint}`, fields);
}

/** Takes back a Start pressed by mistake, while no parts are booked. The job keeps its place on the plan. */
export async function undoStart(id: string, db: Db = defaultDb): Promise<void> {
  await db.$transaction(async (tx) => {
    await lockPlan(tx);
    const slot = await openSlot(tx, id);
    if (!slot.startedAt) throw new DomainError("This job isn't started. Refresh the page.");
    if ((await madeFor(tx, slot)) > 0) throw new DomainError("Parts are booked for this job, so it has started.");
    await tx.planSlot.update({ where: { id }, data: { startedAt: null, startedById: null } });
  });
}

// ── Done or not done ──

interface Close { result: "DONE" | "NOT_DONE"; reason?: string; userId?: string }

/** Marks the job and frees its machine from now on; jobs behind it move up. Parts not made go back to the Planner's list by themselves. */
async function closeIn(tx: Tx, slot: Slot, made: number, input: Close, now: Date): Promise<PlanNews | null> {
  const short = made < (slot.qty ?? 0), notDone = input.result === "NOT_DONE";
  if (!notDone && slot.startAt > now) throw new DomainError("This job hasn't started yet, so it can't be done.");
  if (!notDone && made === 0) throw new DomainError("No parts are booked for this job yet. Book the production, or mark it not done.");
  const note = notDone || short ? why(input.reason) : input.reason?.trim().slice(0, 300) || null;
  if (slot.endAt > now) await changeIn(tx, now, (ctx) => endRun(ctx, slot.id));
  await tx.planSlot.update({ where: { id: slot.id }, data: { result: input.result, resultNote: note, closedAt: now, closedById: input.userId } });
  return note && (notDone || short) ? tell(tx, slot, `${notDone ? "Not done" : "Finished early"}: ${n(made)} of ${n(slot.qty ?? 0)} made`, note, input.userId, now) : null;
}
export async function closeJob(id: string, input: Close, db: Db = defaultDb, now = new Date()) {
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const slot = await openSlot(tx, id);
    return closeIn(tx, slot, await madeFor(tx, slot), input, now);
  }, { timeout: 30_000 });
}

/** Takes back "done" or "not done". A job that never started goes back on its machine as soon as it can run. */
export async function reopenJob(id: string, userId?: string, db: Db = defaultDb, now = new Date()): Promise<PlanNews | null> {
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const slot = await jobSlot(tx, id);
    if (!slot.result) throw new DomainError("This job is already open.");
    const never = slot.startAt.getTime() === slot.endAt.getTime();
    if (never) {
      await changeIn(tx, now, (ctx) => {
        const part = checkFit(ctx, slot.machineId, slot.fgItemId);
        const runs = ctx.runs.map((r) => (r.id === id ? { ...r, mouldId: part.mouldId } : r));
        return moveRun({ ...ctx, runs }, id, slot.machineId, now.getTime());
      }, userId, new Date(slot.startAt.getTime() - 1));
    }
    await tx.planSlot.update({ where: { id }, data: { result: null, resultNote: null, closedAt: null, closedById: null } });
    return never || slot.result === "NOT_DONE" ? tell(tx, slot, "Opened again", "It was marked not done by mistake", userId, now) : null;
  }, { timeout: 30_000 });
}

// ── Changing the plan from the floor ──

/** How many other jobs got another time. */
const shifted = (before: PlanContext, after: PlanContext, id: string) => {
  const old = new Map(before.runs.map((r) => [r.id, r]));
  return after.runs.filter((r) => r.id !== id && old.has(r.id) && old.get(r.id)!.start !== r.start).length;
};
const andLater = (k: number) => (k ? `. ${k} later job${k === 1 ? "" : "s"} moved` : "");

export interface EditJob { id: string; machineId: string; start: number | null; qty: number; reason: string; userId?: string }

/**
 * Another machine, start or quantity. A job with parts already booked can't move as a whole: what is made stays with it, and the rest
 * becomes a new job on the other machine.
 */
export async function editJob(input: EditJob, db: Db = defaultDb, now = new Date()): Promise<PlanNews> {
  checkQty(input.qty);
  if (input.start !== null) checkTime(input.start);
  const reason = why(input.reason);
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const slot = await openSlot(tx, input.id), made = await madeFor(tx, slot), started = slot.startAt <= now;
    if (slot.endAt <= now) throw new DomainError("This job's time is over. Give it more time, or mark it done or not done.");
    if (input.qty <= made) throw new DomainError(`${n(made)} parts are already made. Mark the job done instead.`, ["qty"]);
    const moved = input.machineId !== slot.machineId, later = input.start !== null && Math.abs(input.start - slot.startAt.getTime()) >= 60_000;
    if (later && made > 0 && !moved) throw new DomainError("Parts are already booked for this job, so its start can't change.", ["start"]);
    const split = moved && made > 0, said: string[] = [];
    if (input.qty !== slot.qty) said.push(`Quantity ${n(input.qty)}, was ${n(slot.qty ?? 0)}`);
    let to = slot.machine.code, others = 0, begins = 0;
    await changeIn(tx, now, async (ctx) => {
      if (input.qty > (slot.qty ?? 0)) await checkMaterials(tx, ctx, changeQty(ctx, slot.id, input.qty), [slot.id]);
      let cur = input.qty === slot.qty || split ? ctx : changeQty(ctx, slot.id, input.qty);
      if (moved || later) {
        const part = checkFit(ctx, input.machineId, slot.fgItemId), start = input.start ?? now.getTime();
        to = ctx.machines.find((m) => m.id === input.machineId)!.code;
        cur = split
          ? insertRun(endRun(cur, slot.id), { ...runOf(slot), id: "new:rest", machineId: input.machineId, start, end: start, setupMin: 0, qty: input.qty - made, mouldId: part.mouldId, note: `Rest of the job from ${slot.machine.code}` })
          : moveRun(cur, slot.id, input.machineId, start);
        if (!split) await checkMove(tx, ctx, cur, slot.id);
        begins = cur.runs.find((r) => r.id === (split ? "new:rest" : slot.id))!.start;
      }
      others = shifted(ctx, cur, slot.id);
      return cur;
    }, input.userId);
    // On another machine, or at a later time, it has yet to start there.
    if (slot.startedAt && !split && (moved || begins > now.getTime() + 60_000)) await tx.planSlot.update({ where: { id: slot.id }, data: { startedAt: null, startedById: null } });
    if (split) {
      await tx.planSlot.update({ where: { id: slot.id }, data: { result: "NOT_DONE", resultNote: `Rest moved to ${to}: ${reason}`, closedAt: now, closedById: input.userId } });
      said.push(`${n(made)} made, the other ${n(input.qty - made)} moved to ${to}, starting ${fmtMoment(begins)}`);
    } else if (moved) said.push(`Moved to ${to}, starting ${fmtMoment(begins)}`);
    else if (later && Math.abs(begins - slot.startAt.getTime()) >= 60_000) said.push(`Starts ${fmtMoment(begins)}, was ${fmtMoment(slot.startAt.getTime())}`);
    if (said.length === 0) throw new DomainError(later && !started ? "The machine is busy until then, so the start stays the same." : "Nothing is changed yet.");
    return tell(tx, slot, said.join(". ") + andLater(others), reason, input.userId, now);
  }, { timeout: 30_000 });
}

/** The job runs longer than planned. Jobs behind it on the machine wait. */
export async function giveMoreTime(input: { id: string; end: number; reason: string; userId?: string }, db: Db = defaultDb, now = new Date()): Promise<PlanNews> {
  checkTime(input.end);
  if (input.end <= now.getTime()) throw new DomainError("Choose a finish time that is still to come.", ["end"]);
  if (input.end > now.getTime() + 30 * DAY) throw new DomainError("That is more than 30 days away. Check the date.", ["end"]);
  const reason = why(input.reason);
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const slot = await openSlot(tx, input.id);
    if (slot.startAt > now) throw new DomainError("This job hasn't started. Change its start or quantity instead.");
    if (input.end <= slot.endAt.getTime()) throw new DomainError(`It already has until ${fmtMoment(slot.endAt.getTime())}. Choose a later time.`, ["end"]);
    const begun = await tx.planSlot.findMany({ where: { machineId: slot.machineId, startAt: { gt: slot.startAt, lt: now } }, include: slotSelect });
    const made = await partsMade(begun, tx);
    if (begun.some((b) => hasStarted(b.startAt.getTime(), b.startedAt?.getTime() ?? null, made.get(b.id) ?? 0) || (b.kind !== "JOB" && b.endAt > now))) throw new DomainError(`Something else has already started on ${slot.machine.code} after this job. Mark this one done or not done.`);
    let others = 0;
    await changeIn(tx, now, (ctx) => {
      checkBlocks(ctx, slot, input.end, "Choose an earlier finish.", ["end"]);
      const next = extendRun(ctx, slot.id, input.end);
      others = shifted(ctx, next, slot.id);
      return next;
    }, input.userId, new Date(Math.min(now.getTime(), slot.endAt.getTime() - 1)));
    return tell(tx, slot, `Needs until ${fmtMoment(input.end)}${andLater(others)}`, reason, input.userId, now);
  }, { timeout: 30_000 });
}

// ── Reading it ──

export interface JobLine extends PlannedJob {
  run: string; // RUN-42
  part: string; name: string; mould: string; po: string; made: number; note: string | null; closedAt: number | null; never: boolean;
  startedAt: number | null; startedBy: string | null; // when Start was pressed, and by whom; null with parts made = it ran, nobody pressed it
  material: StartMaterial[]; // what the store has given for it; Start waits for some of each
  needs: JobNeeds | null; // what it is short of, and the deliveries it waits for
}

/** The jobs production works from in these days, the counts for today, and the machines with nothing in them. */
export async function productionPlan(range: Range, db: Db = defaultDb, now = new Date(), loaded?: Awaited<ReturnType<typeof loadPlan>>): Promise<{ jobs: JobLine[]; today: Record<JobStatus, number>; unanswered: number; /** Jobs that are behind, or whose time came without a Start. */ late: number; /** Of those, the ones from before today. */ missed: number; idle: string[] }> {
  const t = now.getTime(), { to } = rangeOf(range, t), today = rangeOf("today", t), past = rangeOf("past", t);
  const slots = await db.planSlot.findMany({
    where: {
      kind: "JOB", fgItemId: { not: null },
      OR: [
        { startAt: { lt: new Date(Math.max(to, today.to)) }, endAt: { gt: new Date(past.from) } }, { closedAt: { gte: new Date(today.from) } },
      ],
    },
    include: { ...slotSelect, mould: { select: { code: true } } },
  });
  const starters = slots.flatMap((s) => s.startedById ?? []);
  const [made, shiftMin, plan, parts, given, users] = await Promise.all([
    partsMade(slots, db), getShiftMinutes(db), loaded ?? loadPlan(db, now),
    db.item.findMany({ where: { id: { in: slots.map((s) => s.fgItemId!) } }, select: { id: true, code: true, name: true } }), startMaterials(slots.filter((s) => !s.closedAt), db),
    starters.length ? db.user.findMany({ where: { id: { in: starters } }, select: { id: true, name: true } }) : [],
  ]);
  const labels = await jobLabels(plan, slots.map((s) => ({ planSlotId: s.id, machineId: s.machineId })), db), part = new Map(parts.map((p) => [p.id, p])), needs = await needsOnPlan(plan.ctx, db);
  const all = slots.map((s) => {
    const run = runOf(s), got = made.get(s.id) ?? 0, closedAt = s.closedAt?.getTime() ?? null, begun = s.startedAt?.getTime() ?? null, startedAt = begun !== null && hasStarted(run.start, begun, 0) ? begun : null;
    const line: JobLine = {
      id: s.id, run: runLabel(s.runNo), machineId: s.machineId, machine: s.machine.code, part: part.get(s.fgItemId!)?.code ?? "?", name: part.get(s.fgItemId!)?.name ?? "", mould: s.mould?.code ?? plan.ctx.parts[s.fgItemId!]?.mould ?? "—",
      po: labels.get(s.id)?.po ?? "stock", start: run.start, end: run.end, setupMin: run.setupMin, qty: s.qty ?? 0, made: got, status: jobStatus(run, s.result, got, t, shiftMin, begun), note: s.resultNote, closedAt, never: run.start === run.end, startedAt, startedBy: startedAt ? users.find((u) => u.id === s.startedById)?.name ?? null : null, material: given.get(s.id) ?? [], needs: s.closedAt ? null : needs.get(s.id) ?? null,
    };
    return { line, in: (r: Range) => inRange({ start: run.start, end: run.end, closedAt }, r, t) };
  });
  const counts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, 0])) as Record<JobStatus, number>;
  for (const j of all) if (j.in("today")) counts[j.line.status]++;
  const missed = all.filter((j) => j.line.status === "notStarted" && j.in("past") && !j.in("today")).length;
  const jobs = all.filter((j) => j.in(range)).map((j) => j.line), busy = new Set(jobs.map((j) => j.machineId));
  return { jobs, today: counts, unanswered: all.filter((j) => j.in("past") && j.line.status === "over").length, late: counts.behind + counts.notStarted + missed, missed, idle: plan.ctx.machines.filter((m) => !busy.has(m.id)).map((m) => m.code) };
}

export interface FeedLine { itemId: string; code: string; name: string; uom: string; regrind: boolean; pct: number | null; lots: string[] }
/** What the job is moulded from, with the lots the store gave this machine in the last two weeks (the newest first). */
export async function jobFeed(id: string, db: Db = defaultDb, now = new Date()): Promise<{ bomId: string; cavities: number; partWeightG: number; runnerWeightG: number; feed: FeedLine[] } | null> {
  const slot = await db.planSlot.findUnique({ where: { id } });
  const bom = slot?.fgItemId ? await db.bom.findUnique({ where: { fgItemId: slot.fgItemId }, include: { mould: true, lines: { where: { kind: { in: ["RESIN", "MASTERBATCH"] } }, include: { item: true } }, alternates: { where: { kind: "REGRIND", itemId: { not: null } }, include: { item: true } } } }) : null;
  if (!slot || !bom) return null;
  // The default blend, then the regrind the BOM allows in place of its resin ("only if used").
  const feed = [
    ...bom.lines.map((l) => ({ itemId: l.itemId, item: l.item, regrind: false, pct: l.pct === null ? null : Number(l.pct), order: l.kind === "RESIN" ? 0 : 1 })),
    ...bom.alternates.map((a) => ({ itemId: a.itemId!, item: a.item!, regrind: true, pct: a.maxPct === null ? null : Number(a.maxPct), order: 2 })),
  ].sort((a, b) => a.order - b.order);
  // Lots of an approved grade that is a Materials item of its own are listed under the material they replace.
  const gradeAlts = await db.bomAlternate.findMany({ where: { bomId: bom.id, kind: "GRADE", gradeId: { not: null } }, select: { gradeId: true } });
  const gradeItems = await gradeItemsOf(db, gradeAlts.map((a) => a.gradeId!));
  const asBom = (itemId: string) => gradeItems.get(itemId)?.forItemId ?? itemId;
  const given = (await db.issueLine.findMany({
    where: { issuedAt: { gte: new Date(now.getTime() - 14 * DAY) }, lot: { itemId: { in: [...feed.map((l) => l.itemId), ...gradeItems.keys()] } }, requestLine: { request: { OR: [{ planSlotId: id }, { machineId: slot.machineId }] } } },
    orderBy: { issuedAt: "desc" }, select: { lot: { select: { itemId: true, lotNumber: true } } },
  })).map((g) => ({ lot: { ...g.lot, itemId: asBom(g.lot.itemId) } }));
  return {
    bomId: bom.id, cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG: Number(bom.mould.runnerWeightG ?? 0),
    feed: feed.map((l) => ({
      itemId: l.itemId, code: l.item.code, name: l.item.name, uom: l.item.uom, regrind: l.regrind, pct: l.pct,
      lots: [...new Set(given.filter((g) => g.lot.itemId === l.itemId).map((g) => g.lot.lotNumber))].slice(0, 10),
    })),
  };
}

export interface PlanChangeRow { id: string; machine: string; part: string; what: string; reason: string; who: string; at: number }
/** What the Planner reads on Planning: changes production made that nobody has marked seen. */
export async function unseenChanges(db: Db = defaultDb): Promise<PlanChangeRow[]> {
  return named(await db.planChange.findMany({ where: { seenAt: null }, orderBy: { createdAt: "desc" }, take: 100 }), db);
}
async function named(rows: PlanChange[], db: Db): Promise<PlanChangeRow[]> {
  const users = new Map((await db.user.findMany({ where: { id: { in: rows.flatMap((r) => r.userId ?? []) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => ({ id: r.id, machine: r.machine, part: r.part, what: r.what, reason: r.reason, who: users.get(r.userId ?? "") ?? "Production", at: r.createdAt.getTime() }));
}
/** Every change production made to one job, seen by the Planner or not, newest first. */
export async function jobChanges(jobId: string, db: Db = defaultDb): Promise<PlanChangeRow[]> {
  return named(await db.planChange.findMany({ where: { planSlotId: jobId }, orderBy: { createdAt: "desc" } }), db);
}
/** Only the ones that were on the screen: a change that came in meanwhile stays. */
export const markSeen = (ids: string[], db: Db = defaultDb, now = new Date()) => db.planChange.updateMany({ where: { id: { in: ids }, seenAt: null }, data: { seenAt: now } });

export interface JobOutcome { made: number; started: boolean; result: "DONE" | "NOT_DONE" | null; note: string | null }
/** What production has booked and said for the jobs on the plan board. */
export async function jobOutcomes(ids: string[], db: Db = defaultDb): Promise<Record<string, JobOutcome>> {
  const slots = await db.planSlot.findMany({ where: { id: { in: ids }, kind: "JOB" } }), made = await partsMade(slots, db);
  return Object.fromEntries(slots.map((s) => [s.id, { made: made.get(s.id) ?? 0, started: hasStarted(s.startAt.getTime(), s.startedAt?.getTime() ?? null, made.get(s.id) ?? 0), result: s.result, note: s.resultNote }]));
}
