import type { PlanKind, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";
import { getShiftMinutes } from "./settings";

type Db = PrismaClient;

/** Target OEE used to turn a part count into machine-days. */
const PLAN_OEE = 0.85;

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const parseDay = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Monday (UTC) of the week containing `d`. */
export function mondayOf(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x;
}
export const weekDays = (monday: Date, n = 6) => Array.from({ length: n }, (_, i) => new Date(monday.getTime() + i * 86_400_000));

/** Machine-days needed to make `qty` parts: cavities x shots per day at the target OEE. null when the mould has no cycle time. */
export function daysNeeded(qty: number, cavities: number, cycleSec: number | null, shiftMinutes: number): number | null {
  if (!cycleSec || cycleSec <= 0 || cavities <= 0) return null;
  const shotsPerDay = (3 * shiftMinutes * 60 * PLAN_OEE) / cycleSec;
  return Math.max(1, Math.ceil(qty / (cavities * shotsPerDay)));
}

/** Parts one machine-day makes on this mould at the target OEE (the other way round from `daysNeeded`). null without a cycle time. */
export function partsPerDay(cavities: number, cycleSec: number | null, shiftMinutes: number): number | null {
  if (!cycleSec || cycleSec <= 0 || cavities <= 0) return null;
  return Math.floor(cavities * ((3 * shiftMinutes * 60 * PLAN_OEE) / cycleSec));
}

/** Why a mould can't go on a machine, or null when it can. */
export function placementError(machine: { code: string; tonnage: number | null }, mould: { code: string; minTonnage: number | null }): string | null {
  if (mould.minTonnage && (machine.tonnage ?? 0) < mould.minTonnage) {
    return `${machine.code} is ${machine.tonnage ?? "?"} T. ${mould.code} needs at least ${mould.minTonnage} T.`;
  }
  return null;
}

export interface PlanJob {
  fgItemId: string; part: string; partName: string; mouldId: string; mould: string; minTonnage: number | null;
  qty: number; days: number | null; planned: number; left: number; colourKey: string; colour: string;
}
/** One open PO week (a firm or spot demand line) a job can be planned for. `planned` = parts from plan days already linked to it, from today. */
export interface PlanPoWeek {
  id: string; po: string; customer: string; due: string; open: number; planned: number;
}
export interface PlanSlotView {
  id: string; machineId: string; day: string; kind: PlanKind; part: string; mould: string; note: string; colourKey: string; colour: string; fgItemId: string | null;
  demandLineId: string | null; po: string; poDue: string;
}
export interface PlanWeek {
  monday: string; days: string[]; machines: { id: string; code: string; tonnage: number | null }[]; slots: PlanSlotView[]; jobs: PlanJob[]; shiftMinutes: number;
  /** Open PO weeks per part, oldest due first (overdue ones included). */
  poWeeks: Record<string, PlanPoWeek[]>;
}

/** The PO week to plan next: the oldest one the linked plan days don't cover yet, else the oldest. */
export const nextPoWeek = (weeks: PlanPoWeek[]) => weeks.find((w) => w.planned < w.open) ?? weeks[0];

/** Weeks of overdue demand still shown as PO weeks to plan for. */
const OVERDUE_DAYS = 60;

/** Colour comes from the masterbatch in the part's BOM: none means natural. */
const colourOf = (lines: { kind: string; item: { id: string; name: string } }[]) => {
  const mb = lines.find((l) => l.kind === "MASTERBATCH");
  return mb ? { colourKey: mb.item.id, colour: mb.item.name.replace(/\s*(masterbatch|MB)\b.*$/i, "").trim() || mb.item.name } : { colourKey: "natural", colour: "Natural" };
};

export async function planWeek(monday: Date, db: Db = defaultDb, now = new Date()): Promise<PlanWeek> {
  const days = weekDays(monday);
  const today = parseDay(iso(now));
  const [machines, slots, demand, boms, fgBalances, shiftMinutes, futureJobSlots] = await Promise.all([
    db.machine.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    db.planSlot.findMany({ where: { day: { gte: days[0], lte: days[days.length - 1] } }, include: { mould: true, demandLine: true } }),
    db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { gte: new Date(today.getTime() - OVERDUE_DAYS * 86_400_000) } },
      include: { customer: true }, orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    }),
    db.bom.findMany({ include: { fgItem: true, mould: true, lines: { include: { item: true } } } }),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, lot: { item: { category: "FG" }, qcStatus: "APPROVED" } }, include: { lot: true } }),
    getShiftMinutes(db),
    db.planSlot.findMany({ where: { kind: "JOB", day: { gte: today } } }),
  ]);
  const bomByFg = new Map(boms.map((b) => [b.fgItemId, b]));
  const stock = new Map<string, number>();
  for (const b of fgBalances) stock.set(b.lot.itemId, (stock.get(b.lot.itemId) ?? 0) + Number(b.qty));
  const need = new Map<string, number>();
  for (const d of demand) if (d.dueDate >= today) need.set(d.fgItemId, (need.get(d.fgItemId) ?? 0) + Math.max(d.qty - d.shippedQty, 0));

  // Parts already planned against each PO week: linked plan days from today x parts per machine-day.
  const perDay = (fgItemId: string | null) => {
    const bom = fgItemId ? bomByFg.get(fgItemId) : undefined;
    return bom ? partsPerDay(bom.mould.cavities, bom.mould.idealCycleSec === null ? null : Number(bom.mould.idealCycleSec), shiftMinutes) ?? 0 : 0;
  };
  const linked = new Map<string, number>();
  for (const s of futureJobSlots) if (s.demandLineId) linked.set(s.demandLineId, (linked.get(s.demandLineId) ?? 0) + perDay(s.fgItemId));
  const poWeeks: Record<string, PlanPoWeek[]> = {};
  for (const d of demand) {
    const open = d.qty - d.shippedQty;
    if (open <= 0) continue;
    (poWeeks[d.fgItemId] ??= []).push({ id: d.id, po: d.customerRef ?? "—", customer: d.customer.name, due: iso(d.dueDate), open, planned: linked.get(d.id) ?? 0 });
  }

  const jobs: PlanJob[] = [];
  for (const [fgItemId, total] of need) {
    const bom = bomByFg.get(fgItemId);
    const qty = total - (stock.get(fgItemId) ?? 0);
    if (!bom || qty <= 0) continue;
    const cycle = bom.mould.idealCycleSec === null ? null : Number(bom.mould.idealCycleSec);
    const days_ = daysNeeded(qty, bom.mould.cavities, cycle, shiftMinutes);
    const planned = futureJobSlots.filter((s) => s.fgItemId === fgItemId).length;
    const c = colourOf(bom.lines);
    jobs.push({
      fgItemId, part: bom.fgItem.code, partName: bom.fgItem.name, mouldId: bom.mouldId, mould: bom.mould.code, minTonnage: bom.mould.minTonnage,
      qty, days: days_, planned, left: days_ === null ? 1 : Math.max(0, days_ - planned), ...c,
    });
  }
  jobs.sort((a, b) => b.left - a.left || a.part.localeCompare(b.part));

  const partByFg = new Map(boms.map((b) => [b.fgItemId, b]));
  return {
    monday: iso(monday), days: days.map(iso), shiftMinutes,
    machines: machines.map((m) => ({ id: m.id, code: m.code, tonnage: m.tonnage })),
    jobs, poWeeks,
    slots: slots.map((s) => {
      const bom = s.fgItemId ? partByFg.get(s.fgItemId) : undefined;
      const c = bom ? colourOf(bom.lines) : { colourKey: "none", colour: "—" };
      return {
        id: s.id, machineId: s.machineId, day: iso(s.day), kind: s.kind, fgItemId: s.fgItemId,
        demandLineId: s.demandLineId, po: s.demandLine?.customerRef ?? "", poDue: s.demandLine ? iso(s.demandLine.dueDate) : "",
        part: s.kind === "PM" ? "PM" : s.kind === "TRIAL" ? "Trial" : bom?.fgItem.code ?? "Job", mould: s.mould?.code ?? "", note: s.note ?? "", ...c,
      };
    }),
  };
}

