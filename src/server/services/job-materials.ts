import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { stageFor, type BomStage } from "./bom-math";
import { neededBefore, shortBy } from "@/lib/bom-need";
import { beyondNeed, lineKey, runLabel, runNeed, toCome, type JobLine, type JobNeed, type JobRequest } from "@/lib/job-materials";
import { partsLeft } from "@/lib/machine-plan";
import { coverPart, ordersOf, type Cover, type OrderShare } from "@/lib/plan-orders";
import { DAY, HOUR, plantDay } from "@/lib/plant-time";
import { basePo } from "@/lib/po-key";
import { assemblyRuns } from "./assembly-parts";
import { bomRows, PLAN_DAYS, type BomRow } from "./bom-view";
import { DomainError, nextNumber } from "./inventory";
import { idleJobs, missedJobs, partsMade } from "./parts-made";
import { lockPlan, planContext, planJobs, runOf, type PlanPoWeek } from "./planning";

type Db = PrismaClient;

// Material for the jobs on the machine plan: customer PO -> the planner's plan -> BOM -> request -> the store. The production lead
// sends each request; nothing is asked for on its own, because plans move. lib/job-materials.ts works out the quantities. A run can have
// several slips: moulding first, then assembly and packing as the parts get there (`JobRow.later`).

export const requestSelect = {
  id: true, requestNumber: true, status: true, parts: true, jobQty: true, machineId: true, planSlotId: true, reason: true, poNumbers: true,
  lines: { select: { itemId: true, qty: true, issuedQty: true, extraQty: true, stage: true, item: { select: { code: true, name: true, uom: true, category: true } } } },
} satisfies Prisma.MaterialRequestSelect;
export const toRequest = (r: Prisma.MaterialRequestGetPayload<{ select: typeof requestSelect }>): JobRequest => ({
  id: r.id, number: r.requestNumber, status: r.status as JobRequest["status"], parts: r.parts ?? 0, jobQty: r.jobQty ?? 0, reason: r.reason ?? "",
  lines: r.lines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), issued: Number(l.issuedQty), extra: Number(l.extraQty), stage: l.stage, ...l.item })),
});
const live = { status: { not: "CANCELLED" as const } };
/** How long after a run its assembly and packing material can still be asked for. */
const PAST_DAYS = 30;

export interface JobRow extends JobNeed {
  id: string; run: string; machine: string; start: number; end: number; running: boolean; /** Its time is over, or it was closed: only assembly and packing are still to come. */ ended: boolean; /** Its planned time passed and nobody started it: it still needs everything. */ missed?: boolean; qty: number;
  part: { code: string; name: string; mould: string };
  orders: OrderShare<PlanPoWeek>[]; spare: number; pos: string[]; po: string;
  stock: Record<string, number>; before: Record<string, number>;  // usable in the stores, and what the jobs before this one still take
  short: { code: string; name: string; qty: number; uom: string }[];
  later: JobLine[];       // what assembly and packing need, asked for when they get to it
  requests: JobRequest[]; // every slip of this run, oldest first
  sentTo: string | null; // the machine the material was asked for, when the planner has since moved the job
}
/** What the store reads on a request: the job it is for. */
export interface JobLabel { run: string; machine: string; part: string; start: number; end: number; po: string; moved: boolean } // po: "stock" when no order needs it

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

