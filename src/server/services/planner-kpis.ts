import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { buildPlannerKpis, machineLoad, type Kpi, type MachineLoad, type MachineWeek } from "@/lib/planner-kpis";
import { nextMonthDays } from "@/lib/horizon";
import { planMrp, SCRAP_PCT } from "./mrp";
import { machineHours, planJobs } from "./planning";

type Db = PrismaClient;
const DAY = 86_400_000;

/**
 * The Planner's Home KPIs. Every number comes from the same rules as the screen the tile opens: MRP (shortages, items to buy),
 * the machine plan (unplanned parts, machine load) and Orders (overdue deliveries, late POs).
 */
export async function plannerKpis(db: Db = defaultDb, now = new Date()): Promise<{ kpis: Kpi[]; load: MachineLoad }> {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [demand, toPlan, hours, week, month, openPos] = await Promise.all([
    db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { lte: new Date(today.getTime() + 8 * DAY) } },
      select: { type: true, dueDate: true, qty: true, shippedQty: true },
    }),
    planJobs(db, now),
    machineHours(db, now),
    planMrp({ horizonDays: 7, scrapPct: SCRAP_PCT, today: now }, db),
    planMrp({ horizonDays: nextMonthDays(now), scrapPct: SCRAP_PCT, today: now }, db), // as Materials to buy opens
    db.purchaseOrder.findMany({ where: { status: { in: ["APPROVED", "PARTIAL"] } }, select: { lines: { select: { expectedDate: true, qty: true, receivedQty: true } } } }),
  ]);

  const days = (h: number) => Math.round((h / 24) * 10) / 10;
  const machines: MachineWeek[] = hours.map((m) => ({ code: m.code, jobDays: days(m.jobHours), blockedDays: days(m.blockedHours), days: 7 }));
  const short = week.rows.filter((r) => r.buyable), toBuy = month.rows.filter((r) => r.buyable); // the rows the lists show

  const kpis = buildPlannerKpis({
    now,
    demand: demand.map((d) => ({ type: d.type, dueDate: d.dueDate, qty: Number(d.qty), shippedQty: Number(d.shippedQty) })),
    unplannedParts: toPlan.jobs.length,
    short: { count: short.length, runOut: short.filter((r) => r.projected < 0).length },
    latePos: openPos.filter((p) => p.lines.some((l) => l.expectedDate && l.expectedDate < today && Number(l.receivedQty) < Number(l.qty))).length,
    toBuy: { count: toBuy.length, late: toBuy.filter((r) => r.late).length },
    machines,
  });
  return { kpis, load: machineLoad(machines) };
}
