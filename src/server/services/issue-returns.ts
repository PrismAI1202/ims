import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { needsFor } from "@/lib/bom-need";
import { leftOut, lineStage, neededFor, toReturn } from "@/lib/job-materials";
import { partsMade } from "./parts-made";
import { MACHINE_RETURN } from "./returns";

type Db = PrismaClient;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// What is still out on issue slips, and how much of it is to come back.

/** Issues from before slips had numbers are followed on their request. */
export const slipOf = (l: { slipNumber: string | null; requestLine: { request: { requestNumber: string } } }) => l.slipNumber ?? l.requestLine.request.requestNumber;

/** Every issue of these lots, by issue id: what is still out (`left`: what it gave, less what was used and what came back) and what came back (`returned`). */
export async function leftOnIssues(lots: string[], db: Db = defaultDb): Promise<Map<string, { left: number; returned: number }>> {
  const lotIds = [...new Set(lots)];
  const [issued, used, returned] = await Promise.all([
    db.issueLine.findMany({ where: { lotId: { in: lotIds } }, orderBy: { issuedAt: "asc" }, select: { id: true, lotId: true, qty: true, slipNumber: true, requestLine: { select: { request: { select: { machineId: true, requestNumber: true } } } } } }),
    db.productionLotUse.findMany({ where: { lotId: { in: lotIds } }, select: { lotId: true, qty: true, booking: { select: { machineId: true } } } }),
    db.stockTransaction.findMany({ where: { lotId: { in: lotIds }, type: "RETURN", refType: MACHINE_RETURN }, select: { lotId: true, qty: true, refId: true } }),
  ]);
  const iss = Map.groupBy(issued, (r) => r.lotId), use = Map.groupBy(used, (r) => r.lotId), ret = Map.groupBy(returned, (r) => r.lotId);
  return new Map([...iss].flatMap(([id, rows]) => {
    const gave = rows.map((l) => ({ id: l.id, slip: slipOf(l), machineId: l.requestLine.request.machineId, qty: Number(l.qty) }));
    const back = (ret.get(id) ?? []).map((r) => ({ slip: r.refId, qty: Number(r.qty) }));
    const left = leftOut(gave, (use.get(id) ?? []).map((u) => ({ machineId: u.booking.machineId, qty: Number(u.qty) })), back), unreturned = leftOut(gave, [], back);
    return gave.map((g) => [g.id, { left: left.get(g.id)!, returned: r3(g.qty - unreturned.get(g.id)!) }] as const);
  }));
}

/** `left`: not used and not brought back. `toReturn`: the part of it the job doesn't need. `returned`: what came back. */
export interface IssueState { left: number; toReturn: number; returned: number }

/**
 * Where these issues stand. Only what went out beyond the job's need is to be returned: the BOM's quantity (every stage, so inserts and
 * packing too) for the parts planned, or for the parts made once the job is closed, plus anything asked for as extra. All of a job's
 * issues are looked at together. A request with no job is measured against what it asked for; for a job taken off the plan nothing is needed.
 */
export async function issueStates(issueIds: string[], db: Db = defaultDb): Promise<Map<string, IssueState>> {
  if (issueIds.length === 0) return new Map();
  const asked = await db.materialRequest.findMany({ where: { lines: { some: { issues: { some: { id: { in: issueIds } } } } } }, select: { id: true, planSlotId: true } });
  const jobs = [...new Set(asked.flatMap((r) => r.planSlotId ?? []))], loose = asked.filter((r) => !r.planSlotId).map((r) => r.id);
  const [lines, slots] = await Promise.all([
    db.materialRequestLine.findMany({
      where: { request: { OR: [{ planSlotId: { in: jobs } }, { id: { in: loose } }] }, issues: { some: {} } },
      select: { itemId: true, qty: true, extraQty: true, stage: true, item: { select: { category: true } }, request: { select: { id: true, planSlotId: true, fgItemId: true } }, issues: { select: { id: true, qty: true, lotId: true, issuedAt: true } } },
    }),
    db.planSlot.findMany({ where: { id: { in: jobs } }, select: { id: true, machineId: true, fgItemId: true, startAt: true, endAt: true, qty: true, result: true } }),
  ]);
  const [left, made, boms] = await Promise.all([
    leftOnIssues(lines.flatMap((l) => l.issues.map((i) => i.lotId)), db),
    partsMade(slots.filter((s) => s.result), db),
    db.bom.findMany({ where: { fgItemId: { in: slots.flatMap((s) => s.fgItemId ?? []) } }, include: { mould: true, lines: { include: { item: true } } } }),
  ]);
  const bomOf = new Map(boms.map((b) => [b.fgItemId, b])), slotOf = new Map(slots.map((s) => [s.id, s]));

  // What each job needs of each material. An item can be on a BOM once per stage, so its lines are added up.
  const needs = new Map(slots.map((s) => {
    const bom = bomOf.get(s.fgItemId ?? ""), parts = s.result ? made.get(s.id) ?? 0 : s.qty ?? 0, of = new Map<string, { mould: number; later: number }>();
    if (bom) for (const x of needsFor({
      cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG: Number(bom.mould.runnerWeightG ?? 0),
      lines: bom.lines.map((l) => ({
        itemId: l.itemId, code: l.item.code, name: l.item.name, category: l.item.category, kind: l.kind, stage: l.stage, uom: l.item.uom, packSize: null,
        pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart),
      })),
    }, parts)) {
      const was = of.get(x.line.itemId) ?? { mould: 0, later: 0 }, key = lineStage(x.line) === "MOULDING" ? "mould" as const : "later" as const;
      of.set(x.line.itemId, { ...was, [key]: r3(was[key] + x.qty) });
    }
    return [s.id, { of, parts }];
  }));

  const out = new Map<string, IssueState>();
  for (const group of Map.groupBy(lines, (l) => `${l.request.planSlotId ?? l.request.id}|${l.itemId}`).values()) {
    const { request, itemId } = group[0], slot = slotOf.get(request.planSlotId ?? ""), job = needs.get(slot?.id ?? "");
    const issues = group.flatMap((l) => l.issues).sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime())
      .map((i) => ({ id: i.id, qty: Number(i.qty), ...left.get(i.id)! }));
    const extra = (late: boolean) => group.reduce((a, l) => a + (slot && (l.stage === "ASSEMBLY" || l.stage === "PACKING") === late ? Number(l.extraQty) : 0), 0), need = job?.of.get(itemId);
    const offPlan = !slot && !!request.fgItemId;
    const needed = neededFor({
      need: need?.mould ?? null, later: r3((need?.later ?? 0) + extra(true)), asked: group.reduce((a, l) => a + Number(l.qty), 0) - extra(true) - extra(false), askedExtra: extra(false), used: r3(issues.reduce((a, i) => a + i.qty - i.left - i.returned, 0)),
      closed: offPlan || !!slot?.result, made: offPlan ? 0 : job?.parts ?? 0,
      counted: ["BOP", "PACKAGING"].includes(group[0].item.category),
    });
    const back = toReturn({ issues, needed });
    for (const i of issues) out.set(i.id, { left: i.left, returned: i.returned, toReturn: back.get(i.id)! });
  }
  return out;
}