/** The jobs running now or starting in the next 7 days, and the ones whose time passed without a Start, in the order they start, with what each still needs from the stores. */
export async function jobMaterials(plan: Plan, db: Db = defaultDb): Promise<{ jobs: JobRow[]; today: string; now: number }> {
  const { ctx, ordersFor } = plan, now = ctx.now;
  const late = await missedJobs(db, new Date(now)), missed = new Set(late.map((s) => s.id)), labels = await jobLabels(plan, late.map((s) => ({ planSlotId: s.id, machineId: null })), db);
  const runs = [...late.map((s) => runOf(s)), ...ctx.runs.filter((r) => r.kind === "JOB" && r.fgItemId && r.qty && r.end > now && r.start < now + PLAN_DAYS * DAY)].sort((a, b) => a.start - b.start);
  const [{ all }, rows, numbers] = await Promise.all([
    bomRows(db, new Date(now)),
    db.materialRequest.findMany({ where: { planSlotId: { in: runs.map((r) => r.id) }, ...live }, orderBy: { createdAt: "asc" }, select: requestSelect }),
    db.planSlot.findMany({ where: { id: { in: runs.map((r) => r.id) } }, select: { id: true, runNo: true } }),
  ]);
  const no = new Map(numbers.map((s) => [s.id, s.runNo]));
  const boms = new Map<string, BomRow>(all.map((b) => [b.fgItemId, b])), code = new Map(ctx.machines.map((m) => [m.id, m.code]));
  const jobs = runs.flatMap((run): JobRow[] => {
    const bom = boms.get(run.fgItemId!);
    if (!bom) return [];
    const mine = rows.filter((r) => r.planSlotId === run.id), requests = mine.map(toRequest), sentTo = mine.at(-1)?.machineId, over = missed.has(run.id), po = labels.get(run.id)?.po ?? "stock";
    return [{
      ...runNeed(bom, { qty: run.qty!, left: over ? run.qty! : partsLeft(run, now), parts: run.qty! }, requests),
      ...(over ? { orders: [], spare: 0, pos: po === "stock" ? [] : [po], po } : ordersFor(run.id, run.fgItemId!)),
      id: run.id, run: runLabel(no.get(run.id) ?? 0), machine: code.get(run.machineId) ?? "?", start: run.start, end: run.end, running: run.start <= now && !over, ended: false, missed: over, qty: run.qty!,
      part: { code: bom.code, name: bom.name, mould: bom.mould }, stock: bom.stock, before: {}, short: [], requests,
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

/**
 * Runs whose time is over (the last 30 days, or just this one), latest first: their parts still need inserts at assembly and packing, asked
 * for as they get to it. Counted for the parts made once the run is closed, for the parts planned until then.
 */
export async function pastRuns(plan: Plan, id?: string, db: Db = defaultDb): Promise<JobRow[]> {
  const now = plan.ctx.now;
  const slots = await db.planSlot.findMany({
    where: { id, kind: "JOB", fgItemId: { not: null }, qty: { gt: 0 }, endAt: { lte: new Date(now), gt: new Date(now - PAST_DAYS * DAY) } }, orderBy: { endAt: "desc" }, take: 200, include: { machine: { select: { code: true } } },
  });
  if (slots.length === 0) return [];
  const [{ all }, rows, made] = await Promise.all([
    bomRows(db, new Date(now)), db.materialRequest.findMany({ where: { planSlotId: { in: slots.map((s) => s.id) }, ...live }, orderBy: { createdAt: "asc" }, select: requestSelect }), partsMade(slots.filter((s) => s.result), db),
  ]);
  const labels = await jobLabels(plan, slots.map((s) => ({ planSlotId: s.id, machineId: null, poNumbers: rows.find((r) => r.planSlotId === s.id)?.poNumbers })), db), boms = new Map(all.map((b) => [b.fgItemId, b]));
  return slots.flatMap((s): JobRow[] => {
    const bom = boms.get(s.fgItemId!), parts = s.result ? made.get(s.id) ?? 0 : s.qty!, requests = rows.filter((r) => r.planSlotId === s.id).map(toRequest), po = labels.get(s.id)!.po;
    if (!bom || parts <= 0) return []; // nothing made, so there is nothing to assemble or pack
    return [{
      ...runNeed(bom, { qty: s.qty!, left: 0, parts }, requests), id: s.id, run: runLabel(s.runNo), machine: s.machine.code, start: s.startAt.getTime(), end: s.endAt.getTime(), running: false, ended: true, qty: parts,
      part: { code: bom.code, name: bom.name, mould: bom.mould }, orders: [], spare: 0, pos: po === "stock" ? [] : [po], po, stock: bom.stock, before: {}, short: [], requests, sentTo: null,
    }];
  });
}

/** One run with its materials and slips: on the plan for the next 7 days, or over. */
export async function findRun(plan: Plan, jobs: JobRow[], id: string | undefined, db: Db = defaultDb): Promise<JobRow | undefined> {
  return id ? jobs.find((j) => j.id === id) ?? (await pastRuns(plan, id, db))[0] : undefined;
}
/** What can be asked for beside the BOM's materials (purge, a consumable). */
export const storeItems = (db: Db = defaultDb) => db.item.findMany({ where: { active: true, category: { notIn: ["FG", "RETURNABLE"] } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, uom: true, category: true } });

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
      run: runLabel(s.runNo), machine: s.machine.code, part: parts.get(s.fgItemId ?? "") ?? "?", start: s.startAt.getTime(), end: s.endAt.getTime(),
      po: poLabel(pos.length ? pos : askedPos.get(s.id) ?? (picked ? [picked] : [])), moved: !!askedAt.get(s.id) && askedAt.get(s.id) !== s.machineId,
    }];
  }));
}

