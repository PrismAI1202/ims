import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DAY } from "@/lib/plant-time";
import { hasStarted, madeByRun, PAST_DAYS, type MadeBooking } from "@/lib/production-day";

const bookingSelect = { planSlotId: true, machineId: true, producedAt: true, goodParts: true, bom: { select: { fgItemId: true } } } satisfies Prisma.ProductionBookingSelect;
const toMade = (b: Prisma.ProductionBookingGetPayload<{ select: typeof bookingSelect }>): MadeBooking => ({ planSlotId: b.planSlotId, machineId: b.machineId, fgItemId: b.bom.fgItemId, at: b.producedAt.getTime(), good: b.goodParts });

/** Good parts booked for these jobs. Bookings without a job count for the one that was running (madeByRun). */
export async function partsMade(slots: { id: string; machineId: string; fgItemId: string | null; startAt: Date; endAt: Date }[], db: PrismaClient | Prisma.TransactionClient = defaultDb): Promise<Map<string, number>> {
  if (slots.length === 0) return new Map();
  const machines = [...new Set(slots.map((s) => s.machineId))], parts = [...new Set(slots.flatMap((s) => s.fgItemId ?? []))];
  const from = new Date(Math.min(...slots.map((s) => s.startAt.getTime()))), to = new Date(Math.max(...slots.map((s) => s.endAt.getTime())) + DAY);
  const [bookings, near] = await Promise.all([
    db.productionBooking.findMany({ where: { OR: [{ planSlotId: { in: slots.map((s) => s.id) } }, { planSlotId: null, machineId: { in: machines }, bom: { fgItemId: { in: parts } }, producedAt: { gte: from, lt: to } }] }, select: bookingSelect }),
    // the other jobs for these parts, so a booking isn't counted for the wrong one
    db.planSlot.findMany({ where: { kind: "JOB", machineId: { in: machines }, fgItemId: { in: parts }, startAt: { lt: to }, endAt: { gte: from } }, select: { id: true, machineId: true, fgItemId: true, startAt: true, endAt: true } }),
  ]);
  const all = new Map([...slots, ...near].map((s) => [s.id, { id: s.id, machineId: s.machineId, fgItemId: s.fgItemId, start: s.startAt.getTime(), end: s.endAt.getTime() }]));
  return madeByRun([...all.values()], bookings.map(toMade));
}

/** Jobs whose time has come but that nobody started, with nothing booked. The clock says nothing about them: they still have every part to make. */
export async function idleJobs(slots: { id: string; kind: string; machineId: string; fgItemId: string | null; startAt: Date; endAt: Date; startedAt: Date | null }[], db: PrismaClient | Prisma.TransactionClient = defaultDb, now = new Date()): Promise<Set<string>> {
  const due = slots.filter((s) => s.kind === "JOB" && s.fgItemId && s.startAt < now && s.endAt > now && !hasStarted(s.startAt.getTime(), s.startedAt?.getTime() ?? null, 0));
  const made = await partsMade(due, db);
  return new Set(due.filter((s) => !(made.get(s.id)! > 0)).map((s) => s.id));
}

/** Jobs of the last days whose whole time passed without anybody starting them. Production can still ask for their material and start them, so they need all of it. */
export async function missedJobs(db: PrismaClient | Prisma.TransactionClient = defaultDb, now = new Date(), id?: string) {
  const slots = (await db.planSlot.findMany({
    where: { id, kind: "JOB", fgItemId: { not: null }, qty: { gt: 0 }, result: null, endAt: { lte: now, gt: new Date(now.getTime() - PAST_DAYS * DAY) } }, orderBy: { startAt: "asc" },
    include: { demandLine: { select: { customerRef: true, customerPo: { select: { poNumber: true } } } } },
  })).filter((s) => !hasStarted(s.startAt.getTime(), s.startedAt?.getTime() ?? null, 0));
  const made = await partsMade(slots, db);
  return slots.filter((s) => !(made.get(s.id)! > 0));
}
