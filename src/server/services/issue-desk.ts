import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { storeOfCategory, storeOfLocation, type StoreKind } from "@/lib/stores";
import { sortForPicking } from "./fifo";
import { DomainError, gradeRule, issueOnSlip, pickableLots, regrindRule } from "./inventory";
import { spreadOverBags, type Bag } from "@/lib/bag-picks";
import { jobLabels, loadPlan } from "./job-materials";
import { openIssueSlips } from "./stores";
import { fmtMoment } from "@/lib/plant-time";
import { slipTurn } from "@/lib/slip-turn";

type Db = PrismaClient;
const MIN = 60_000;

// The Issue desk: MR slips and returns for every store in one place. An MR slip can pull items from several stores; each item is
// picked from (or returned to) its own store. Issuing is FIFO by default: the oldest lots are ticked, alternates and regrind never.

export interface MrSlipRow {
  id: string; number: string; status: "OPEN" | "PARTIAL" | "ISSUED"; raisedAt: string; waitedMin: number; late: boolean;
  startsAt: string | null; // when the planned job it is for starts; null when it was asked for without one
  machine: string | null; job: string | null; // the part (and customer PO) the machine runs that day, from the machine plan
  lines: { itemId: string; code: string; name: string; category: string; store: StoreKind; qty: number; issued: number; uom: string; have: number; short: number }[]; // have: stock that can go out now; short: how much of what is left it doesn't cover
  supply: "all" | "some" | "none"; // how much of what is left to issue the store can give now
  slips: string[]; // issue slips it went out on
}

const LATE_MIN = 30; // an MR slip waiting longer than this is shown red, unless its job has yet to start

/**
 * Open MR slips: those for planned jobs in the order the jobs start, then those nothing went out on yet, then part-issued ones, each
 * oldest first. Other slips the store has nothing in stock for come after these, and those issued in the last day come last.
 */