export async function placeJob(
  input: { machineId: string; day: string; fgItemId: string; demandLineId?: string | null; userId?: string }, db: Db = defaultDb,
): Promise<{ warning: string }> {
  const demandLineId = input.demandLineId ? await checkPoWeek(input.demandLineId, input.fgItemId, db) : null;
  const [machine, bom] = await Promise.all([
    db.machine.findUnique({ where: { id: input.machineId } }),
    db.bom.findUnique({ where: { fgItemId: input.fgItemId }, include: { mould: true, fgItem: true, lines: { include: { item: true } } } }),
  ]);
  if (!machine || !machine.active) throw new DomainError("Choose a machine that is in service.");
  if (!bom) throw new DomainError("That part has no BOM, so there is no mould to plan.");
  const err = placementError(machine, bom.mould);
  if (err) throw new DomainError(err);
  const day = parseDay(input.day);
  if (await db.planSlot.findUnique({ where: { machineId_day: { machineId: machine.id, day } } })) throw new DomainError(`${machine.code} is already booked on that day.`);

  // Colour change warning: the day before on the same machine ran a different colour.
  const prev = await db.planSlot.findUnique({
    where: { machineId_day: { machineId: machine.id, day: new Date(day.getTime() - 86_400_000) } },
  });
  let warning = "";
  if (prev?.kind === "JOB" && prev.fgItemId && prev.fgItemId !== input.fgItemId) {
    const prevBom = await db.bom.findUnique({ where: { fgItemId: prev.fgItemId }, include: { fgItem: true, lines: { include: { item: true } } } });
    const a = prevBom ? colourOf(prevBom.lines) : null; const b = colourOf(bom.lines);
    if (a && a.colourKey !== b.colourKey) warning = `Colour change ${a.colour} → ${b.colour}: allow about 15 minutes to purge.`;
  }
  await db.planSlot.create({ data: { machineId: machine.id, day, kind: "JOB", mouldId: bom.mouldId, fgItemId: input.fgItemId, demandLineId, userId: input.userId } });
  return { warning };
}

