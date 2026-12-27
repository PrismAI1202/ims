import { hasStarted } from "@/lib/production-day";
import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import type { Pipeline } from "@/lib/admin-home";
import { mrSlips } from "./issue-desk";
import { pendingCounts } from "./quality";
import { pdirWaiting } from "./pdir";

type Db = PrismaClient;
const DAY = 86_400_000;

/** The plant's four hand-overs for the admin's Home: what the store still has to give, what the machines still have to make, what waits on QA, what is ready to send. */
export async function pipeline(db: Db = defaultDb, now = new Date()): Promise<Pipeline> {
  const [slips, qa, pdir, held, jobs, boxes] = await Promise.all([
    mrSlips(db, now),
    pendingCounts(db),
    pdirWaiting(db),
    db.lot.count({ where: { pdiStatus: "HOLD", balances: { some: { qty: { gt: 0 } } } } }),
    // Jobs on the machine plan that are running, late, or start in the next 7 days and aren't closed.
    db.planSlot.findMany({ where: { kind: "JOB", result: null, qty: { gt: 0 }, startAt: { lt: new Date(now.getTime() + 7 * DAY) } }, select: { id: true, qty: true, startAt: true, endAt: true, startedAt: true } }),
    db.fgBox.findMany({ where: { status: "IN_STOCK", lot: { pdiStatus: { notIn: ["PENDING", "HOLD"] } } }, select: { qty: true } }),
  ]);
  const made = new Map((await db.productionBooking.groupBy({ by: ["planSlotId"], _sum: { goodParts: true }, where: { planSlotId: { in: jobs.map((j) => j.id) } } }))
    .map((b) => [b.planSlotId!, b._sum.goodParts ?? 0]));
  const open = slips.filter((s) => s.status !== "ISSUED");
  const t = now.getTime();
  const left = jobs.map((j) => ({ ...j, left: Math.max(0, (j.qty ?? 0) - (made.get(j.id) ?? 0)) })).filter((j) => j.left > 0);
  return {
    store: { slips: open.length, late: open.filter((s) => s.late).length, cantCover: open.filter((s) => s.supply === "none").length },
    moulding: { parts: left.reduce((a, j) => a + j.left, 0), jobs: left.length, running: left.filter((j) => j.startAt.getTime() <= t && j.endAt.getTime() > t && hasStarted(j.startAt.getTime(), j.startedAt?.getTime() ?? null, made.get(j.id) ?? 0)).length, late: left.filter((j) => j.endAt.getTime() <= t).length },
    qa: { iqc: qa.IQC, firstQc: qa.FIRST_QC, finalQc: qa.FINAL_QC, pdi: qa.PDI, pdir, held },
    dispatch: { boxes: boxes.length, parts: boxes.reduce((a, b) => a + Number(b.qty), 0) },
  };
}
