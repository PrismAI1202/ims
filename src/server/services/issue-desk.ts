import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { storeOfCategory, storeOfLocation, type StoreKind } from "@/lib/stores";
import { sortForPicking } from "./fifo";
import { pickableLots, regrindRule } from "./inventory";
import { openIssueSlips } from "./stores";

type Db = PrismaClient;
const MIN = 60_000;

// The Issue desk: MR slips and returns for every store in one place. An MR slip can pull items from several stores; each item is
// picked from (or returned to) its own store. Issuing is FIFO by default: the oldest lots are ticked, alternates and regrind never.

export interface MrSlipRow {
  id: string; number: string; status: "OPEN" | "PARTIAL" | "ISSUED"; raisedAt: string; waitedMin: number; late: boolean;
  machine: string | null; job: string | null; // the part (and customer PO) the machine runs that day, from the machine plan
  lines: { code: string; name: string; category: string; store: StoreKind; qty: number; issued: number; uom: string }[];
  slips: string[]; // issue slips it went out on
}

const LATE_MIN = 30; // an MR slip waiting longer than this is shown red

/** Open MR slips (oldest first), then those issued in the last day. */
export async function mrSlips(db: Db = defaultDb, now = new Date()): Promise<MrSlipRow[]> {
  const since = new Date(now.getTime() - 24 * 60 * MIN);
  const [reqs, machines] = await Promise.all([
    db.materialRequest.findMany({
      where: { OR: [{ status: { in: ["OPEN", "PARTIAL"] } }, { createdAt: { gte: since } }] }, orderBy: { createdAt: "asc" }, take: 300,
      include: { lines: { include: { item: true, issues: { select: { slipNumber: true } } } } },
    }),
    db.machine.findMany({ select: { id: true, code: true } }),
  ]);
  const code = new Map(machines.map((m) => [m.id, m.code]));
  const jobs = await jobsOn(db, reqs.flatMap((r) => (r.machineId ? [{ machineId: r.machineId, at: r.createdAt }] : [])));
  const rows = reqs.map((r): MrSlipRow => {
    const waited = Math.max(0, Math.round((now.getTime() - r.createdAt.getTime()) / MIN));
    const open = r.status !== "ISSUED";
    return {
      id: r.id, number: r.requestNumber, status: r.status as MrSlipRow["status"], raisedAt: r.createdAt.toISOString(), waitedMin: waited,
      late: open && waited > LATE_MIN, machine: r.machineId ? code.get(r.machineId) ?? null : null,
      job: r.machineId ? jobs.get(askKey(r.machineId, r.createdAt)) ?? null : null,
      lines: r.lines.map((l) => ({ code: l.item.code, name: l.item.name, category: l.item.category, store: storeOfCategory(l.item.category), qty: Number(l.qty), issued: Number(l.issuedQty), uom: l.item.uom })),
      slips: [...new Set(r.lines.flatMap((l) => l.issues.map((i) => i.slipNumber).filter((s): s is string => !!s)))],
    };
  });
  return [...rows.filter((r) => r.status !== "ISSUED"), ...rows.filter((r) => r.status === "ISSUED").reverse()];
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
export interface LotChoice {
  lotNumber: string; bin: string; available: number; receivedAt: string; supplier: string; make: string | null; kind: LotKind;
  note: string; // "Received 02 Nov", "grade H110 approved", "grade X not approved"
}
export interface IssueLineView {
  id: string; code: string; name: string; category: string; store: StoreKind; uom: string; qty: number; issued: number; remaining: number;
  packSize: number | null; lots: LotChoice[];
  regrind: { share: number; bomFor: string } | null; // regrind this resin may take, from the BOM the machine runs
}
export interface IssueSlipView { id: string; number: string; machine: string | null; job: string | null; raisedAt: string; lines: IssueLineView[] }

/** One open MR slip, ready to issue: every line still to fill, with the lots it may take, oldest first, then alternates and regrind. */
export async function slipToIssue(requestId: string, db: Db = defaultDb): Promise<IssueSlipView | null> {
  const r = await db.materialRequest.findUnique({ where: { id: requestId }, include: { lines: { include: { item: true } } } });
  if (!r || r.status === "ISSUED") return null;
  const machine = r.machineId ? (await db.machine.findUnique({ where: { id: r.machineId }, select: { code: true } }))?.code ?? null : null;
  const job = r.machineId ? (await jobsOn(db, [{ machineId: r.machineId, at: r.createdAt }])).get(askKey(r.machineId, r.createdAt)) ?? null : null;
  const open = r.lines.filter((l) => Number(l.issuedQty) < Number(l.qty) - 1e-9);

  const lines = await Promise.all(open.map(async (l): Promise<IssueLineView> => {
    const rule = await regrindRule(db, l.id);
    const own = sortForPicking(await pickableLots(l.itemId, db));
    const reg = rule ? (await Promise.all(rule.regrindItemIds.map((id) => pickableLots(id, db)))).flat() : [];
    const lotIds = [...own, ...reg].map((x) => x.lotId);
    const [info, grades] = await Promise.all([
      db.lot.findMany({ where: { id: { in: lotIds } }, select: { id: true, make: true, returnSource: true, grnLine: { select: { grn: { select: { po: { select: { supplierId: true, supplier: { select: { name: true } } } } } } } } } }),
      db.equivalentGrade.findMany({ where: { group: { itemId: l.itemId } }, select: { supplierId: true, gradeName: true, status: true } }),
    ]);
    const meta = new Map(info.map((x) => [x.id, x]));
    const store = storeOfCategory(l.item.category);
    const choices = (lots: typeof own, regrind: boolean): LotChoice[] => lots.flatMap((lot) => {
      const m = meta.get(lot.lotId);
      const supplierId = m?.grnLine?.grn.po.supplierId;
      const mine = regrind ? [] : grades.filter((g) => g.supplierId === supplierId);
      const approved = mine.find((g) => g.status === "APPROVED");
      const kind: LotKind = regrind ? "regrind" : mine.length === 0 ? "fifo" : approved ? "alt" : "blocked";
      const note = regrind ? `Regrind${m?.returnSource ? ` · from ${m.returnSource.replace("_", " ").toLowerCase()}` : ""}`
        : approved ? `Approved grade ${approved.gradeName}` : mine.length ? `Grade ${mine[0].gradeName} not approved by QA` : `Received ${lot.receivedAt.toISOString().slice(0, 10)}`;
      return lot.locations.map((loc) => ({
        lotNumber: lot.lotNumber, bin: loc.code, available: loc.qty, receivedAt: lot.receivedAt.toISOString(),
        supplier: m?.grnLine?.grn.po.supplier.name ?? (regrind ? "Regrind" : "In-house"), make: m?.make ?? null, kind, note,
      }));
    });
    return {
      id: l.id, code: l.item.code, name: l.item.name, category: l.item.category, store, uom: l.item.uom,
      qty: Number(l.qty), issued: Number(l.issuedQty), remaining: Number(l.qty) - Number(l.issuedQty), packSize: l.item.packSize === null ? null : Number(l.item.packSize),
      lots: [...choices(own, false), ...choices(sortForPicking(reg), true)], regrind: rule ? { share: rule.share, bomFor: rule.bomFor } : null,
    };
  }));
  return { id: r.id, number: r.requestNumber, machine, job, raisedAt: r.createdAt.toISOString(), lines };
}

// ───────── Returns to the store ─────────

export interface ReturnRow {
  key: string; slipNumber: string; requestNumber: string; machine: string | null; issuedAt: string;
  lotNumber: string; itemCode: string; category: string; store: StoreKind; uom: string; issued: number; out: number;
  bins: { code: string; label: string }[]; // bins of the store it goes back to, the one it came from first
  from: string | null; // the bin it was issued from
}

/** Material still out on issue slips (the rest of a sack, unused inserts), with the bins of the store it goes back to. */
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
      lotNumber: l.lotNumber, itemCode: l.itemCode, category: l.category, store, uom: l.uom, issued: l.issued, out: l.out, from: came,
      bins: ordered.map((b) => ({ code: b.code, label: `${b.code} · ${b.balances[0]?.lot.item.code ?? "empty"}${b.code === came ? " (issued from)" : ""}` })),
    };
  });
}