export async function mrSlips(db: Db = defaultDb, now = new Date()): Promise<MrSlipRow[]> {
  const since = new Date(now.getTime() - 24 * 60 * MIN);
  const include = { lines: { include: { item: true, issues: { select: { slipNumber: true } } } } } as const, open = { in: ["OPEN", "PARTIAL"] } satisfies Prisma.EnumRequestStatusFilter;
  const [forJobs, others, done, machines] = await Promise.all([
    db.materialRequest.findMany({ where: { planSlotId: { not: null }, status: open }, orderBy: { createdAt: "asc" }, include }), // never cut off by old slips
    db.materialRequest.findMany({ where: { planSlotId: null, status: open }, orderBy: { createdAt: "asc" }, include }), // nor is a new request
    db.materialRequest.findMany({ where: { status: "ISSUED", createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, include }),
    db.machine.findMany({ select: { id: true, code: true } }),
  ]);
  const reqs = [...forJobs, ...others, ...done], code = new Map(machines.map((m) => [m.id, m.code]));
  const jobs = await jobsOn(db, reqs.flatMap((r) => (r.machineId ? [{ machineId: r.machineId, at: r.createdAt }] : [])));
  const [planned, stock] = await Promise.all([plannedJobs(db, reqs, now), issuable(db, reqs.flatMap((r) => (r.status === "ISSUED" ? [] : r.lines.filter((l) => Number(l.issuedQty) < Number(l.qty)).map((l) => l.itemId))))]);
  const rows = reqs.map((r): MrSlipRow => {
    const waited = Math.max(0, Math.round((now.getTime() - r.createdAt.getTime()) / MIN));
    const open = r.status !== "ISSUED", job = planned.get(r.id), start = job?.start ?? null;
    const lines = r.lines.map((l) => {
      const left = open ? Math.max(Number(l.qty) - Number(l.issuedQty), 0) : 0, have = stock.get(l.itemId) ?? 0;
      return { itemId: l.itemId, code: l.item.code, name: l.item.name, category: l.item.category, store: storeOfCategory(l.item.category), qty: Number(l.qty), issued: Number(l.issuedQty), uom: l.item.uom, have, short: Math.max(Math.round((left - have) * 1000) / 1000, 0) };
    });
    const left = lines.filter((l) => l.issued < l.qty);
    return {
      id: r.id, number: r.requestNumber, status: r.status as MrSlipRow["status"], raisedAt: r.createdAt.toISOString(), waitedMin: waited,
      late: open && waited > LATE_MIN && (start === null || start <= now.getTime()), startsAt: start === null ? null : new Date(start).toISOString(), machine: r.machineId ? code.get(r.machineId) ?? null : null,
      job: job?.text ?? (r.machineId ? jobs.get(askKey(r.machineId, r.createdAt)) ?? null : null),
      lines, supply: left.every((l) => l.short === 0) ? "all" : left.some((l) => l.have > 0) ? "some" : "none",
      slips: [...new Set(r.lines.flatMap((l) => l.issues.map((i) => i.slipNumber).filter((s): s is string => !!s)))],
    };
  });
  const turn = (r: MrSlipRow) => slipTurn(r) + (r.startsAt ?? r.raisedAt);
  return [...rows.filter((r) => r.status !== "ISSUED").sort((a, b) => turn(a).localeCompare(turn(b))), ...rows.filter((r) => r.status === "ISSUED").reverse()];
}

/** When each request the store can act on now was raised, oldest first: open, with something of it in stock. What the menu and Home count. */
export async function requestsToIssue(db: Db = defaultDb): Promise<Date[]> {
  const open = await db.materialRequest.findMany({
    where: { status: { in: ["OPEN", "PARTIAL"] } }, orderBy: { createdAt: "asc" },
    select: { createdAt: true, lines: { select: { itemId: true, qty: true, issuedQty: true } } },
  });
  const left = open.map((r) => ({ at: r.createdAt, items: r.lines.filter((l) => Number(l.issuedQty) < Number(l.qty)).map((l) => l.itemId) }));
  const stock = await issuable(db, left.flatMap((r) => r.items));
  return left.filter((r) => r.items.some((id) => (stock.get(id) ?? 0) > 0)).map((r) => r.at);
}

/** Stock of each item that may go out now: released, in a bin, and not of a grade QA hasn't approved. The same lots slipToIssue offers. */
async function issuable(db: Db, itemIds: string[]): Promise<Map<string, number>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();
  const [balances, grades] = await Promise.all([
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: "STORAGE" }, lot: { itemId: { in: ids }, qcStatus: { in: ["APPROVED", "DEVIATED"] } } },
      select: { qty: true, lot: { select: { itemId: true, grnLine: { select: { grn: { select: { po: { select: { supplierId: true } } } } } } } } },
    }),
    db.equivalentGrade.findMany({ where: { itemId: null, group: { itemId: { in: ids } } }, select: { supplierId: true, status: true, group: { select: { itemId: true } } } }),
  ]);
  const out = new Map<string, number>();
  for (const { qty, lot } of balances) {
    const mine = grades.filter((g) => g.group.itemId === lot.itemId && g.supplierId === lot.grnLine?.grn.po.supplierId);
    if (mine.length === 0 || mine.some((g) => g.status === "APPROVED")) out.set(lot.itemId, (out.get(lot.itemId) ?? 0) + Number(qty));
  }
  return out;
}

/** The job each slip was asked for, when production asked from the machine plan: "CAP-38 · CPO-77, starts 22 Dec, 14:00". */
async function plannedJobs(db: Db, reqs: { id: string; planSlotId: string | null; machineId: string | null; poNumbers: string[]; reason: string | null; lines: { stage: string | null }[] }[], now: Date): Promise<Map<string, { text: string; start: number | null }>> {
  const asked = reqs.filter((r) => r.planSlotId || r.poNumbers.length > 0);
  if (asked.length === 0) return new Map();
  const labels = await jobLabels(await loadPlan(db, now), asked, db);
  return new Map(asked.flatMap((r) => {
    const job = r.planSlotId ? labels.get(r.planSlotId) : undefined;
    const stages = r.lines.map((l) => l.stage), after = stages.includes("MOULDING") ? "" : stages.includes("ASSEMBLY") ? ", for assembly" : stages.includes("PACKING") ? ", for packing" : "";
    const what = job ? `${job.run} · ${job.part} · ${job.po === "stock" ? "For stock" : job.po}, ${job.end <= now.getTime() ? "ended" : job.start <= now.getTime() ? "planned for now" : `starts ${fmtMoment(job.start)}`}${after}` : r.poNumbers.join(", ");
    return what ? [[r.id, { text: r.reason ? `${what} (${r.reason})` : what, start: job?.start ?? null }] as const] : [];
  }));
}

