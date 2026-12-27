import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { forMoulding } from "./bom-math";
import { neededBefore, shortBy } from "@/lib/bom-need";
import { askLimit, jobNeed, toCome, type JobNeed, type JobRequest } from "@/lib/job-materials";
import { partsLeft } from "@/lib/machine-plan";
import { coverPart, ordersOf, type Cover, type OrderShare } from "@/lib/plan-orders";
import { DAY, HOUR, plantDay } from "@/lib/plant-time";
import { basePo } from "@/lib/po-key";
import { bomRows, PLAN_DAYS, type BomRow } from "./bom-view";
import { DomainError, nextNumber } from "./inventory";
import { lockPlan, planContext, planJobs, runOf, type PlanPoWeek } from "./planning";

type Db = PrismaClient;

// Material for the jobs on the machine plan: customer PO -> the planner's plan -> BOM -> request -> the store. The production lead
// sends each request; nothing is asked for on its own, because plans move. lib/job-materials.ts works out the quantities.

const requestSelect = {
  id: true, requestNumber: true, status: true, parts: true, jobQty: true, machineId: true, planSlotId: true, reason: true,
  lines: { select: { itemId: true, qty: true, issuedQty: true } },
} satisfies Prisma.MaterialRequestSelect;
const toRequest = (r: Prisma.MaterialRequestGetPayload<{ select: typeof requestSelect }>): JobRequest => ({
  id: r.id, number: r.requestNumber, status: r.status as JobRequest["status"], parts: r.parts ?? 0, jobQty: r.jobQty ?? 0,
  lines: r.lines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), issued: Number(l.issuedQty) })),
});
/** Requests for a job that count as asked. One for more than the job needs (with a reason) is still for the job. */
const forJob = { status: { not: "CANCELLED" as const }, parts: { not: null } };

export interface JobRow extends JobNeed {
  id: string; machine: string; start: number; end: number; running: boolean; qty: number;
  part: { code: string; name: string; mould: string };
  orders: OrderShare<PlanPoWeek>[]; spare: number; pos: string[]; po: string;
  stock: Record<string, number>; before: Record<string, number>;  // usable in the stores, and what the jobs before this one still take
  short: { code: string; name: string; qty: number; uom: string }[];
  requests: JobRequest[];
  extras: { id: string; number: string; status: JobRequest["status"]; reason: string }[]; // asked for on top of what the job needs
  sentTo: string | null; // the machine the material was asked for, when the planner has since moved the job
}
/** What the store reads on a request: the job it is for. */
export interface JobLabel { machine: string; part: string; start: number; end: number; po: string; moved: boolean } // po: "stock" when no order needs it

const poLabel = (all: string[]) => all.length === 0 ? "stock" : all.length > 2 ? `${all[0]} and ${all.length - 1} more` : all.join(", ");

/** The plan and the orders, read once for a page. */
export async function loadPlan(db: Db = defaultDb, now = new Date()) {
  const [ctx, { poWeeks, stock }] = await Promise.all([planContext(db, now), planJobs(db, now)]);
  const covers = new Map<string, Cover<PlanPoWeek>>();
  const ordersFor = (id: string, fgItemId: string) => {
    const cover = covers.get(fgItemId) ?? covers.set(fgItemId, coverPart(ctx, fgItemId, poWeeks[fgItemId], stock[fgItemId])).get(fgItemId)!;
    const orders = ordersOf(cover, id);
    const pos = [...new Set(orders.map((o) => o.shares[0].delivery.poNo ?? o.shares[0].delivery.customer))];
    return { orders, spare: cover.spare.get(id) ?? 0, pos, po: poLabel(pos) };
  };
  return { ctx, ordersFor };
}
type Plan = Awaited<ReturnType<typeof loadPlan>>;

