import type { PrismaClient, RepairKind } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { fmtDate, plantDay } from "@/lib/plant-time";
import { DomainError } from "./inventory";
import { aggregate, reliability } from "./oee";
import { planRates, recalculatePlan } from "./planning";
import { getShiftMinutes } from "./settings";
import { hoursBetween, machinePmStatus, pmChecksOf, type MachinePmStatus } from "@/lib/machine-pm";

type Db = PrismaClient;

export const PM_CHECKS = [
  "Clean vents and parting line",
  "Check ejector pins and return springs",
  "Flush cooling lines, check leaks",
  "Inspect gate and runner wear",
  "Grease guide pillars and bushes",
] as const;

export type PmState = "OK" | "DUE_SOON" | "OVERDUE";

/** Shots left until the next PM, and how worrying that is. "Due soon" is the last 30% of the interval, capped at 15,000 shots. */
export function pmStatus(shots: number, lastPm: number, interval: number) {
  const left = lastPm + interval - shots;
  const warnAt = Math.min(15000, Math.round(interval * 0.3));
  const state: PmState = left <= 0 ? "OVERDUE" : left < warnAt ? "DUE_SOON" : "OK";
  return { left, state, usedPct: Math.max(2, Math.min(100, ((shots - lastPm) / interval) * 100)) };
}

export interface MouldMaint {
  id: string; code: string; name: string; cavities: number; machineCode: string | null; parts: string[];
  shots: number; lastPm: number; interval: number; life: number; lifePct: number;
  left: number; state: PmState; usedPct: number;
}

/** Every mould with its shot counter: shots on the mould's counter at go-live plus every shot booked in production. */
export async function mouldRows(db: Db = defaultDb, opts: { includeRetired?: boolean } = {}): Promise<MouldMaint[]> {
  const [moulds, booked] = await Promise.all([
    db.mould.findMany({ where: opts.includeRetired ? {} : { active: true }, orderBy: { code: "asc" }, include: { machine: true, boms: { include: { fgItem: true } } } }),
    db.productionBooking.groupBy({ by: ["bomId"], _sum: { shots: true } }),
  ]);
  const boms = await db.bom.findMany({ select: { id: true, mouldId: true } });
  const shotsByMould = new Map<string, number>();
  for (const b of booked) {
    const m = boms.find((x) => x.id === b.bomId)?.mouldId;
    if (m) shotsByMould.set(m, (shotsByMould.get(m) ?? 0) + (b._sum.shots ?? 0));
  }
  return moulds.map((m) => {
    const shots = m.openingShots + (shotsByMould.get(m.id) ?? 0);
    const s = pmStatus(shots, m.lastPmShots, m.pmIntervalShots);
    return {
      id: m.id, code: m.code, name: m.name, cavities: m.cavities, machineCode: m.machine?.code ?? null,
      parts: m.boms.map((b) => b.fgItem.code), shots, lastPm: m.lastPmShots, interval: m.pmIntervalShots, life: m.lifeShots,
      lifePct: Math.round((shots / m.lifeShots) * 100), left: s.left, state: s.state, usedPct: s.usedPct,
    };
  });
}

export interface HistoryItem { when: Date; kind: "PM" | "Repair" | "Trial"; what: string; note: string }