/** A PO week a plan day may be linked to: a firm or spot line for the same part that isn't fully delivered. */
async function checkPoWeek(demandLineId: string, fgItemId: string | null, db: Db): Promise<string> {
  const line = await db.demandLine.findUnique({ where: { id: demandLineId } });
  if (!line || line.type === "FORECAST") throw new DomainError("That PO week no longer exists.");
  if (line.fgItemId !== fgItemId) throw new DomainError("That PO week is for a different part.");
  if (line.shippedQty >= line.qty) throw new DomainError(`${line.customerRef ?? "That PO"} is already delivered for that week.`);
  return line.id;
}

/** Links a planned job day to a PO week, or unlinks it with null. */
export async function assignSlotPo(slotId: string, demandLineId: string | null, db: Db = defaultDb) {
  const s = await db.planSlot.findUnique({ where: { id: slotId } });
  if (!s) throw new DomainError("That slot no longer exists.");
  if (s.kind !== "JOB") throw new DomainError("Only a job day can be linked to a PO.");
  await db.planSlot.update({ where: { id: s.id }, data: { demandLineId: demandLineId ? await checkPoWeek(demandLineId, s.fgItemId, db) : null } });
}

/** Marks a free machine-day as a PM or trial block. */
export async function blockSlot(
  input: { machineId: string; day: string; kind: "PM" | "TRIAL"; note?: string; userId?: string }, db: Db = defaultDb,
) {
  const day = parseDay(input.day);
  if (await db.planSlot.findUnique({ where: { machineId_day: { machineId: input.machineId, day } } })) throw new DomainError("That machine-day is already booked.");
  return db.planSlot.create({ data: { machineId: input.machineId, day, kind: input.kind, note: input.note?.trim() || null, userId: input.userId } });
}

export async function clearSlot(id: string, db: Db = defaultDb) {
  const s = await db.planSlot.findUnique({ where: { id } });
  if (!s) throw new DomainError("That slot no longer exists.");
  await db.planSlot.delete({ where: { id } });
}
