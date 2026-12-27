import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "../db";
import { varianceRows, type VarBomLine, type VarItem } from "@/lib/bom-variance";
import { gradeItemsOf } from "./equivalents";
import { forMoulding } from "./bom-math";

type Db = PrismaClient;

/**
 * One BOM over some dates: the runs booked, what the BOM says they should have taken (ideal), and what the stores issued for this part's
 * jobs less returns (used). An MR slip belongs to the part its job makes (`MaterialRequest.fgItemId`, else its planned job's part).
 * Issues on slips with no job are counted per material as `unlinked`, and those for jobs with no run booked in the dates as `waiting`; neither is in Used.
 */
export async function bomRun(bomId: string, from: Date, to: Date, db: Db = defaultDb) {
  const bom = await db.bom.findUniqueOrThrow({ where: { id: bomId }, select: { fgItemId: true, lines: { include: { item: true } }, alternates: { where: { kind: "REGRIND", itemId: { not: null } }, include: { item: true } } } });
  // An approved grade that is a Materials item of its own counts as the default material it replaces, as a grade lot of that item would.
  const gradeAlts = await db.bomAlternate.findMany({ where: { bomId, kind: "GRADE", gradeId: { not: null } }, select: { gradeId: true } });
  const gradeItems = await gradeItemsOf(db, gradeAlts.map((a) => a.gradeId!));
  const asBom = (itemId: string) => gradeItems.get(itemId)?.forItemId ?? itemId;
  const forPart = { OR: [{ fgItemId: bom.fgItemId }, { fgItemId: null, planSlot: { fgItemId: bom.fgItemId } }] };
  const noJob = { fgItemId: null, planSlotId: null };
  const bomItemIds = [...bom.lines.map((l) => l.itemId), ...bom.alternates.map((a) => a.itemId!)];
  const lookFor = [...bomItemIds, ...gradeItems.keys()];

  const [runs, ideal, issues, loose] = await Promise.all([
    db.productionBooking.findMany({
      where: { bomId, producedAt: { gte: from, lt: to } }, orderBy: { producedAt: "desc" },
      select: { id: true, planSlotId: true, bookingNumber: true, producedAt: true, shift: true, shots: true, goodParts: true, rejectParts: true, machine: { select: { code: true } } },
    }),
    db.bookingConsumption.groupBy({ by: ["itemId"], _sum: { expectedQty: true }, where: { booking: { bomId, producedAt: { gte: from, lt: to } } } }),
    db.issueLine.findMany({ where: { issuedAt: { gte: from, lt: to }, requestLine: { request: forPart } }, select: { qty: true, slipNumber: true, lot: { select: { itemId: true } }, requestLine: { select: { request: { select: { planSlotId: true } } } } } }),
    db.issueLine.findMany({ where: { issuedAt: { gte: from, lt: to }, lot: { itemId: { in: lookFor } }, requestLine: { request: noJob } }, select: { qty: true, lot: { select: { itemId: true } } } }),
  ]);
  const slips = [...new Set(issues.map((i) => i.slipNumber).filter((s): s is string => !!s))];
  const returns = slips.length
    ? await db.stockTransaction.findMany({ where: { type: "RETURN", refType: "MACHINE_RETURN", refId: { in: slips }, createdAt: { gte: from, lt: to } }, select: { qty: true, refId: true, lot: { select: { itemId: true } } } })
    : [];

  const add = (m: Map<string, number>, k: string, v: number) => m.set(asBom(k), (m.get(asBom(k)) ?? 0) + v);
  // A slip for a planned job counts once that job has a run booked in these dates; before that its material is still at the machine.
  const booked = new Set(runs.map((r) => r.planSlotId).filter(Boolean));
  const ran = (planSlotId: string | null) => !planSlotId || booked.has(planSlotId);
  const slipRan = new Map(issues.filter((i) => i.slipNumber).map((i) => [i.slipNumber!, ran(i.requestLine.request.planSlotId)]));
  const used = new Map<string, number>(), unlinked = new Map<string, number>(), waiting = new Map<string, number>();
  for (const i of issues) add(ran(i.requestLine.request.planSlotId) ? used : waiting, i.lot.itemId, Number(i.qty));
  for (const r of returns) add(slipRan.get(r.refId ?? "") === false ? waiting : used, r.lot.itemId, -Number(r.qty));
  for (const i of loose) add(unlinked, i.lot.itemId, Number(i.qty));
  const idealBy = new Map(ideal.map((c) => [c.itemId, Number(c._sum.expectedQty ?? 0)]));

  const others = [...used.keys()].filter((id) => !bomItemIds.includes(id));
  const items = new Map<string, VarItem>((others.length ? await db.item.findMany({ where: { id: { in: others } }, select: { id: true, code: true, name: true, uom: true } }) : [])
    .map((it) => [it.id, { itemId: it.id, code: it.code, name: it.name, uom: it.uom }]));
  const lines: VarBomLine[] = forMoulding(bom.lines) // what the press uses; assembly and packing materials aren't issued to a machine
    .sort((a, b) => a.item.code.localeCompare(b.item.code))
    .map((l): VarBomLine => ({ itemId: l.itemId, code: l.item.code, name: l.item.name, uom: l.item.uom, kind: l.kind as VarBomLine["kind"], pct: l.pct === null ? null : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? null : Number(l.qtyPerPart) }))
    // Regrind the BOM allows in place of a resin comes after the default lines.
    .concat(bom.alternates.map((a) => ({ itemId: a.itemId!, code: a.item!.code, name: a.item!.name, uom: a.item!.uom, kind: "REGRIND", pct: a.maxPct === null ? null : Number(a.maxPct), qtyPerPart: null, forItemId: a.forItemId })));

  const totals = runs.reduce((a, r) => ({ shots: a.shots + r.shots, good: a.good + r.goodParts, rejects: a.rejects + r.rejectParts }), { shots: 0, good: 0, rejects: 0 });
  return {
    ...varianceRows(lines, idealBy, used, unlinked, items, waiting),
    runs: runs.map((r) => ({ id: r.id, number: r.bookingNumber, at: r.producedAt, shift: r.shift, machine: r.machine.code, shots: r.shots, good: r.goodParts, rejects: r.rejectParts })),
    totals: { runs: runs.length, ...totals },
  };
}