const askKey = (machineId: string, at: Date) => `${machineId}|${at.getTime()}`;

/**
 * What each machine was running when an MR slip was raised: "CAP-38 · CPO-77", from the machine plan. The run covering that moment
 * wins; otherwise the next run that started within a day after it (a slip raised just before a mould change).
 */
async function jobsOn(db: Db, asks: { machineId: string; at: Date }[]): Promise<Map<string, string>> {
  if (asks.length === 0) return new Map();
  const times = asks.map((a) => a.at.getTime());
  const slots = await db.planSlot.findMany({
    where: {
      kind: "JOB", machineId: { in: [...new Set(asks.map((a) => a.machineId))] },
      endAt: { gt: new Date(Math.min(...times)) }, startAt: { lt: new Date(Math.max(...times) + 86_400_000) },
    },
    include: { demandLine: { select: { customerRef: true, customerPo: { select: { poNumber: true } } } } },
    orderBy: { startAt: "asc" },
  });
  const parts = new Map((await db.item.findMany({ where: { id: { in: slots.flatMap((s) => (s.fgItemId ? [s.fgItemId] : [])) } }, select: { id: true, code: true } })).map((i) => [i.id, i.code]));
  const out = new Map<string, string>();
  for (const a of asks) {
    const t = a.at.getTime();
    const mine = slots.filter((s) => s.machineId === a.machineId);
    const s = mine.find((x) => x.startAt.getTime() <= t && x.endAt.getTime() > t) ?? mine.find((x) => x.startAt.getTime() > t && x.startAt.getTime() < t + 86_400_000);
    if (!s) continue;
    const po = s.demandLine?.customerPo?.poNumber ?? s.demandLine?.customerRef;
    out.set(askKey(a.machineId, a.at), [s.fgItemId ? parts.get(s.fgItemId) : null, po].filter(Boolean).join(" · "));
  }
  return out;
}

// ───────── Issuing one MR slip ─────────

export type LotKind = "fifo" | "alt" | "regrind" | "blocked";
/** One lot in one bin. A lot Count & label split into bags lists them here (oldest bag first); the desk picks the lot, the bags follow. */
export interface LotChoice {
  lotNumber: string; bin: string; available: number; receivedAt: string; supplier: string; make: string | null; kind: LotKind;
  bags: { lotNumber: string; qty: number }[]; // empty for a lot never split
  note: string; // "Received 02 Nov", "grade H110 approved", "grade X not approved"
}
export interface IssueLineView {
  id: string; code: string; name: string; category: string; store: StoreKind; uom: string; qty: number; issued: number; remaining: number;
  packSize: number | null; lots: LotChoice[];
  regrind: { share: number; bomFor: string } | null; // regrind this resin may take, from the BOM the machine runs
  /** The most approved stand-ins may be of this material, when the job's BOM sets a limit; null: any amount. */
  standIn: { share: number; bomFor: string; /** Issued on this line before, in all and as stand-ins. */ had: number; hadGrade: number } | null;
  /** A regrind asked for on its own line: whether the job's BOM takes it (null when the slip names no job, so nothing can be checked). */
  regrindInBom: { ok: boolean; bomFor: string } | null;
}
export interface IssueSlipView { id: string; number: string; machine: string | null; job: string | null; raisedAt: string; lines: IssueLineView[] }