/** The jobs running now or starting in the next 7 days, in the order they start, with what each still needs from the stores. */
export async function jobMaterials(plan: Plan, db: Db = defaultDb): Promise<{ jobs: JobRow[]; today: string; now: number }> {
  const { ctx, ordersFor } = plan, now = ctx.now;
  const runs = ctx.runs.filter((r) => r.kind === "JOB" && r.fgItemId && r.qty && r.end > now && r.start < now + PLAN_DAYS * DAY).sort((a, b) => a.start - b.start);
  const [{ all }, rows] = await Promise.all([
    bomRows(db, new Date(now)),
    db.materialRequest.findMany({ where: { planSlotId: { in: runs.map((r) => r.id) }, status: forJob.status }, orderBy: { createdAt: "asc" }, select: requestSelect }),
  ]);
  const boms = new Map<string, BomRow>(all.map((b) => [b.fgItemId, b])), code = new Map(ctx.machines.map((m) => [m.id, m.code]));
  const jobs = runs.flatMap((run): JobRow[] => {
    const bom = boms.get(run.fgItemId!);
    if (!bom) return [];
    const all = rows.filter((r) => r.planSlotId === run.id), mine = all.filter((r) => r.parts !== null), requests = mine.map(toRequest);
    const sentTo = mine.at(-1)?.machineId;
    return [{
      ...jobNeed(bom, run.qty!, partsLeft(run, now), requests), ...ordersFor(run.id, run.fgItemId!),
      id: run.id, machine: code.get(run.machineId) ?? "?", start: run.start, end: run.end, running: run.start <= now, qty: run.qty!,
      part: { code: bom.code, name: bom.name, mould: bom.mould }, stock: bom.stock, before: {}, short: [], requests,
      extras: all.filter((r) => r.parts === null).map((r) => ({ id: r.id, number: r.requestNumber, status: r.status as JobRequest["status"], reason: r.reason ?? "" })),
      sentTo: sentTo && sentTo !== run.machineId ? code.get(sentTo) ?? null : null,
    }];
  });
  const coming = jobs.map((j) => j.lines.map((l) => ({ line: l.line, qty: toCome(l), packs: null })));
  const { before } = neededBefore(coming);
  jobs.forEach((j, i) => {
    j.before = Object.fromEntries(before[i]);
    j.short = coming[i].flatMap(({ line, qty }) => { const s = shortBy(qty, j.stock[line.itemId] ?? 0, before[i].get(line.itemId) ?? 0); return s > 0 ? [{ code: line.code, name: line.name, qty: s, uom: line.uom }] : []; });
  });
  return { jobs, today: plantDay(now), now };
}