export async function mouldHistory(mouldId: string, db: Db = defaultDb): Promise<HistoryItem[]> {
  const [pms, repairs] = await Promise.all([
    db.pmRecord.findMany({ where: { mouldId }, orderBy: { createdAt: "desc" }, take: 20 }),
    db.repairTicket.findMany({ where: { mouldId }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  const items: HistoryItem[] = [
    ...pms.map((p) => ({ when: p.createdAt, kind: "PM" as const, what: `PM at ${p.shotsAtPm.toLocaleString("en-US")} shots`, note: `${p.checks.split("\n").filter(Boolean).length} checks · photo${p.note ? ` · ${p.note}` : ""}` })),
    ...repairs.map((r) => ({
      when: r.createdAt, kind: r.kind === "TRIAL" ? ("Trial" as const) : ("Repair" as const), what: r.summary,
      note: [r.downtimeMin ? `Downtime ${r.downtimeMin} min` : "", r.photoRef ? "photo" : "", r.note ?? ""].filter(Boolean).join(" · "),
    })),
  ];
  return items.sort((a, b) => b.when.getTime() - a.when.getTime());
}

export interface CompletePmInput { mouldId: string; checks: string[]; photoRef: string | undefined; note?: string; userId?: string }

/** PM is only complete when every checklist step is ticked and an after-PM photo is attached; it resets the PM counter. */
export function validatePm(input: Pick<CompletePmInput, "checks" | "photoRef">): string | null {
  const missing = PM_CHECKS.filter((c) => !input.checks.includes(c));
  if (missing.length) return `${PM_CHECKS.length - missing.length} of ${PM_CHECKS.length} checks done. Tick every step.`;
  if (!input.photoRef) return "Attach the after-PM photo.";
  return null;
}

export async function completePm(input: CompletePmInput, db: Db = defaultDb) {
  const err = validatePm(input);
  if (err) throw new DomainError(err);
  const rows = await mouldRows(db);
  const m = rows.find((r) => r.id === input.mouldId);
  if (!m) throw new DomainError("Unknown mould.");
  return db.$transaction(async (tx) => {
    await tx.pmRecord.create({
      data: { mouldId: m.id, shotsAtPm: m.shots, checks: input.checks.join("\n"), photoRef: input.photoRef!, note: input.note?.trim() || null, userId: input.userId },
    });
    return tx.mould.update({ where: { id: m.id }, data: { lastPmShots: m.shots } });
  });
}

export async function logRepair(
  input: { mouldId: string; kind: RepairKind; summary: string; downtimeMin?: number; photoRef?: string; note?: string; userId?: string },
  db: Db = defaultDb,
) {
  if (!input.summary.trim()) throw new DomainError("Describe the repair.");
  if (input.downtimeMin !== undefined && !(Number.isInteger(input.downtimeMin) && input.downtimeMin >= 0)) throw new DomainError("Downtime must be whole minutes.");
  if (!(await db.mould.findUnique({ where: { id: input.mouldId } }))) throw new DomainError("Unknown mould.");
  return db.repairTicket.create({
    data: { mouldId: input.mouldId, kind: input.kind, summary: input.summary.trim(), downtimeMin: input.downtimeMin ?? 0, photoRef: input.photoRef || null, note: input.note?.trim() || null, userId: input.userId },
  });
}

export interface MachineReliability { machineId: string; code: string; breakdowns: number; mtbfHours: number | null; mttrMin: number | null; nextPm: string }

/** MTBF / MTTR per machine over the last `days` days, from logged downtime and booked shifts. */
export async function machineReliability(days = 30, db: Db = defaultDb, now = new Date()): Promise<MachineReliability[]> {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days));
  const [machines, bookings, downs, shiftMinutes, pmSlots] = await Promise.all([
    db.machine.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    db.productionBooking.findMany({ where: { producedAt: { gte: from } }, select: { machineId: true, shift: true, producedAt: true } }),
    db.downtime.findMany({ where: { day: { gte: from } } }),
    getShiftMinutes(db),
    db.planSlot.findMany({ where: { kind: "PM", endAt: { gt: now } }, orderBy: { startAt: "asc" } }),
  ]);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const agg = aggregate(
    bookings.map((b) => ({ machineId: b.machineId, day: iso(b.producedAt), shift: b.shift, shots: 0, good: 0, reject: 0, cycleSec: null })),
    downs.map((d) => ({ machineId: d.machineId, day: iso(d.day), shift: d.shift, minutes: d.minutes, reason: d.reason })),
    shiftMinutes, (r) => r.machineId,
  );
  return machines.map((m) => {
    const a = agg.get(m.id);
    const breakdowns = downs.filter((d) => d.machineId === m.id && d.reason === "MACHINE_BREAKDOWN");
    const repairMin = breakdowns.reduce((s, d) => s + d.minutes, 0);
    const r = reliability(a ? a.plannedMin - a.downMin : 0, breakdowns.length, repairMin);
    const next = pmSlots.find((s) => s.machineId === m.id);
    return { machineId: m.id, code: m.code, breakdowns: breakdowns.length, ...r, nextPm: next ? fmtDate(plantDay(next.startAt.getTime())) : "—" };
  });
}

export interface MouldSettingsInput {
  mouldId: string; idealCycleSec?: number | null; minTonnage?: number | null; changeMin?: number | null;
  pmIntervalShots: number; lifeShots: number; openingShots: number;
}

export function validateMouldSettings(i: Omit<MouldSettingsInput, "mouldId">): string | null {
  if (i.idealCycleSec != null && !(i.idealCycleSec > 0 && i.idealCycleSec <= 3600)) return "Standard cycle time must be between 0 and 3600 seconds.";
  if (i.minTonnage != null && !(Number.isInteger(i.minTonnage) && i.minTonnage > 0)) return "Minimum tonnage must be a whole number above 0.";
  if (i.changeMin != null && !(Number.isInteger(i.changeMin) && i.changeMin >= 0 && i.changeMin <= 1440)) return "Mould change time must be between 0 and 1,440 whole minutes.";
  if (!Number.isInteger(i.pmIntervalShots) || i.pmIntervalShots < 1000) return "The PM interval must be at least 1,000 shots.";
  if (!Number.isInteger(i.lifeShots) || i.lifeShots < i.pmIntervalShots) return "Mould life can't be shorter than one PM interval.";
  if (!Number.isInteger(i.openingShots) || i.openingShots < 0) return "The opening shot count can't be negative.";
  return null;
}

/** Standard cycle time, press size and PM plan for a mould. Cycle time is what makes OEE performance measurable. */
export async function updateMouldSettings(input: MouldSettingsInput, db: Db = defaultDb) {
  const err = validateMouldSettings(input);
  if (err) throw new DomainError(err);
  if (!(await db.mould.findUnique({ where: { id: input.mouldId } }))) throw new DomainError("Unknown mould.");
  const was = await planRates(db);
  const saved = await db.mould.update({
    where: { id: input.mouldId },
    data: {
      // Left out (undefined): kept. The cycle and change time are set with the run times, on the same screen.
      ...(input.idealCycleSec !== undefined && { idealCycleSec: input.idealCycleSec }), minTonnage: input.minTonnage ?? null,
      ...(input.changeMin !== undefined && { changeMin: input.changeMin }),
      pmIntervalShots: input.pmIntervalShots, lifeShots: input.lifeShots, openingShots: input.openingShots,
    },
  });
  await recalculatePlan(was, db); // the plan's times come from these figures
  return saved;
}

// ───────── Preventive maintenance of the presses ─────────

export interface MachinePmRow { status: MachinePmStatus; lastPm: Date | null; hoursRun: number; checks: string[]; everyDays: number | null; everyHours: number | null }

/** Each machine against its PM plan: running hours are its jobs on the plan since the last PM (else since the plan was set). */
export async function machinePmRows(db: Db = defaultDb, now = new Date()): Promise<Map<string, MachinePmRow>> {
  const machines = await db.machine.findMany({ include: { pmRecords: { orderBy: { doneAt: "desc" }, take: 1 } } });
  const sinceOf = (m: (typeof machines)[number]) => m.pmRecords[0]?.doneAt ?? m.pmSince;
  const earliest = machines.reduce<Date | null>((a, m) => { const s = sinceOf(m); return s && (!a || s < a) ? s : a; }, null);
  const runs = earliest ? await db.planSlot.findMany({ where: { kind: "JOB", endAt: { gt: earliest }, startAt: { lt: now } }, select: { machineId: true, startAt: true, endAt: true } }) : [];
  return new Map(machines.map((m) => {
    const since = sinceOf(m);
    const hoursRun = since ? hoursBetween(runs.filter((r) => r.machineId === m.id).map((r) => ({ start: r.startAt.getTime(), end: r.endAt.getTime() })), since.getTime(), now.getTime()) : 0;
    const plan = { everyDays: m.pmEveryDays, everyHours: m.pmEveryHours };
    return [m.id, { status: machinePmStatus(plan, since?.getTime() ?? null, hoursRun, now.getTime()), lastPm: m.pmRecords[0]?.doneAt ?? null, hoursRun, checks: pmChecksOf(m.pmChecks), ...plan }];
  }));
}

/** Machines whose PM is due soon or over, for the inbox. */
export async function machinesDueForPm(db: Db = defaultDb, now = new Date()): Promise<number> {
  const active = new Set((await db.machine.findMany({ where: { active: true }, select: { id: true } })).map((m) => m.id));
  return [...(await machinePmRows(db, now))].filter(([id, r]) => active.has(id) && (r.status.state === "OVERDUE" || r.status.state === "DUE_SOON")).length;
}

/** Records a PM on a press. Every step of its checklist must be ticked; the running hours and days start again. */
export async function recordMachinePm(input: { machineId: string; checks: string[]; note?: string; userId?: string }, db: Db = defaultDb, now = new Date()) {
  const m = await db.machine.findUnique({ where: { id: input.machineId } });
  if (!m || !m.active) throw new DomainError("That machine isn't in service.");
  const steps = pmChecksOf(m.pmChecks), missing = steps.filter((c) => !input.checks.includes(c));
  if (missing.length) throw new DomainError(`${steps.length - missing.length} of ${steps.length} checks done. Tick every step.`, ["checks"]);
  const row = (await machinePmRows(db, now)).get(m.id);
  return db.machinePm.create({ data: { machineId: m.id, doneAt: now, runHours: row?.hoursRun ?? 0, checks: steps.join("\n"), note: input.note?.trim() || null, userId: input.userId ?? null } });
}