/** One open MR slip, ready to issue: every line still to fill, with the lots it may take, oldest first, then alternates and regrind. */
export async function slipToIssue(requestId: string, db: Db = defaultDb): Promise<IssueSlipView | null> {
  const r = await db.materialRequest.findUnique({ where: { id: requestId }, include: { lines: { include: { item: true } } } });
  if (!r || r.status === "ISSUED" || r.status === "CANCELLED") return null;
  const machine = r.machineId ? (await db.machine.findUnique({ where: { id: r.machineId }, select: { code: true } }))?.code ?? null : null;
  const job = (await plannedJobs(db, [r], new Date())).get(r.id)?.text ?? (r.machineId ? (await jobsOn(db, [{ machineId: r.machineId, at: r.createdAt }])).get(askKey(r.machineId, r.createdAt)) ?? null : null);
  const open = r.lines.filter((l) => Number(l.issuedQty) < Number(l.qty) - 1e-9);
  // The part the slip's job makes, and the regrind its BOM blends in: a regrind line is only offered lots the BOM takes.
  const fgItemId = r.fgItemId ?? (r.planSlotId ? (await db.planSlot.findUnique({ where: { id: r.planSlotId }, select: { fgItemId: true } }))?.fgItemId ?? null : null);
  const jobBom = fgItemId ? await db.bom.findUnique({ where: { fgItemId }, select: { fgItem: { select: { code: true } }, alternates: { select: { kind: true, itemId: true, gradeId: true } } } }) : null;
  const bomGrades = new Set(jobBom?.alternates.flatMap((a) => (a.kind === "GRADE" && a.gradeId ? [a.gradeId] : [])) ?? []);
  // Regrind the slip asks for on a line of its own is issued there, so a resin line doesn't offer the same lots a second time.
  const ownLines = new Set(r.lines.filter((l) => l.item.category === "REGRIND").map((l) => l.itemId));

  const lines = await Promise.all(open.map(async (l): Promise<IssueLineView> => {
    const rule = await regrindRule(db, l.id);
    const isRegrind = l.item.category === "REGRIND";
    const limit = isRegrind ? null : await gradeRule(db, l.itemId, fgItemId);
    const went = limit && Number(l.issuedQty) > 0 ? await db.issueLine.findMany({ where: { requestLineId: l.id }, select: { qty: true, lot: { select: { itemId: true, grnLine: { select: { grn: { select: { po: { select: { supplierId: true } } } } } } } } } }) : [];
    const standIn = limit && {
      share: limit.share, bomFor: limit.bomFor, had: went.reduce((a, i) => a + Number(i.qty), 0),
      hadGrade: went.filter((i) => (i.lot.itemId === l.itemId ? limit.supplierIds.includes(i.lot.grnLine?.grn.po.supplierId ?? "") : limit.itemIds.includes(i.lot.itemId))).reduce((a, i) => a + Number(i.qty), 0),
    };
    const regrindInBom = isRegrind && fgItemId ? { ok: !!jobBom?.alternates.some((b) => b.kind === "REGRIND" && b.itemId === l.itemId), bomFor: jobBom?.fgItem.code ?? "this part" } : null;
    const own = regrindInBom && !regrindInBom.ok ? [] : sortForPicking(await pickableLots(l.itemId, db));
    const reg = rule ? (await Promise.all(rule.regrindItemIds.filter((id) => !ownLines.has(id)).map((id) => pickableLots(id, db)))).flat() : [];
    // Approved grades that are Materials items of their own: their lots may stand in on this line (for a job, only those its BOM lists).
    const itemGrades = isRegrind ? [] : await db.equivalentGrade.findMany({ where: { group: { itemId: l.itemId }, itemId: { not: null }, status: "APPROVED" }, select: { id: true, itemId: true, gradeName: true, item: { select: { code: true } } } });
    const altLots = await Promise.all(itemGrades.map(async (g) => ({ g, lots: sortForPicking(await pickableLots(g.itemId!, db)) })));
    const lotIds = [...own, ...reg, ...altLots.flatMap((a) => a.lots)].map((x) => x.lotId);
    const [info, grades] = await Promise.all([
      db.lot.findMany({ where: { id: { in: lotIds } }, select: { id: true, make: true, returnSource: true, packNo: true, parentLot: { select: { lotNumber: true } }, grnLine: { select: { grn: { select: { po: { select: { supplierId: true, supplier: { select: { name: true } } } } } } } } } }),
      db.equivalentGrade.findMany({ where: { itemId: null, group: { itemId: l.itemId } }, select: { id: true, supplierId: true, gradeName: true, status: true } }),
    ]);
    const meta = new Map(info.map((x) => [x.id, x]));
    const store = storeOfCategory(l.item.category);
    const choices = (lots: typeof own, regrind: boolean, alt?: (typeof itemGrades)[number]): LotChoice[] => lots.flatMap((lot) => {
      const m = meta.get(lot.lotId);
      const supplierId = m?.grnLine?.grn.po.supplierId;
      const mine = regrind || alt ? [] : grades.filter((g) => g.supplierId === supplierId);
      const approved = mine.find((g) => g.status === "APPROVED");
      // A job's BOM lists the grades it may take; a slip with no job takes any grade QA approved.
      const allowed = approved && (!jobBom || mine.some((g) => g.status === "APPROVED" && bomGrades.has(g.id)));
      const altOk = alt && (!jobBom || bomGrades.has(alt.id));
      const kind: LotKind = regrind ? "regrind" : alt ? (altOk ? "alt" : "blocked") : mine.length === 0 ? "fifo" : allowed ? "alt" : "blocked";
      const note = regrind || isRegrind ? `Regrind${m?.returnSource ? ` · from ${m.returnSource.replace("_", " ").toLowerCase()}` : ""}`
        : alt ? (altOk ? `Approved grade ${alt.item?.code ?? alt.gradeName}` : `Grade ${alt.item?.code ?? alt.gradeName} not in the ${jobBom?.fgItem.code} BOM`)
        : allowed ? `Approved grade ${approved.gradeName}` : approved ? `Grade ${approved.gradeName} not in the ${jobBom?.fgItem.code} BOM` : mine.length ? `Grade ${mine[0].gradeName} not approved by QA` : `Received ${lot.receivedAt.toISOString().slice(0, 10)}`;
      return lot.locations.map((loc) => ({
        lotNumber: m?.parentLot?.lotNumber ?? lot.lotNumber, bin: loc.code, available: loc.qty, receivedAt: lot.receivedAt.toISOString(),
        supplier: m?.grnLine?.grn.po.supplier.name ?? (regrind || isRegrind ? "Regrind" : "In-house"), make: m?.make ?? null, kind, note,
        bags: m?.packNo != null ? [{ lotNumber: lot.lotNumber, qty: loc.qty }] : [],
      }));
    }).reduce<LotChoice[]>((out, c) => {
      // Bags of one lot in one bin become one row, in the order the oldest bag came.
      const row = out.find((x) => x.lotNumber === c.lotNumber && x.bin === c.bin);
      if (!row) out.push(c);
      else { row.available = Math.round((row.available + c.available) * 1000) / 1000; row.bags.push(...c.bags); }
      return out;
    }, []).map((c) => ({ ...c, bags: c.bags.sort((a, b) => a.lotNumber.localeCompare(b.lotNumber, "en", { numeric: true })) }));
    return {
      id: l.id, code: l.item.code, name: l.item.name, category: l.item.category, store, uom: l.item.uom,
      qty: Number(l.qty), issued: Number(l.issuedQty), remaining: Number(l.qty) - Number(l.issuedQty), packSize: l.item.packSize === null ? null : Number(l.item.packSize),
      lots: [...choices(own, false), ...altLots.flatMap((a) => choices(a.lots, false, a.g)), ...choices(sortForPicking(reg), true)], regrind: rule && rule.regrindItemIds.some((id) => !ownLines.has(id)) ? { share: rule.share, bomFor: rule.bomFor } : null, standIn, regrindInBom,
    };
  }));
  return { id: r.id, number: r.requestNumber, machine, job, raisedAt: r.createdAt.toISOString(), lines };
}