/** The jobs behind these requests, finished ones too. `requests` says which machine each was asked for, and for which POs. */
export async function jobLabels(plan: Plan, requests: { planSlotId: string | null; machineId: string | null; poNumbers?: string[] }[], db: Db = defaultDb): Promise<Map<string, JobLabel>> {
  const askedAt = new Map(requests.flatMap((r) => (r.planSlotId ? [[r.planSlotId, r.machineId] as const] : [])));
  const askedPos = new Map(requests.flatMap((r) => (r.planSlotId && r.poNumbers?.length ? [[r.planSlotId, r.poNumbers] as const] : [])));
  if (askedAt.size === 0) return new Map();
  const slots = await db.planSlot.findMany({
    where: { id: { in: [...askedAt.keys()] } },
    include: { machine: { select: { code: true } }, demandLine: { select: { customerRef: true, customerPo: { select: { poNumber: true } } } } },
  });
  const parts = new Map((await db.item.findMany({ where: { id: { in: slots.flatMap((s) => s.fgItemId ?? []) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  return new Map(slots.map((s) => {
    const live = s.endAt.getTime() > plan.ctx.now && s.fgItemId;
    const picked = s.demandLine?.customerPo?.poNumber ?? basePo(s.demandLine?.customerRef ?? null);
    const pos = live ? plan.ordersFor(s.id, s.fgItemId!).pos : []; // the plan can change; once the job is done, what the request kept
    return [s.id, {
      machine: s.machine.code, part: parts.get(s.fgItemId ?? "") ?? "?", start: s.startAt.getTime(), end: s.endAt.getTime(),
      po: poLabel(pos.length ? pos : askedPos.get(s.id) ?? (picked ? [picked] : [])), moved: !!askedAt.get(s.id) && askedAt.get(s.id) !== s.machineId,
    }];
  }));
}

export interface AskForJob {
  planSlotId: string;
  seen: { requests: number; jobQty: number }; // what the screen showed, so two people don't ask twice or for an old quantity
  lines: { itemId: string; qty: number }[]; reason?: string; userId?: string;
}

/** The customer POs a job is for right now, to keep on its requests. */
async function jobPos(db: Db, now: Date) {
  const plan = await loadPlan(db, now);
  return (slot: { id: string; fgItemId: string }) => plan.ordersFor(slot.id, slot.fgItemId).pos;
}

/** A running job needs less by the minute. What the screen suggested up to an hour ago still counts as what the job needs. */
const SEEN_FOR = HOUR;

/** The job, what it needs now, and the most it can ask for without a reason. Refuses one that changed since the screen was opened. Runs under the plan lock. */
async function openJob(tx: Prisma.TransactionClient, input: Pick<AskForJob, "planSlotId" | "seen">, now: Date) {
  const slot = await tx.planSlot.findUnique({ where: { id: input.planSlotId } });
  if (!slot || slot.kind !== "JOB" || !slot.fgItemId || !slot.qty || slot.endAt <= now) throw new DomainError("That job is no longer on the machine plan. Refresh the page.");
  if (slot.qty !== input.seen.jobQty) throw new DomainError(`The planner changed this job to ${slot.qty.toLocaleString("en-IN")} parts. Refresh the page to see what it needs now.`);
  const requests = (await tx.materialRequest.findMany({ where: { planSlotId: slot.id, ...forJob }, orderBy: { createdAt: "asc" }, select: requestSelect })).map(toRequest);
  if (requests.length !== input.seen.requests) throw new DomainError("The requests for this job have changed since you opened it. Refresh the page.");
  const bom = await tx.bom.findUnique({ where: { fgItemId: slot.fgItemId }, include: { mould: true, lines: { include: { item: true } } } });
  if (!bom) throw new DomainError("That part has no BOM, so there are no materials to ask for.");
  const spec = {
    cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG: Number(bom.mould.runnerWeightG ?? 0),
    lines: forMoulding(bom.lines).map((l) => ({ // the job's own material: what the press uses; assembly and packing come later
      itemId: l.itemId, code: l.item.code, name: l.item.name, category: l.item.category, kind: l.kind, uom: l.item.uom,
      pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart), packSize: l.item.packSize === null ? null : Number(l.item.packSize),
    })),
  };
  const needAt = (ms: number) => jobNeed(spec, slot.qty!, partsLeft(runOf(slot), ms), requests);
  return { slot: { id: slot.id, machineId: slot.machineId, fgItemId: slot.fgItemId, qty: slot.qty }, need: needAt(now.getTime()), limit: needAt(now.getTime() - SEEN_FOR) };
}

const createRequest = async (tx: Prisma.TransactionClient, { slot, need }: Awaited<ReturnType<typeof openJob>>, lines: { itemId: string; qty: number }[], poNumbers: string[], reason: string | null, userId?: string) =>
  tx.materialRequest.create({ data: {
    requestNumber: await nextNumber(tx, "MR", "materialRequest"), machineId: slot.machineId, requestedById: userId,
    planSlotId: slot.id, fgItemId: slot.fgItemId, parts: need.parts, jobQty: slot.qty, poNumbers, reason, lines: { create: lines },
  } });

/** Sends the store one request for a planned job's materials. Asking for more than the job needs takes a reason. */
export async function askForJob(input: AskForJob, db: Db = defaultDb, now = new Date()) {
  const lines = input.lines.filter((l) => l.qty !== 0);
  if (lines.some((l) => !Number.isFinite(l.qty) || l.qty < 0)) throw new DomainError("Quantities must be above 0.", ["qty"]);
  if (lines.length === 0) throw new DomainError("Enter how much you need of at least one material.", ["qty"]);
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new DomainError("Each material can be on a request once.");
  const posOf = await jobPos(db, now);
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const job = await openJob(tx, input, now);
    const reason = input.reason?.trim().slice(0, 300) || null;
    for (const l of lines) {
      const row = job.limit.lines.find((x) => x.line.itemId === l.itemId);
      if (!row) throw new DomainError("That material isn't in this part's BOM. Ask for it as an extra request.");
      if (l.qty > askLimit(row) + 1e-9 && !reason) throw new DomainError(`${row.line.name}: the job needs ${askLimit(row)} ${row.line.uom} more. Say why you need ${l.qty}.`, ["reason"]);
    }
    return createRequest(tx, job, lines, posOf(job.slot), reason, input.userId);
  });
}

const MAX_JOBS = 100;
/**
 * Asks for several planned jobs at once: what each needs now, one request per job so every issue stays with its machine and PO.
 * All of them are sent or none is. Quantities aren't taken from the screen; to change one, the lead opens that job.
 */
export async function askForJobs(input: { jobs: Pick<AskForJob, "planSlotId" | "seen">[]; userId?: string }, db: Db = defaultDb, now = new Date()) {
  const { jobs } = input;
  if (jobs.length === 0) throw new DomainError("Pick at least one job.");
  if (jobs.length > MAX_JOBS) throw new DomainError(`Ask for up to ${MAX_JOBS} jobs at a time.`);
  if (new Set(jobs.map((j) => j.planSlotId)).size !== jobs.length) throw new DomainError("Each job can be picked once.");
  const posOf = await jobPos(db, now);
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const sent = [];
    for (const j of jobs) {
      const job = await openJob(tx, j, now);
      const lines = job.need.lines.filter((l) => l.ask > 0).map((l) => ({ itemId: l.line.itemId, qty: l.ask }));
      if (lines.length === 0) throw new DomainError("One of these jobs doesn't need anything more. Refresh the page.");
      sent.push(await createRequest(tx, job, lines, posOf(job.slot), null, input.userId));
    }
    return sent;
  }, { timeout: 30_000 });
}

/**
 * Material on top of what a planned job needs (a split sack, start-up scrap): always with a reason, and always for a job, so it counts
 * against that product and its customer PO. Usually a material in the BOM; purge or a consumable is fine too. It has no `parts`, so
 * it never counts as having asked for the job's own material.
 */
export async function askExtra(input: { planSlotId: string; lines: { itemId: string; qty: number }[]; reason: string; userId?: string }, db: Db = defaultDb, now = new Date()) {
  const lines = input.lines.filter((l) => l.qty !== 0);
  if (lines.some((l) => !Number.isFinite(l.qty) || l.qty < 0)) throw new DomainError("Quantities must be above 0.", ["qty"]);
  if (!input.planSlotId) throw new DomainError("Choose the product and PO it is for.", ["planSlotId"]);
  if (lines.length === 0) throw new DomainError("Enter how much you need of at least one material.", ["qty"]);
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new DomainError("Each material can be on a request once.");
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) throw new DomainError("Say why you need it.", ["reason"]);
  const posOf = await jobPos(db, now);
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const slot = await tx.planSlot.findUnique({ where: { id: input.planSlotId } });
    if (!slot || slot.kind !== "JOB" || !slot.fgItemId || slot.endAt <= now) throw new DomainError("That job is no longer on the machine plan. Refresh the page.");
    const known = await tx.item.count({ where: { id: { in: lines.map((l) => l.itemId) }, active: true, category: { notIn: ["FG", "RETURNABLE"] } } });
    if (known !== lines.length) throw new DomainError("One of these materials isn't kept in the stores.");
    return tx.materialRequest.create({ data: {
      requestNumber: await nextNumber(tx, "MR", "materialRequest"), machineId: slot.machineId, requestedById: input.userId,
      planSlotId: slot.id, fgItemId: slot.fgItemId, poNumbers: posOf({ id: slot.id, fgItemId: slot.fgItemId }), reason, lines: { create: lines },
    } });
  });
}

/** Takes back a request the store hasn't started on. */
export async function cancelRequest(id: string, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const r = await tx.materialRequest.findUniqueOrThrow({ where: { id } });
    // A later request was worked out as "what else is needed" after this one, so they come off in turn.
    if (r.planSlotId && r.parts !== null && await tx.materialRequest.count({ where: { planSlotId: r.planSlotId, ...forJob, createdAt: { gt: r.createdAt } } })) throw new DomainError("Cancel this job's latest request first.");
    const { count } = await tx.materialRequest.updateMany({ where: { id, status: "OPEN", lines: { every: { issuedQty: 0 } } }, data: { status: "CANCELLED" } });
    if (count === 0) throw new DomainError("The store has already given material for that request, so it can't be cancelled. Give back what you don't need.");
  });
}