export interface AskLine { itemId: string; /** Which of the BOM's stages it is for; left out, the first the material is on. */ stage?: BomStage | null; qty: number }
export interface AskForJob {
  planSlotId: string;
  seen: { requests: number; jobQty: number }; // what the screen showed, so two people don't ask twice or for an old quantity
  lines: AskLine[]; reason?: string; userId?: string;
}

/** The customer POs a job is for right now, to keep on its requests. One whose time has passed is off the plan: then the PO it was planned for. */
async function jobPos(db: Db, now: Date) {
  const plan = await loadPlan(db, now);
  return (slot: { id: string; fgItemId: string; picked: string | null }) => {
    const { pos } = plan.ordersFor(slot.id, slot.fgItemId);
    return pos.length || !slot.picked ? pos : [slot.picked];
  };
}

/** A running job needs less by the minute. What the screen suggested up to an hour ago still counts as what the job needs. */
const SEEN_FOR = HOUR;

/** The run, what it needs now, and the most it can ask for without a reason. Refuses one that changed since the screen was opened. Runs under the plan lock. */
async function openJob(tx: Prisma.TransactionClient, input: { planSlotId: string; seen?: AskForJob["seen"] }, now: Date) {
  const slot = await tx.planSlot.findUnique({ where: { id: input.planSlotId } });
  if (!slot || slot.kind !== "JOB" || !slot.fgItemId || !slot.qty) throw new DomainError("That job is no longer on the machine plan. Refresh the page.");
  if (slot.endAt.getTime() <= now.getTime() - PAST_DAYS * DAY) throw new DomainError(`That run ended more than ${PAST_DAYS} days ago.`);
  const parts = slot.result ? (await partsMade([slot], tx)).get(slot.id) ?? 0 : slot.qty;
  const shown = slot.endAt <= now ? parts : slot.qty;
  if (input.seen && shown !== input.seen.jobQty) throw new DomainError(`The planner changed this job to ${shown.toLocaleString("en-IN")} parts. Refresh the page to see what it needs now.`);
  const requests = (await tx.materialRequest.findMany({ where: { planSlotId: slot.id, ...live }, orderBy: { createdAt: "asc" }, select: requestSelect })).map(toRequest);
  if (input.seen && requests.length !== input.seen.requests) throw new DomainError("The requests for this job have changed since you opened it. Refresh the page.");
  const bom = await tx.bom.findUnique({ where: { fgItemId: slot.fgItemId }, include: { mould: true, lines: { include: { item: true } } } });
  if (!bom) throw new DomainError("That part has no BOM, so there are no materials to ask for.");
  const spec = {
    cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG: Number(bom.mould.runnerWeightG ?? 0),
    lines: bom.lines.map((l) => ({
      itemId: l.itemId, code: l.item.code, name: l.item.name, category: l.item.category, kind: l.kind, uom: l.item.uom, stage: stageFor(l.kind, l.stage),
      pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart), packSize: l.item.packSize === null ? null : Number(l.item.packSize),
    })),
  };
  const run = runOf(slot, (await idleJobs([slot], tx, now)).has(slot.id));
  const [missed] = slot.endAt <= now && !slot.result ? await missedJobs(tx, now, slot.id) : [], picked = missed?.demandLine?.customerPo?.poNumber ?? basePo(missed?.demandLine?.customerRef ?? null);
  const needAt = (ms: number) => runNeed(spec, { qty: slot.qty!, left: missed ? slot.qty! : partsLeft(run, ms), parts }, requests);
  return { slot: { picked, id: slot.id, machineId: slot.machineId, fgItemId: slot.fgItemId, qty: slot.qty }, requests, need: needAt(now.getTime()), limit: needAt(now.getTime() - SEEN_FOR) };
}
type OpenJob = Awaited<ReturnType<typeof openJob>>;