export interface LotPick { requestLineId: string; lotNumber: string; locationCode: string; qty: number; bags: string[]; fifoOverrideReason?: string; varianceReason?: string; userId?: string }

/**
 * Issues an MR slip picked lot by lot (one lot in one bin a row). Each pick is spread over the lot's bags in that bin, the bags the store
 * scanned first (`spreadOverBags`), so the ledger and the slip say which bag left; then `issueOnSlip` checks and issues it all at once.
 */
export async function issueLotsOnSlip(picks: LotPick[], db: Db = defaultDb) {
  const lines: Parameters<typeof issueOnSlip>[0] = [];
  for (const p of picks) {
    const lots = await db.lot.findMany({
      where: { OR: [{ lotNumber: p.lotNumber }, { parentLot: { lotNumber: p.lotNumber } }] },
      select: { lotNumber: true, packNo: true, item: { select: { uom: true } }, balances: { where: { qty: { gt: 0 }, location: { code: p.locationCode } }, select: { qty: true } } },
    });
    if (lots.length === 0) throw new DomainError(`Unknown lot ${p.lotNumber}.`);
    const bags: Bag[] = lots.flatMap((l) => l.balances.map((b) => ({ lotNumber: l.lotNumber, bin: p.locationCode, qty: Number(b.qty), packNo: l.packNo })))
      .sort((a, b) => (a.packNo ?? 0) - (b.packNo ?? 0));
    try {
      for (const b of spreadOverBags(p.lotNumber, bags, p.qty, p.bags, lots[0].item.uom)) {
        lines.push({ requestLineId: p.requestLineId, lotNumber: b.lotNumber, locationCode: b.bin, qty: b.qty, bagTag: b.bagTag, fifoOverrideReason: p.fifoOverrideReason, varianceReason: p.varianceReason, userId: p.userId });
      }
    } catch (e) { throw new DomainError(e instanceof Error ? e.message : String(e), [`bags_${p.requestLineId}|${p.lotNumber}|${p.locationCode}`]); }
  }
  return issueOnSlip(lines, db);
}

