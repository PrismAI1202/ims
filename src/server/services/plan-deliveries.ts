import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { planNeeds, stopped, type JobNeeds, type Short, type Wait } from "@/lib/plan-materials";
import type { PlanContext } from "@/lib/machine-plan";
import { planContext, planMaterials } from "./planning";

type Db = PrismaClient;

// Planned jobs that depend on a delivery. The planner, the store incharge and production all read this same list, so whoever hears first
// that a delivery is late knows which jobs it stops.

export interface JobAtRisk { id: string; machine: string; part: string; name: string; qty: number; start: number; waits: Wait[]; short: Short[] }

/** What each job on this plan is short of, and the deliveries it waits for. */
export const needsOnPlan = async (ctx: PlanContext, db: Db = defaultDb): Promise<Map<string, JobNeeds>> => planNeeds(ctx.runs, await planMaterials(db, new Date(ctx.now)), ctx.now);

/** Jobs still to finish that can't run as things stand (`short`), first; then the ones that can only run if a delivery comes in time. By start. */
export async function jobsAtRisk(db: Db = defaultDb, now = new Date()): Promise<JobAtRisk[]> {
  const ctx = await planContext(db, now), needs = await needsOnPlan(ctx, db), code = new Map(ctx.machines.map((m) => [m.id, m.code]));
  return ctx.runs.flatMap((r): JobAtRisk[] => {
    const x = needs.get(r.id), part = r.fgItemId ? ctx.parts[r.fgItemId] : undefined;
    if (!x || !part || !(x.waits.length || stopped(x.short))) return [];
    return [{ id: r.id, machine: code.get(r.machineId) ?? "?", part: part.code, name: part.name, qty: r.qty ?? 0, start: r.start, waits: x.waits, short: x.short.filter((s) => s.stops) }];
  }).sort((a, b) => Number(b.short.length > 0) - Number(a.short.length > 0) || a.start - b.start);
}