/** The lines of a slip as they are kept: what each is for, and how much of it is beyond the BOM. That part, and anything not in the BOM, takes a reason. */
async function slipLines(tx: Prisma.TransactionClient, job: OpenJob, input: AskLine[], reason: string | null, was?: JobRequest) {
  const lines = input.filter((l) => l.qty !== 0), all = [...job.limit.lines, ...job.limit.later];
  if (lines.some((l) => !Number.isFinite(l.qty) || l.qty < 0)) throw new DomainError("Quantities must be above 0.", ["qty"]);
  if (lines.length === 0) throw new DomainError("Enter how much you need of at least one material.", ["qty"]);
  const found = lines.map((l) => ({ l, row: all.find((x) => x.line.itemId === l.itemId && (l.stage === undefined || x.line.stage === l.stage)) }));
  if (new Set(found.map(({ l, row }) => lineKey(l.itemId, row?.line.stage))).size !== lines.length) throw new DomainError("Each material can be on a request once.");
  const loose = found.filter((x) => !x.row).map((x) => x.l.itemId);
  const items = loose.length ? await tx.item.findMany({ where: { id: { in: loose }, active: true, category: { notIn: ["FG", "RETURNABLE"] } }, select: { id: true, name: true } }) : [];
  return found.map(({ l, row }) => {
    if (!row) {
      const item = items.find((i) => i.id === l.itemId);
      if (!item) throw new DomainError("One of these materials isn't kept in the stores.");
      if (!reason) throw new DomainError(`${item.name} isn't in this part's BOM. Say why you need it.`, ["reason"]);
      return { itemId: l.itemId, stage: null, qty: l.qty, extraQty: l.qty };
    }
    const mine = was?.lines.find((x) => lineKey(x.itemId, x.stage) === lineKey(l.itemId, row.line.stage)), own = mine ? mine.qty - (mine.extra ?? 0) : 0, extraQty = beyondNeed(row, l.qty, own);
    if (extraQty > 1e-9 && !reason) throw new DomainError(`${row.line.name}: the job needs ${Math.max(0, l.qty - extraQty)} ${row.line.uom} more. Say why you need ${l.qty}.`, ["reason"]);
    return { itemId: l.itemId, stage: row.line.stage ?? null, qty: l.qty, extraQty };
  });
}
type SlipLine = Awaited<ReturnType<typeof slipLines>>[number];
/** The parts a slip covers: moulding counts what was left to make when it was asked, the later stages the whole run. All extra covers none. */
const covers = (job: OpenJob, lines: SlipLine[]) => {
  const own = lines.filter((l) => l.extraQty < l.qty);
  return own.length === 0 ? { parts: null, jobQty: null } : { parts: own.some((l) => l.stage === "MOULDING") ? job.need.parts : job.slot.qty, jobQty: job.slot.qty };
};

const createRequest = async (tx: Prisma.TransactionClient, job: OpenJob, lines: SlipLine[], poNumbers: string[], reason: string | null, userId?: string) =>
  tx.materialRequest.create({ data: {
    requestNumber: await nextNumber(tx, "MR", "materialRequest"), machineId: job.slot.machineId, requestedById: userId,
    planSlotId: job.slot.id, fgItemId: job.slot.fgItemId, ...covers(job, lines), poNumbers, reason, lines: { create: lines },
  } });