// ───────── Returns to the store ─────────

export interface ReturnRow {
  key: string; slipNumber: string; requestNumber: string; machine: string | null; issuedAt: string;
  lotNumber: string; itemCode: string; category: string; store: StoreKind; uom: string; issued: number; returned: number;
  out: number; // to come back: more than the job needs, less what is back already
  left: number; // everything not used and not back: the most that can be returned
  bins: { code: string; label: string }[]; // bins of the store it goes back to, the one it came from first
  from: string | null; // the bin it was issued from
  bags: string[]; // bags scanned or typed when it went out
}

/** Material given beyond what the job needs and not back yet (the rest of a sack, spare inserts), with the bins of the store it goes back to. */
export async function returnsToCheck(db: Db = defaultDb, now = new Date()): Promise<ReturnRow[]> {
  const slips = await openIssueSlips(db, now);
  const rows = slips.flatMap((s) => s.lines.filter((l) => l.out > 1e-9).map((l) => ({ s, l })));
  if (rows.length === 0) return [];
  const [bins, lastBin] = await Promise.all([
    db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" }, include: { balances: { where: { qty: { gt: 0 } }, take: 1, include: { lot: { select: { item: { select: { code: true } } } } } } } }),
    db.stockTransaction.findMany({ where: { type: "ISSUE", lot: { lotNumber: { in: rows.map((x) => x.l.lotNumber) } } }, orderBy: { createdAt: "desc" }, select: { lot: { select: { lotNumber: true } }, location: { select: { code: true } } } }),
  ]);
  const from = new Map<string, string>();
  for (const t of lastBin) if (t.location && !from.has(t.lot.lotNumber)) from.set(t.lot.lotNumber, t.location.code);
  return rows.map(({ s, l }) => {
    const store = storeOfCategory(l.category);
    const mine = bins.filter((b) => storeOfLocation(b) === store);
    const came = from.get(l.lotNumber) ?? null;
    const ordered = [...mine.filter((b) => b.code === came), ...mine.filter((b) => b.code !== came)];
    return {
      key: `${s.slipNumber}|${l.lotNumber}`, slipNumber: s.slipNumber, requestNumber: s.requestNumber, machine: s.machine, issuedAt: s.issuedAt.toISOString(),
      lotNumber: l.lotNumber, itemCode: l.itemCode, category: l.category, store, uom: l.uom, issued: l.issued, returned: l.returned, out: l.out, left: l.left, from: came, bags: l.bags,
      bins: ordered.map((b) => ({ code: b.code, label: `${b.code} · ${b.balances[0]?.lot.item.code ?? "empty"}${b.code === came ? " (issued from)" : ""}` })),
    };
  });
}
