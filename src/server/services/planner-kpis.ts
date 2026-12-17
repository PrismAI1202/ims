import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { buildPlannerKpis, machineLoad, type Kpi, type MachineLoad, type MachineWeek } from "@/lib/planner-kpis";
import { planMrp } from "./mrp";
import { mondayOf, planWeek } from "./planning";
import { stockByItem, supplyByItem } from "./stock";
import { needsPo } from "./supply-steps";

type Db = PrismaClient;
const DAY = 86_400_000;

/** Scrap allowance for the shortage check: the MRP screen's default. */
const SCRAP_PCT = 2;

/**
 * The Planner's Home KPIs. Every number comes from the same rules as the screen the tile opens: MRP (shortages, items to buy),
 * the machine plan (unplanned parts, machine load) and Orders (overdue deliveries, late POs).
 */
export async function plannerKpis(db: Db = defaultDb, now = new Date()): Promise<{ kpis: Kpi[]; load: MachineLoad }> {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [demand, week, mrp, openPos, stock, supply] = await Promise.all([
    db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { lte: new Date(today.getTime() + 8 * DAY) } },
      select: { type: true, dueDate: true, qty: true, shippedQty: true },
    }),
    planWeek(mondayOf(now), db, now),
    planMrp({ horizonDays: 7, scrapPct: SCRAP_PCT, today: now }, db),
    db.purchaseOrder.findMany({ where: { status: { in: ["APPROVED", "PARTIAL"] } }, select: { lines: { select: { expectedDate: true, qty: true, receivedQty: true } } } }),
    stockByItem(db),
    supplyByItem(db),
  ]);

  const machines: MachineWeek[] = week.machines.map((m) => {
    const slots = week.slots.filter((s) => s.machineId === m.id);
    return { code: m.code, jobDays: slots.filter((s) => s.kind === "JOB").length, blockedDays: slots.filter((s) => s.kind !== "JOB").length, days: week.days.length };
  });
  const toBuy = stock.filter((r) => needsPo(r, supply.get(r.itemId) ?? { openPoQty: 0, toPutAway: 0 }));

  const kpis = buildPlannerKpis({
    now,
    demand: demand.map((d) => ({ type: d.type, dueDate: d.dueDate, qty: Number(d.qty), shippedQty: Number(d.shippedQty) })),
    unplannedParts: week.jobs.filter((j) => j.left > 0).length,
    shortMaterials: mrp.rows.filter((r) => r.role !== "FG" && !r.inHouse && r.projected < 0).length,
    latePos: openPos.filter((p) => p.lines.some((l) => l.expectedDate && l.expectedDate < today && Number(l.receivedQty) < Number(l.qty))).length,
    toBuy: { count: toBuy.length, belowMin: toBuy.filter((r) => r.status === "RED").length },
    machines,
  });
  return { kpis, load: machineLoad(machines) };
}