const reasonOf = (r?: string) => { const t = r?.trim().slice(0, 300) || null; return t && t.length >= 3 ? t : null; };

/**
 * Sends the store one slip for a run: any of its materials, for moulding, assembly or packing. A run can have as many slips as it takes.
 * More than the BOM needs (a split sack, start-up scrap), or something not in it (purge), takes a reason and is kept as extra on its line.
 */
export async function askForJob(input: AskForJob, db: Db = defaultDb, now = new Date()) {
  if (!input.planSlotId) throw new DomainError("Choose the run it is for.", ["planSlotId"]);
  const posOf = await jobPos(db, now);
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const job = await openJob(tx, input, now), reason = reasonOf(input.reason);
    const pos = posOf(job.slot), before = job.requests.length && !pos.length ? await tx.materialRequest.findFirst({ where: { planSlotId: job.slot.id, ...live }, orderBy: { createdAt: "asc" }, select: { poNumbers: true } }) : null;
    return createRequest(tx, job, await slipLines(tx, job, input.lines, reason), pos.length ? pos : before?.poNumbers ?? [], reason, input.userId);
  });
}

/**
 * Asks for the parts that lots at assembly still miss: what their BOM adds there, less what the store gave for the run and what is asked for
 * already. Worked out again here, so pressing it twice can't ask twice. It goes on the run's slips; for parts made outside the plan, or a run
 * too old to ask for, on a slip for the part.
 */
export async function askForAssembly(input: { lotNumbers: string[]; userId?: string }, db: Db = defaultDb, now = new Date()) {
  const posOf = await jobPos(db, now);
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const run = (await assemblyRuns(tx)).find((r) => r.lots.some((l) => l.packs.some((p) => input.lotNumbers.includes(p))));
    if (!run) throw new DomainError("These parts are no longer at assembly. Refresh the page.");
    const missing = run.parts.filter((p) => p.ask > 0);
    if (missing.length === 0) throw new DomainError("Everything these parts need is given or asked for already. Refresh the page.");
    const slot = run.planSlotId ? await tx.planSlot.findUnique({ where: { id: run.planSlotId }, select: { endAt: true } }) : null;
    if (run.planSlotId && slot && slot.endAt.getTime() > now.getTime() - PAST_DAYS * DAY) {
      const job = await openJob(tx, { planSlotId: run.planSlotId }, now), reason = "To finish parts at assembly";
      const lines = await slipLines(tx, job, missing.map((p) => ({ itemId: p.part.itemId, stage: "ASSEMBLY" as const, qty: p.ask })), reason);
      const first = job.requests.length ? await tx.materialRequest.findFirst({ where: { planSlotId: job.slot.id, ...live }, orderBy: { createdAt: "asc" }, select: { poNumbers: true } }) : null, pos = posOf(job.slot);
      return createRequest(tx, job, lines, pos.length ? pos : first?.poNumbers ?? [], lines.some((l) => l.extraQty > 0) ? reason : null, input.userId);
    }
    return tx.materialRequest.create({ data: {
      requestNumber: await nextNumber(tx, "MR", "materialRequest"), machineId: run.machineId, requestedById: input.userId, planSlotId: run.planSlotId, fgItemId: run.fgItemId,
      lines: { create: missing.map((p) => ({ itemId: p.part.itemId, stage: "ASSEMBLY" as const, qty: p.ask })) },
    } });
  });
}

