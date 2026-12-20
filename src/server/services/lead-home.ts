import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { leadKpis, leadMachines, type LeadMachine } from "@/lib/lead-home";
import type { KpiTile } from "@/components/home/kpi-tiles";
import { dayStart, plantDay } from "@/lib/plant-time";
import { jobMaterials, loadPlan } from "./job-materials";
import { mouldRows } from "./maintenance";
import { getShiftMinutes } from "./settings";

type Db = PrismaClient;

/** The production lead's My work. The plan, the POs and the material come from the same rules as Planning and Material requests. */
export async function leadHome(db: Db = defaultDb, now = new Date()): Promise<{ kpis: KpiTile[]; machines: LeadMachine[] }> {
  const t = now.getTime(), today = dayStart(plantDay(t));
  const plan = await loadPlan(db, now), { ctx } = plan;
  const since = Math.min(today, ...ctx.runs.filter((r) => r.kind === "JOB" && r.start <= t && r.end > t).map((r) => r.start));
  const [{ jobs: rows }, bookings, moulds, firstOffs, shiftMin] = await Promise.all([
    jobMaterials(plan, db),
    db.productionBooking.findMany({ where: { producedAt: { gte: new Date(since), lte: now } }, select: { machineId: true, producedAt: true, goodParts: true, rejectParts: true, bom: { select: { fgItemId: true } } } }),
    mouldRows(db),
    db.firstOff.count({ where: { status: "PENDING" } }),
    getShiftMinutes(db),
  ]);
  const booked = bookings.map((b) => ({ machineId: b.machineId, fgItemId: b.bom.fgItemId, at: b.producedAt.getTime(), good: b.goodParts, reject: b.rejectParts }));
  const jobs = rows.map((j) => ({ id: j.id, start: j.start, part: j.part.name, po: j.po, state: j.state, short: j.state === "given" ? 0 : j.short.length }));
  const machines = leadMachines({ now: t, shiftMin, machines: ctx.machines, runs: ctx.runs, jobs, partName: (id) => ctx.parts[id]?.name ?? "Job", booked });
  const sum = (k: "good" | "reject") => booked.reduce((a, b) => a + (b.at >= today ? b[k] : 0), 0);
  return {
    machines,
    kpis: leadKpis({ now: t, jobs, machines, today: { good: sum("good"), reject: sum("reject") }, firstOffs, moulds: { overdue: moulds.filter((m) => m.state === "OVERDUE").length, soon: moulds.filter((m) => m.state !== "OK" && m.state !== "OVERDUE").length } }),
  };
}