/** Changes a slip the store hasn't finished: quantities, materials taken off or put on. Never below what the store has given. */
export async function editRequest(input: { id: string; lines: AskLine[]; reason?: string }, db: Db = defaultDb, now = new Date()) {
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    await tx.$queryRaw`SELECT 1 FROM "MaterialRequest" WHERE "id" = ${input.id} FOR UPDATE`;
    const r = await tx.materialRequest.findUnique({ where: { id: input.id }, include: { lines: { include: { item: { select: { name: true, uom: true } } } } } });
    if (!r || r.status === "CANCELLED") throw new DomainError("That request was cancelled. Refresh the page.");
    if (r.status === "ISSUED") throw new DomainError("The store has given all of that request. Ask for more on a new one.");
    if (!r.planSlotId) throw new DomainError("The job was taken off the plan. Cancel the request instead.");
    const job = await openJob(tx, { planSlotId: r.planSlotId }, now), reason = reasonOf(input.reason);
    const lines = await slipLines(tx, job, input.lines, reason, job.requests.find((x) => x.id === r.id));
    const old = new Map(r.lines.map((l) => [lineKey(l.itemId, l.stage), l])), kept = new Map(lines.map((l) => [lineKey(l.itemId, l.stage), l]));
    for (const [key, l] of old) {
      const to = kept.get(key), given = Number(l.issuedQty);
      if ((to?.qty ?? 0) < given - 1e-9) throw new DomainError(`The store has given ${given} ${l.item.uom} of ${l.item.name} already, so it can't be less.`, ["qty"]);
      // The store may be giving some this moment, so both only go through if it still fits.
      const { count } = to ? await tx.materialRequestLine.updateMany({ where: { id: l.id, issuedQty: { lte: to.qty } }, data: { qty: to.qty, extraQty: to.extraQty } })
        : await tx.materialRequestLine.deleteMany({ where: { id: l.id, issuedQty: 0, issues: { none: {} } } });
      if (count === 0) throw new DomainError("The store has just given some of this request. Refresh the page.");
    }
    const added = lines.filter((l) => !old.has(lineKey(l.itemId, l.stage)));
    if (added.length) await tx.materialRequestLine.createMany({ data: added.map((l) => ({ ...l, requestId: r.id })) });
    const now2 = await tx.materialRequestLine.findMany({ where: { requestId: r.id }, select: { qty: true, issuedQty: true } });
    const status = now2.every((l) => Number(l.issuedQty) >= Number(l.qty)) ? "ISSUED" as const : now2.some((l) => Number(l.issuedQty) > 0) ? "PARTIAL" as const : "OPEN" as const;
    // Only the latest slip speaks for what the planner has added or taken off since; an older one keeps the parts it was for.
    const last = job.requests.at(-1)?.id === r.id;
    return tx.materialRequest.update({ where: { id: r.id }, data: { status, reason, ...(last || r.parts === null ? covers(job, lines) : {}) } });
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
      const lines = job.need.lines.filter((l) => l.ask > 0).map((l) => ({ itemId: l.line.itemId, stage: "MOULDING" as const, qty: l.ask, extraQty: 0 }));
      if (lines.length === 0) throw new DomainError("One of these jobs doesn't need anything more. Refresh the page.");
      sent.push(await createRequest(tx, job, lines, posOf(job.slot), null, input.userId));
    }
    return sent;
  }, { timeout: 30_000 });
}

/** Takes back a request the store hasn't started on. */
export async function cancelRequest(id: string, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    await lockPlan(tx);
    const r = await tx.materialRequest.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    // A later slip for the same stage was worked out as "what else is needed" after this one, so they come off in turn.
    const stages = r.lines.filter((l) => l.stage && Number(l.extraQty) < Number(l.qty)).map((l) => l.stage!);
    if (r.planSlotId && stages.length && await tx.materialRequest.count({ where: { planSlotId: r.planSlotId, ...live, parts: { not: null }, createdAt: { gt: r.createdAt }, lines: { some: { stage: { in: stages } } } } })) throw new DomainError("Cancel this job's latest request first.");
    const { count } = await tx.materialRequest.updateMany({ where: { id, status: "OPEN", lines: { every: { issuedQty: 0 } } }, data: { status: "CANCELLED" } });
    if (count === 0) throw new DomainError("The store has already given material for that request, so it can't be cancelled. Give back what you don't need.");
  });
}
