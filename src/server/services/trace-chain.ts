import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { poKeyOf, basePo } from "@/lib/po-key";
import { fmtTime } from "@/lib/plant-time";
import { storeOfLocation } from "@/lib/stores";
import { checkHref, type QualityTab } from "@/lib/quality-tabs";
import { runLabel } from "@/lib/job-materials";
import { AT, creditShipments, flowOf, resolveStages, STAGES, statusLine, traceHref, type FlowPart, type RawState, type StageState } from "@/lib/trace";
import { bookingOf } from "./fg";
import { fileUrl } from "./storage";
import { poDeliveries, whereKey, type PoDelivery } from "./po-tracker";
import { recallView, type RecallView, type Tone } from "./trace-recall";
import { findCode, type Found } from "./trace-find";
import type { QcStageKey } from "./quality";
import { issueStates } from "./issue-returns";

type Db = PrismaClient;

// The trace of one production run: the customer's PO it was made for, the plan, every material lot with its receipt, and what became of
// the parts, up to the delivery. Any code of any stage lands on it, with its own stage marked. A code that many runs share (a GRN, an
// order, a dispatch) opens one of them and offers the others; a material lot, heat number or supplier PO opens the recall check.

export interface Fact { label: string; value: string; /** A code to trace next. */ q?: string; href?: string; /** QA's answer, opened inside the stage: a report by its id, or a lot still waiting. */ qa?: FactQa }
export interface FactQa { stage: QcStageKey; id: string; waits?: boolean }
/** `action`: where the warning is dealt with, for whoever may decide at that check. */
export interface Note { tone: Tone; text: string; action?: { label: string; href: string; tab: QualityTab } }
export interface MaterialCard {
  code: string; name: string; used: string | null; lot: string; sourceLabel: string; source: string; sourceQ: string; supplier: string; receipt: string; receiptQ: string | null; bins: string;
  qa: { text: string; tone: Tone }; coa: string | null; details: Fact[];
  /** Regrind is made here: the run it came from, one step at a time. */
  regrind: { run: string; steps: { name: string; text: string; links: { code: string; text: string }[] }[] } | null;
}
export interface StageView { name: string; state: StageState; chip: string; doc: string; docQ?: string; who: string; when: string; facts: Fact[]; notes: Note[]; materials: MaterialCard[]; /** What went out on the issue slips, item by item. */ issued?: IssuedItem[]; /** Which bins the material went into, item by item. */ binned?: BinnedItem[]; /** Every delivery of the whole PO, not only of the part traced. */ deliveries?: TracedDelivery[]; here: boolean }
/** `on`: the delivery this trace is about. */
export interface TracedDelivery extends PoDelivery { on: boolean }
export interface BinnedItem { code: string; name: string; uom: string; bin: string; /** What came into the bin, from staging or another bin. */ putIn: number; /** What is there now. */ now: number }
/** `withProduction`: for the job, not booked as used. `toReturn`: given beyond what the job needs and not back yet. Both null for consumables, which don't come back. */
export interface IssuedItem { code: string; name: string; uom: string; issued: number; returned: number; withProduction: number | null; toReturn: number | null }
export interface LotChoice { code: string; state: string; href: string; on: boolean }
export interface ChainView {
  kind: "CHAIN"; type: string; code: string; line: string; status: string; sub: string; stages: StageView[];
  /** Where the parts of the run are; empty before a run. */
  flow: FlowPart[];
  lots: { label: string; more: number; rows: LotChoice[] }; parts: { code: string; href: string; on: boolean }[];
  /** The lot a QA hold applies to, when some of it is still here. */
  hold: { lot: string; left: number } | null; held: { by: string | null; at: string; reason: string | null } | null;
  /** The same code as a recall check. */
  recall: string | null;
}
export interface ListView { kind: "LIST"; type: string; code: string; line: string; kpis: { label: string; value: string; sub: string }[]; groups: { title: string; rows: { code: string; text: string; chip: string; tone: Tone; href: string | null }[]; empty: string }[] }
export type TraceScreen = ChainView | RecallView | ListView | { kind: "NONE"; query: string };

const n = (x: unknown) => Number(x ?? 0);
const fmt = (x: number) => (Math.round(x * 1000) / 1000).toLocaleString("en-IN");
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const dueDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const when = (d: Date) => `${day(d)} · ${fmtTime(d.getTime())}`;
const uniq = <T,>(xs: T[]) => [...new Set(xs)];
const some = (xs: (string | null | undefined)[], max = 4) => { const u = uniq(xs.filter((x): x is string => !!x)); return u.slice(0, max).join(", ") + (u.length > max ? ` +${u.length - max} more` : "") || "—"; };
const plural = (k: number, one: string, many = `${one}s`) => `${fmt(k)} ${k === 1 ? one : many}`;
const REPORT: Record<QcStageKey, string> = { IQC: "IQC report", FIRST_QC: "First QC report", FINAL_QC: "Final QC report", PDI: "PDI report" };
const STATE_CHIP: Record<StageState, string> = { done: "Done", active: "In progress", next: "Up next", todo: "Not started", gap: "No record" };

// ───────── What to trace ─────────

interface Scope {
  type: string; code: string; at: number;
  runId?: string; lotId?: string; boxCode?: string; dispatchId?: string; requestId?: string;
  /** Material the search was about, for a chain with no run yet, and to say what it was found by. */
  materialIds?: string[];
  po?: { key: string; itemId: string };
  choices?: { label: string; lots: { code: string; state: string; on: boolean; href: string }[]; more: number };
  parts?: ChainView["parts"]; recall?: string;
  notes?: Note[];
}

const lotInclude = { item: true, balances: { where: { qty: { gt: 0 } }, include: { location: true } } } satisfies Prisma.LotInclude;
type FgLot = Prisma.LotGetPayload<{ include: typeof lotInclude }>;

/** The finished-goods lot of a run with its packs and the parts split off after assembly; or a lot that no run made, with its packs. */
async function familyOf(db: Db, run: { fgLotId: string | null; bookingNumber: string } | null, lotId?: string): Promise<FgLot[]> {
  const rows = await db.lot.findMany({
    where: { item: { category: "FG" }, OR: [...(run ? [{ supplierLotNo: run.bookingNumber }, ...(run.fgLotId ? [{ id: run.fgLotId }] : [])] : []), ...(lotId ? [{ id: lotId }, { parentLotId: lotId }] : [])] },
    include: lotInclude, orderBy: { lotNumber: "asc" },
  });
  return rows.sort((a, b) => Number(!!a.parentLotId) - Number(!!b.parentLotId));
}

/** Runs that used any of these lots, latest first, as choices for a code many runs share. */
async function runsUsing(db: Db, lotIds: string[], take = 31) {
  return db.productionBooking.findMany({ where: { lotUses: { some: { lotId: { in: lotIds } } } }, orderBy: { producedAt: "desc" }, take, select: { id: true, bookingNumber: true, fgLotId: true, producedAt: true, bom: { select: { fgItem: { select: { code: true } } } } } });
}
const fgNumbers = async (db: Db, ids: (string | null)[]) => new Map((await db.lot.findMany({ where: { id: { in: ids.filter((x): x is string => !!x) } }, select: { id: true, lotNumber: true } })).map((l) => [l.id, l.lotNumber]));

/** A code shared by several runs: opens the one asked for (or the latest) and offers the others. */
async function fromMaterials(db: Db, base: Pick<Scope, "type" | "code" | "at" | "recall" | "requestId">, lotIds: string[], pick?: string, label = "Lots made with it"): Promise<Scope> {
  const ids = (await db.lot.findMany({ where: { OR: [{ id: { in: lotIds } }, { parentLotId: { in: lotIds } }] }, select: { id: true } })).map((l) => l.id);
  const [runs, total] = await Promise.all([runsUsing(db, ids, 30), db.productionBooking.count({ where: { lotUses: { some: { lotId: { in: ids } } } } })]);
  if (runs.length === 0) return { ...base, materialIds: lotIds };
  const names = await fgNumbers(db, runs.map((r) => r.fgLotId));
  const label0 = (r: (typeof runs)[number]) => (r.fgLotId && names.get(r.fgLotId)) || r.bookingNumber;
  const picked = pick ? runs.find((r) => label0(r) === pick || r.bookingNumber === pick) ?? await db.productionBooking.findFirst({ where: { bookingNumber: pick } }) : null;
  const run = picked ?? runs[0];
  return {
    ...base, runId: run.id, materialIds: lotIds,
    choices: { label, more: Math.max(total - runs.length, 0), lots: runs.map((r) => ({ code: label0(r), state: `${r.bom.fgItem.code} · ${day(r.producedAt)}`, on: r.id === run.id, href: traceHref(base.code, { lot: label0(r) }) })) },
  };
}

export interface TraceOptions { lot?: string; part?: string; po?: string; recall?: boolean }

/** One search box for every code in the plant. */
export async function trace(raw: string, opts: TraceOptions = {}, db: Db = defaultDb): Promise<TraceScreen> {
  const f = await findCode(raw, db);
  if (!f) return { kind: "NONE", query: raw.trim() };
  const open = (s: Scope) => chain(s, db);
  if (opts.recall && (f.kind === "grn" || (f.kind === "lot" && f.category !== "FG"))) return recallView(f, { type: f.kind === "grn" ? f.what : "Regrind lot" }, db);
  switch (f.kind) {
    case "box": return open({ type: "Box", code: f.code, at: AT.pack, lotId: f.lotId, boxCode: f.code });
    case "run": return open({ type: "Production run", code: f.code, at: AT.run, runId: f.id });
    case "lot":
      if (f.category === "FG") return open({ type: "Finished goods lot", code: f.code, at: AT.pack, lotId: f.id, po: await poChoice(db, f.id, opts.po) });
      if (f.category === "REGRIND") return open(await regrindScope(db, f, opts.lot));
      return recallView(f, { type: "Material lot" }, db);
    case "heat": return recallView(f, { type: "Supplier heat / lot number" }, db);
    case "supplierPo": return recallView(f, { type: "Supplier PO" }, db);
    case "report": {
      if (f.stage !== "IQC" && f.category === "FG") return open({ type: "QC report", code: f.code, at: f.stage === "FIRST_QC" ? AT.firstQc : AT.pack, lotId: f.lotId });
      return open(await fromMaterials(db, { type: "IQC report", code: f.code, at: AT.receipt }, [f.lotId], opts.lot));
    }
    case "grn": {
      const lots = await db.lot.findMany({ where: { parentLotId: null, grnLine: { grnId: { in: f.ids } } }, select: { id: true } });
      return open(await fromMaterials(db, { type: f.what, code: f.code, at: AT.receipt, recall: traceHref(f.code, { view: "recall" }) }, lots.map((l) => l.id), opts.lot));
    }
    case "request": return open(await requestScope(db, f));
    case "dispatch": return open(await dispatchScope(db, f, opts.lot));
    case "item": return itemList(db, f);
    case "customerPo": return f.keys.length > 1 && !(opts.po && f.keys.includes(opts.po)) ? poList(db, f) : open(await poScope(db, f.code, opts.po ?? f.keys[0], opts));
  }
}

async function poChoice(db: Db, lotId: string, key?: string): Promise<Scope["po"]> {
  if (!key) return undefined;
  const lot = await db.lot.findUniqueOrThrow({ where: { id: lotId }, select: { itemId: true } });
  return (await db.demandLine.count({ where: { ...whereKey(key), fgItemId: lot.itemId } })) ? { key, itemId: lot.itemId } : undefined;
}

async function regrindScope(db: Db, f: Extract<Found, { kind: "lot" }>, pick?: string): Promise<Scope> {
  const recall = traceHref(f.code, { view: "recall" });
  const used = await fromMaterials(db, { type: "Regrind lot", code: f.code, at: AT.receipt, recall }, [f.id], pick);
  if (used.runId) return used;
  // Not used yet: show the run whose runners or rejects it is.
  const lot = await db.lot.findUniqueOrThrow({ where: { id: f.id } });
  const from = await db.productionBooking.findUnique({ where: { bookingNumber: lot.supplierLotNo } });
  return from ? { type: "Regrind lot", code: f.code, at: AT.run, runId: from.id, notes: [{ tone: "info", text: `${f.code} is regrind from this run. No later run has used it yet.` }] } : used;
}

async function requestScope(db: Db, f: Extract<Found, { kind: "request" }>): Promise<Scope> {
  const mr = await db.materialRequest.findUniqueOrThrow({ where: { id: f.id }, include: { lines: { include: { issues: true } } } });
  const issues = mr.lines.flatMap((l) => l.issues).filter((i) => !f.slip || i.slipNumber === f.code);
  const base = { type: f.slip ? "Issue slip" : "MR slip", code: f.code, at: AT.issue, requestId: mr.id };
  if (issues.length === 0) return base;
  const first = issues.reduce((a, b) => (a.issuedAt < b.issuedAt ? a : b)).issuedAt, lotIds = uniq(issues.map((i) => i.lotId));
  // A request names the machine, not the run: the next run there that used what was issued.
  const run = await db.productionBooking.findFirst({ where: { producedAt: { gte: first }, ...(mr.machineId ? { machineId: mr.machineId } : {}), lotUses: { some: { lotId: { in: lotIds } } } }, orderBy: { producedAt: "asc" } });
  return { ...base, runId: run?.id, materialIds: lotIds };
}

async function dispatchScope(db: Db, f: Extract<Found, { kind: "dispatch" }>, pick?: string): Promise<Scope> {
  const boxes = await db.fgBox.findMany({ where: { dispatchId: f.id }, select: { qty: true, lot: { select: { id: true, lotNumber: true, item: { select: { code: true } } } } } });
  const base = { type: "Dispatch", code: f.code, at: AT.dispatch, dispatchId: f.id };
  const lots = [...Map.groupBy(boxes, (b) => b.lot.id).values()].map((bs) => ({ ...bs[0].lot, qty: bs.reduce((a, b) => a + b.qty, 0) })).sort((a, b) => a.lotNumber.localeCompare(b.lotNumber));
  if (lots.length === 0) return base;
  const on = lots.find((l) => l.lotNumber === pick) ?? lots[0];
  return { ...base, lotId: on.id, choices: { label: `Lots on ${f.code}`, more: 0, lots: lots.map((l) => ({ code: l.lotNumber, state: `${l.item.code} · ${fmt(l.qty)}`, on: l.id === on.id, href: traceHref(f.code, { lot: l.lotNumber }) })) } };
}

async function poLines(db: Db, key: string, itemId?: string) {
  const rows = await db.demandLine.findMany({ where: { qty: { gt: 0 }, ...whereKey(key), ...(itemId ? { fgItemId: itemId } : {}) }, include: { fgItem: { select: { code: true } }, customerPo: true, customer: true }, orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }] });
  return rows.filter((l) => poKeyOf(l) === key);
}

async function poScope(db: Db, code: string, key: string, opts: TraceOptions): Promise<Scope> {
  const lines = await poLines(db, key);
  const codes = uniq(lines.map((l) => l.fgItem.code)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  // Opens on a part that has moved, so the sequence has something to show.
  const line = lines.find((l) => l.fgItem.code === opts.part) ?? lines.find((l) => l.shippedQty > 0) ?? lines[0];
  const extra = opts.po ? { po: key } : {};
  return { type: "Customer PO", code, at: AT.po, po: { key, itemId: line.fgItemId }, parts: codes.length > 1 ? codes.map((c) => ({ code: c, on: c === line.fgItem.code, href: traceHref(code, { part: c, ...extra }) })) : [] };
}

// ───────── The customer's PO of a run ─────────

type PoLine = Awaited<ReturnType<typeof poLines>>[number];
interface PoLink { key: string; lines: PoLine[]; basis: string; lineIds: Set<string> }

/** Loads of a part to a customer, with the order lines they were credited to. */
async function creditsOf(db: Db, customerId: string, itemId: string) {
  const [lines, loads] = await Promise.all([
    db.demandLine.findMany({ where: { customerId, fgItemId: itemId, type: { in: ["FIRM", "SPOT"] } }, orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }] }),
    db.fgBox.groupBy({ by: ["dispatchId"], where: { customerId, status: "DISPATCHED", lot: { itemId }, dispatchId: { not: null } }, _sum: { qty: true } }),
  ]);
  const at = new Map((await db.dispatch.findMany({ where: { id: { in: loads.map((l) => l.dispatchId!) } }, select: { id: true, dispatchedAt: true, createdAt: true } })).map((d) => [d.id, d.dispatchedAt ?? d.createdAt]));
  const credits = creditShipments(lines.map((l) => ({ id: l.id, due: l.dueDate, createdAt: l.createdAt, shipped: l.shippedQty })), loads.map((l) => ({ id: l.dispatchId!, at: at.get(l.dispatchId!)!, qty: l._sum.qty ?? 0 })));
  return { lines, credits };
}

async function poOf(db: Db, s: Scope, itemId: string | null, planned: string | null, boxes: { customerId: string; dispatchId: string | null; status: string; boxCode: string }[]): Promise<PoLink | null> {
  if (s.po) return { key: s.po.key, lines: await poLines(db, s.po.key, s.po.itemId), basis: "", lineIds: new Set() };
  if (!itemId) return null;
  const link = async (l: { id: string; customerPoId: string | null; customerId: string; customerRef: string | null }, basis: string, ids = [l.id]): Promise<PoLink> => { const key = poKeyOf(l); return { key, lines: await poLines(db, key, itemId), basis, lineIds: new Set(ids) }; };
  if (planned) { const l = await db.demandLine.findUnique({ where: { id: planned } }); if (l) return link(l, "Set in the machine plan"); }
  const own = boxes.find((b) => b.boxCode === s.boxCode) ?? boxes.find((b) => b.dispatchId && b.dispatchId === s.dispatchId) ?? boxes.find((b) => b.status === "DISPATCHED") ?? boxes[0];
  if (own?.status === "DISPATCHED" && own.dispatchId) {
    const { lines, credits } = await creditsOf(db, own.customerId, itemId);
    const hit = lines.filter((l) => credits.get(l.id)?.includes(own.dispatchId!));
    if (hit.length) return link(hit[0], "By shipping order: loads go to the oldest due order first", hit.filter((l) => poKeyOf(l) === poKeyOf(hit[0])).map((l) => l.id));
  }
  const next = await db.demandLine.findFirst({ where: { fgItemId: itemId, type: { in: ["FIRM", "SPOT"] }, shippedQty: { lt: db.demandLine.fields.qty }, ...(own ? { customerId: own.customerId } : {}) }, orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }] });
  return next ? link(next, "Expected: the next open order for this part. The plan didn't name one") : null;
}

/** The lots made for a PO's part: the ones the plan tied to it, the ones on the loads credited to it, and what is packed for what is still open. */
async function lotsOfPo(db: Db, po: PoLink): Promise<FgLot[]> {
  if (po.lines.length === 0) return [];
  const { customerId, fgItemId } = po.lines[0], ids = po.lines.map((l) => l.id);
  const { credits } = await creditsOf(db, customerId, fgItemId);
  const loads = uniq(ids.flatMap((id) => credits.get(id) ?? [])), open = po.lines.some((l) => l.type !== "FORECAST" && l.shippedQty < l.qty);
  return db.lot.findMany({
    where: { itemId: fgItemId, OR: [
      { demandLineId: { in: ids } }, { boxes: { some: { customerId, dispatchId: { in: loads }, status: "DISPATCHED" } } },
      ...(open ? [{ demandLineId: null, boxes: { some: { customerId, status: "IN_STOCK" as const } } }] : []),
    ] },
    include: lotInclude, orderBy: { receivedAt: "desc" }, take: 200,
  });
}

const atStore = (l: FgLot, kinds: (string | null)[]) => l.balances.filter((b) => b.location.type === "STORAGE" && kinds.includes(storeOfLocation(b.location)));
const left = (l: FgLot) => l.balances.reduce((a, b) => a + n(b.qty), 0);
function lotState(l: FgLot): string {
  if (left(l) === 0) return "shipped or used";
  if (l.pdiStatus === "HOLD") return "on hold";
  if (l.qcStatus === "PENDING_QC") return "in First QC";
  if (l.balances.some((b) => b.location.type === "ASSEMBLY")) return "at assembly";
  return atStore(l, ["FG"]).length ? "in FG store" : atStore(l, ["WIP"]).length ? "in WIP" : "in staging";
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

// ───────── The sequence ─────────

async function chain(s: Scope, db: Db): Promise<ChainView> {
  const runInclude = { machine: true, bom: { include: { mould: true, fgItem: true, lines: true } }, lotUses: true, scrap: { where: { reopenedAt: null } } } as const;
  let lotId = s.lotId;
  let run = s.runId ? await db.productionBooking.findUnique({ where: { id: s.runId }, include: runInclude }) : null;

  // A customer's PO: its lots first, then the one to show.
  let po: PoLink | null = null, siblings: FgLot[] = [];
  if (s.po) {
    po = await poOf(db, s, s.po.itemId, null, []);
    siblings = await lotsOfPo(db, po!);
    if (!lotId && !run) lotId = (siblings.find((l) => left(l) > 0 && !l.parentLotId) ?? siblings.find((l) => !l.parentLotId) ?? siblings[0])?.id;
  }
  const searched = lotId ? await db.lot.findUniqueOrThrow({ where: { id: lotId } }) : null;
  if (!run && searched) run = await db.productionBooking.findFirst({ where: bookingOf(searched), include: runInclude });
  const family = run || lotId ? await familyOf(db, run, lotId) : [];
  const main = family.find((l) => l.id === run?.fgLotId) ?? family[0] ?? null;
  const familyIds = family.map((l) => l.id), itemId = main?.itemId ?? run?.bom.fgItemId ?? s.po?.itemId ?? null;

  const useIds = run?.lotUses.map((u) => u.lotId) ?? [], materialIds = run ? useIds : s.materialIds ?? [];
  const [boxes, txns, reports, users, slot, issues, request, rows] = await Promise.all([
    db.fgBox.findMany({ where: { lotId: { in: familyIds } }, include: { dispatch: true, customer: true }, orderBy: { boxCode: "asc" } }),
    db.stockTransaction.findMany({ where: { lotId: { in: familyIds }, qty: { gt: 0 } }, include: { location: true }, orderBy: { createdAt: "asc" } }),
    db.qcInspection.findMany({ where: { lotId: { in: familyIds }, reopenedAt: null }, orderBy: { inspectedAt: "asc" } }),
    db.user.findMany({ select: { id: true, name: true } }),
    planOf(db, run, main, s.po, po),
    run ? issuesFor(db, run, useIds) : s.requestId ? db.issueLine.findMany({ where: { requestLine: { requestId: s.requestId } }, include: issueInclude, orderBy: { issuedAt: "asc" } }) : Promise.resolve([]),
    s.requestId ? db.materialRequest.findUnique({ where: { id: s.requestId }, include: { lines: { include: { item: true } } } }) : null,
    db.lot.findMany({ where: { id: { in: materialIds } }, include: materialInclude }),
  ]);
  const name = (id: string | null | undefined) => users.find((u) => u.id === id)?.name ?? null;
  const machine = request?.machineId ? await db.machine.findUnique({ where: { id: request.machineId } }) : null;
  if (!po) po = await poOf(db, s, itemId, main?.demandLineId ?? slot?.demandLineId ?? null, boxes);
  if (po && siblings.length === 0 && !s.choices && !s.po) siblings = await lotsOfPo(db, po);
  const usedOf = run ? new Map(Array.from(Map.groupBy(run.lotUses, (u) => u.lotId), ([id, us]) => [id, us.reduce((a, u) => a + n(u.qty), 0)])) : new Map<string, number>();
  const whole = packsAsLots(rows, usedOf);
  const materials = await materialCards(db, whole.lots, whole.used);

  // ── quantities ──
  const live = boxes.filter((b) => b.status === "IN_STOCK" || b.status === "DISPATCHED"), inStock = live.filter((b) => b.status === "IN_STOCK"), gone = live.filter((b) => b.status === "DISPATCHED");
  const parts = (bs: { qty: number }[]) => bs.reduce((a, b) => a + b.qty, 0);
  const held = family.reduce((a, l) => a + left(l), 0), sent = parts(gone);
  const inFg = family.flatMap((l) => atStore(l, ["FG"])), fgQty = inFg.reduce((a, b) => a + n(b.qty), 0);
  const inWip = family.flatMap((l) => atStore(l, ["WIP"])), out = family.flatMap((l) => l.balances.filter((b) => b.location.type === "ASSEMBLY")), staged = family.flatMap((l) => l.balances.filter((b) => b.location.type === "STAGING"));
  const total = (bs: { qty: unknown }[]) => bs.reduce((a, b) => a + n(b.qty), 0);
  const byStage = (k: string) => reports.filter((r) => r.stage === k), first = byStage("FIRST_QC"), final = byStage("FINAL_QC"), pdi = byStage("PDI");
  const hold = family.find((l) => l.pdiStatus === "HOLD" && left(l) > 0) ?? null;
  const made = !!run || family.length > 0, waitsFirst = family.some((l) => l.qcStatus === "PENDING_QC"), pdiWaits = family.some((l) => left(l) > 0 && l.pdiStatus === "PENDING");
  const decided = run?.scrap.reduce((a, x) => a + x.parts, 0) ?? 0, undecided = Math.max((run?.rejectParts ?? 0) - decided, 0);
  const loading = inStock.filter((b) => b.dispatch?.status === "LOADING");

  // ── stages ──
  const raw: RawState[] = [];
  const st: Omit<StageView, "name" | "state" | "chip" | "here">[] = [];
  const put = (state: RawState, x: Partial<(typeof st)[number]> & { doc: string }) => { raw.push(state); st.push({ who: "", when: "", facts: [], notes: [], materials: [], ...x }); };
  const qcFacts = (rs: typeof reports): Fact[] => rs.flatMap((r) => [{ label: REPORT[r.stage], value: `${r.reportNumber ?? "No number"} · ${n(r.passQty) ? `${fmt(n(r.passQty))} passed${n(r.deviatedQty) ? ` (${fmt(n(r.deviatedQty))} on deviation)` : ""}` : r.decision.toLowerCase()}${n(r.failQty) ? `, ${fmt(n(r.failQty))} failed` : ""}`, qa: { stage: r.stage, id: r.id } }]);

  // 1 · Customer PO
  const firm = po?.lines.filter((l) => l.type !== "FORECAST") ?? [], lines = firm.length ? firm : po?.lines ?? [];
  const ordered = lines.reduce((a, l) => a + l.qty, 0), shipped = lines.reduce((a, l) => a + l.shippedQty, 0);
  const poNo = po ? po.lines[0]?.customerPo?.poNumber ?? basePo(po.lines[0]?.customerRef ?? null) : null;
  const due = (po?.lineIds.size ? lines.filter((l) => po!.lineIds.has(l.id)) : lines.filter((l) => l.shippedQty < l.qty)).concat(lines)[0];
  const all = po && firm.length ? await poDeliveries(po.key, db) : [], fgs = uniq(all.map((d) => d.fgItemId)).length;
  const deliveries = all.map((d): TracedDelivery => ({ ...d, on: po!.lineIds.size ? po!.lineIds.has(d.id) : fgs > 1 && d.fgItemId === po!.lines[0].fgItemId }));
  if (po && po.lines.length) put("done", {
    doc: poNo ?? "No PO number", docQ: poNo ?? undefined, who: po.lines[0].customer.name, when: po.lines[0].customerPo ? dueDay(po.lines[0].customerPo.poDate) : day(po.lines[0].createdAt),
    deliveries,
    facts: deliveries.length ? [{ label: "Customer", value: po.lines[0].customer.name }, { label: "Distinct FG ordered", value: fmt(fgs) }] : [{ label: "Customer", value: po.lines[0].customer.name }, { label: "Part", value: po.lines[0].fgItem.code, q: po.lines[0].fgItem.code }, { label: firm.length ? "Ordered" : "Forecast", value: `${fmt(ordered)} parts${lines.length > 1 ? ` in ${lines.length} deliveries` : ""}` }, { label: "Due", value: dueDay(due.dueDate) }, { label: "Sent on this PO", value: `${fmt(shipped)} parts` }],
    notes: po.basis && po.basis !== "Set in the machine plan" ? [{ tone: po.basis.startsWith("Expected") ? "warn" : "info", text: `${po.basis}.` }] : [],
  });
  else put("todo", { doc: "No customer PO", who: made ? "Made to stock, or the order isn't in the system" : "Not tied to an order yet" });

  // 2 · Plan. Parts that no job made for this PO were picked from what was in stock: say so, rather than "no record".
  const jobPo = slot?.demandLine ? { key: poKeyOf(slot.demandLine), no: slot.demandLine.customerPo?.poNumber ?? basePo(slot.demandLine.customerRef) } : null;
  const forThisPo = !!po && !!main?.demandLineId && po.lines.some((l) => l.id === main.demandLineId); // the job may be off the plan since
  const picked = made && !!po && !forThisPo && (!slot || slot.forStock || (!!jobPo && jobPo.key !== po.key)), expected = !!po?.basis.startsWith("Expected");
  const jobFacts: Fact[] = slot ? [{ label: "Machine", value: slot.machine.code }, { label: "Mould", value: slot.mould?.code ?? "—" }, { label: "Planned", value: slot.qty ? `${fmt(slot.qty)} parts` : "—" }, { label: "Runs until", value: when(slot.endAt) }, { label: "Job", value: runLabel(slot.runNo) }] : [];
  const madeIn: Fact[] = run ? [{ label: "Made in run", value: run.bookingNumber, q: run.bookingNumber }, { label: "Made on", value: `${day(run.producedAt)} on ${run.machine.code}` }] : [];
  if (picked) put("done", {
    doc: expected ? "In available stock" : "Picked from available stock", when: run ? day(run.producedAt) : "",
    facts: [...madeIn, ...(slot ? [{ label: "That run was planned for", value: slot.forStock ? "Stock" : jobPo?.no ?? "Another order", ...(jobPo?.no && !slot.forStock ? { q: jobPo.no } : {}) }, { label: "Job", value: `${runLabel(slot.runNo)} on ${slot.machine.code}` }] : [])],
    notes: [{ tone: "info", text: `${expected ? `These parts are in available stock and can go to ${poNo ?? "this order"}.` : `These parts were picked from available stock.`} No production run was planned specifically for ${poNo ?? "this order"}.` }],
  });
  else if (slot) put(run || slot.endAt < new Date() ? "done" : slot.startAt < new Date() ? "active" : "done", { doc: `${slot.machine.code} · ${when(slot.startAt)}`, who: name(slot.userId) ?? "Planner", when: day(slot.createdAt), facts: jobFacts });
  else if (!made && deliveries.some((d) => d.covered && d.fgItemId === po!.lines[0].fgItemId)) put("todo", {
    doc: "Available stock covers it", notes: [{ tone: "info", text: `Available stock covers what is still to send. No production run is planned specifically for ${poNo ?? "this order"}.` }],
  });
  else put("todo", { doc: forThisPo ? "Planned for this PO, job no longer on the plan" : run ? "Not on the machine plan" : "Not planned yet", who: "Planner", facts: run ? [{ label: "BOM", value: `${run.bom.fgItem.code} on ${run.bom.mould.code}`, href: `/bom/${run.bomId}` }] : [] });

  // 3 · Receipt & IQC
  const bought = rows.filter((l) => l.grnLine), waits = rows.some((l) => l.qcStatus === "PENDING_QC");
  const receivedAt = rows.map((l) => l.grnLine?.grn.createdAt ?? l.receivedAt).sort((a, b) => a.getTime() - b.getTime());
  if (rows.length) put(waits ? "active" : "done", {
    doc: run ? `${plural(rows.length, "lot")} used` : some(rows.map((l) => l.lotNumber), 2), who: "Store incharge · QA", when: receivedAt.length > 1 && day(receivedAt[0]) !== day(receivedAt.at(-1)!) ? `${day(receivedAt[0])} – ${day(receivedAt.at(-1)!)}` : day(receivedAt[0]),
    facts: [{ label: "Supplier POs", value: some(bought.map((l) => l.grnLine!.grn.po.poNumber)) }, { label: "Suppliers", value: some([...bought.map((l) => l.grnLine!.grn.po.supplier.name), rows.some((l) => l.item.category === "REGRIND") ? "In-house regrind" : null]) }, { label: "IQC", value: waits ? "Waiting for QC" : rows.some((l) => l.qcStatus === "REJECTED") ? "Some rejected" : rows.some((l) => l.qcStatus === "DEVIATED") ? "Passed, some on deviation" : "All approved" }, { label: "Heat lots", value: some(bought.map((l) => l.supplierLotNo)) }],
    notes: rows.filter((l) => l.qcStatus === "PENDING_QC" && l.pdiNote).map((l) => ({ tone: "danger" as const, text: `QA stopped ${l.lotNumber}${l.pdiAt ? ` on ${day(l.pdiAt)}` : ""}: ${l.pdiNote}. It waits for IQC.` })),
    materials,
  });
  else put("todo", { doc: run ? "No material lots recorded" : "No material yet", who: "Store incharge · QA", notes: run ? [{ tone: "warn", text: `Run ${run.bookingNumber} was booked without its material lots, so the resin and masterbatch can't be traced.` }] : made ? [{ tone: "warn", text: "This lot was not made by a recorded production run, so its materials can't be traced." }] : [] });

  // 4 · Put-away
  const puts = rows.length ? await db.stockTransaction.findMany({ where: { lotId: { in: rows.flatMap((l) => [l.id, l.parentLotId]).filter((x): x is string => !!x) }, qty: { gt: 0 }, location: { type: "STORAGE" }, type: { in: ["QC_RELEASE", "TRANSFER", "REGRIND_IN", "ADJUST"] } }, include: { location: true }, orderBy: { createdAt: "asc" } }) : [];
  // A pack's own put-away counts; its lot's only for one never split (else the whole lot would show on top of its packs).
  const putsOf = (l: MaterialLot) => { const own = puts.filter((p) => p.lotId === l.id); return (own.length ? own : puts.filter((p) => p.lotId === l.parentLotId)).filter((p) => p.refType !== "STOCK_COUNT" && p.refType !== "PACK_JOIN"); };
  const binned = new Map<string, BinnedItem>(), counted = new Set<string>();
  const inBin = (l: MaterialLot, bin: string) => { const k = `${l.item.code}|${bin}`; return binned.get(k) ?? binned.set(k, { code: l.item.code, name: l.item.name, uom: l.item.uom, bin, putIn: 0, now: 0 }).get(k)!; };
  for (const l of rows) {
    for (const p of putsOf(l)) if (!counted.has(p.id)) { counted.add(p.id); const b = inBin(l, p.location!.code); b.putIn = r3(b.putIn + n(p.qty)); }
    for (const x of l.balances) if (x.location.type === "STORAGE") { const b = inBin(l, x.location.code); b.now = r3(b.now + n(x.qty)); }
  }
  if (puts.length) put("done", { doc: some(puts.map((p) => p.location!.code), 5), who: name(puts[0].userId) ?? "Store incharge", when: day(puts[0].createdAt), binned: [...binned.values()].sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }) || a.bin.localeCompare(b.bin, "en", { numeric: true })) });
  else put("todo", { doc: rows.length ? "Not in a bin yet" : "—", who: "Store incharge" });

  // 5 · Issue
  if (issues.length) {
    const mrs = uniq(issues.map((i) => i.requestLine.request.requestNumber)), slips = uniq(issues.map((i) => i.slipNumber).filter(Boolean)), odd = issues.filter((i) => i.fifoOverrideReason || i.varianceReason);
    // The whole slip, not only the lots the run recorded: inserts and packing went out on it too.
    const onSlips = run && slips.length ? await db.issueLine.findMany({ where: { slipNumber: { in: slips as string[] }, id: { notIn: issues.map((i) => i.id) } }, include: issueInclude, orderBy: { issuedAt: "asc" } }) : [];
    const given = [...issues, ...onSlips], perItem = Map.groupBy(given, (i) => i.lot.item.code), out = await issueStates(given.map((i) => i.id), db);
    put(request && request.status !== "ISSUED" && !run ? "active" : "done", {
      doc: `${some(mrs, 2)}${slips.length ? ` → ${some(slips, 2)}` : ""}`, docQ: mrs.length === 1 && !slips.length ? mrs[0] : undefined, who: name(issues[0].issuedById) ?? "Store incharge", when: when(issues[0].issuedAt),
      issued: [...perItem].map(([code, is]) => {
        const item = is[0].lot.item, sum = (of: (i: (typeof is)[number]) => number) => r3(is.reduce((a, i) => a + of(i), 0)), keeps = item.category === "CONSUMABLE";
        return {
          code, name: item.name, uom: item.uom, issued: sum((i) => n(i.qty)), returned: sum((i) => out.get(i.id)!.returned),
          withProduction: keeps ? null : sum((i) => out.get(i.id)!.left - out.get(i.id)!.toReturn), toReturn: keeps ? null : sum((i) => out.get(i.id)!.toReturn),
        };
      }),
      notes: [...(run ? [{ tone: "neutral" as const, text: "The last issue of this run's lots to this machine before the run. One issue can feed several runs, so it can be more than this run used." }] : []), ...odd.map((i) => ({ tone: "warn" as const, text: `${i.fifoOverrideReason ? "FIFO override" : "Not as the BOM"} on ${i.requestLine.item.code}: ${i.fifoOverrideReason ?? i.varianceReason}` }))],
    });
  } else if (request) put("active", { doc: request.requestNumber, who: name(request.requestedById) ?? "Production", when: when(request.createdAt), facts: [{ label: "Asked for", value: some(request.lines.map((l) => `${l.item.code} ${fmt(n(l.qty))} ${l.item.uom}`)) }, ...(machine ? [{ label: "Machine", value: machine.code }] : []), { label: "Status", value: request.status === "CANCELLED" ? "Cancelled" : "Waiting to be issued", href: "/issue-desk" }] });
  else put("todo", { doc: run ? "No issue slip found for this run" : "Not issued yet", who: "Store incharge" });

  // 6 · Run
  if (run) put("done", {
    doc: run.bookingNumber, docQ: run.bookingNumber, who: `${name(run.userId) ?? "Production"} · shift ${run.shift}`, when: when(run.producedAt),
    facts: [{ label: "Machine", value: run.machine.code }, { label: "Mould", value: run.bom.mould.code }, { label: "Shots", value: fmt(run.shots) }, { label: "Good / rejected", value: `${fmt(run.goodParts)} / ${fmt(run.rejectParts)}` }, { label: "Runner", value: `${fmt(n(run.runnerKg))} kg` }],
    notes: [...(s.notes ?? []), ...(run.note ? [{ tone: "neutral" as const, text: run.note }] : [])],
  });
  else put("todo", { doc: made ? "No run recorded" : "Not run yet", who: "Production" });

  // 7 · First QC
  const pressNote: Note[] = undecided > 0 ? [{ tone: "warn", text: `${plural(undecided, "part")} rejected at the press still ${undecided === 1 ? "waits" : "wait"} for a decision: regrind or scrap.`, action: { label: "Decide now", href: checkHref("firstqc", `B:${run!.id}`), tab: "firstqc" } }] : [];
  const waiting = family.find((l) => l.qcStatus === "PENDING_QC");
  if (waitsFirst) put("active", { doc: "Waiting for First QC", who: "QA inspector", facts: [{ label: "In staging", value: `${fmt(total(staged))} parts`, qa: waiting && { stage: "FIRST_QC", id: waiting.lotNumber, waits: true } }], notes: pressNote });
  else if (first.length || (made && run)) put("done", { doc: some(first.map((r) => r.reportNumber)) === "—" ? "Passed at the press" : some(first.map((r) => r.reportNumber)), who: name(first[0]?.inspectedById) ?? "QA inspector", when: first[0] ? when(first[0].inspectedAt) : "", facts: [...qcFacts(first), ...(run?.scrap.length ? [{ label: "Press rejects", value: some(run.scrap.map((x) => `${fmt(x.parts)} ${x.kind === "REGRIND" ? "to regrind" : "scrapped"}`)) }] : [])], notes: pressNote });
  else put("todo", { doc: made ? "No report" : "Not checked yet", who: "QA inspector" });

  // 8 · WIP & assembly
  const wipIn = txns.filter((t) => t.location && storeOfLocation(t.location) === "WIP"), asm = txns.filter((t) => t.location?.type === "ASSEMBLY");
  const passedStage = made && !waitsFirst;
  if (inWip.length || out.length || (passedStage && staged.length && !final.length)) put("active", {
    doc: some([...inWip, ...out].map((b) => b.location.code)) === "—" ? "In staging, waiting to be binned" : some([...inWip, ...out].map((b) => b.location.code)), who: "Store incharge", when: wipIn[0] ? when(wipIn[0].createdAt) : "",
    facts: [{ label: "In WIP", value: `${fmt(total(inWip))} parts` }, ...(out.length ? [{ label: "At assembly", value: `${fmt(total(out))} parts` }] : []), ...(staged.length ? [{ label: "In staging", value: `${fmt(total(staged))} parts` }] : [])],
  });
  else if (wipIn.length || asm.length) put("done", { doc: some([...wipIn, ...asm].map((t) => t.location!.code)), who: name((wipIn[0] ?? asm[0]).userId) ?? "Store incharge", when: when((wipIn[0] ?? asm[0]).createdAt), facts: [{ label: "Received", value: `${fmt(total(wipIn.slice(0, 1)))} parts` }, ...(asm.length ? [{ label: "Sent for assembly", value: `${fmt(total(asm))} parts` }] : [])] });
  else put("todo", { doc: passedStage ? "Went straight to the FG store" : "Not there yet", who: "Store incharge" });

  // 9 · Final QC & packing
  const loose = held - parts(inStock), box = boxes.find((b) => b.boxCode === s.boxCode);
  const packFacts: Fact[] = [
    ...(box ? [{ label: "This box", value: `${box.boxCode} · ${fmt(box.qty)} parts · ${{ IN_STOCK: "in stock", DISPATCHED: "shipped", REJECTED: "failed PDI", OPENED: "opened at PDI" }[box.status]}` }, { label: "Labelled for", value: box.customer.name }] : []),
    ...qcFacts(final), ...qcFacts(pdi), ...(family.length && !pdi.length ? [{ label: "PDI", value: family.every((l) => l.pdiStatus === "NOT_REQUIRED") ? "Not required" : hold ? "On hold" : pdiWaits ? "Waiting" : "Released" }] : []),
    ...(live.length ? [{ label: "Boxes", value: live.length > 1 ? `${live[0].boxCode} … ${live.at(-1)!.boxCode}` : live[0].boxCode }, { label: "Packing", value: some([...Map.groupBy(live, (b) => b.qty)].sort((a, b) => b[0] - a[0]).map(([q, bs]) => `${bs.length} × ${fmt(q)}`)) }] : []),
    ...(live.length && loose > 0 ? [{ label: "Not packed yet", value: `${fmt(loose)} parts` }] : []),
  ];
  const holdNote: Note[] = hold ? [{ tone: "danger", text: `On QA hold${hold.pdiAt ? ` since ${day(hold.pdiAt)}` : ""}${name(hold.pdiById) ? ` by ${name(hold.pdiById)}` : ""}${hold.pdiNote ? `: ${hold.pdiNote}` : ""}. It can't be dispatched until QA releases it at PDI.` }] : [];
  put(live.length || final.length || pdi.length || hold ? (live.length && loose <= 0 && !hold && !pdiWaits ? "done" : "active") : "todo", { doc: main ? (box ? box.boxCode : main.lotNumber) : "Not packed yet", docQ: main?.lotNumber, who: "QA · packing", when: live[0] ? when(live[0].createdAt) : "", facts: packFacts, notes: holdNote });

  // 10 · FG store
  const fgIn = txns.filter((t) => t.location && storeOfLocation(t.location) === "FG");
  put(fgIn.length || fgQty > 0 || sent > 0 ? "done" : "todo", { doc: inFg.length ? some(inFg.map((b) => b.location.code)) : fgIn.length ? some(fgIn.map((t) => t.location!.code)) : "Not in the FG store", who: fgIn.length ? name(fgIn[0].userId) ?? "Store incharge" : "Store incharge", when: fgIn[0] ? when(fgIn[0].createdAt) : "", facts: [{ label: "On hand", value: `${fmt(fgQty)} parts` }, ...(inStock.length ? [{ label: "Packed for", value: some(inStock.map((b) => b.customer.name)) }] : [])] });

  // 11 · Dispatch
  const loads = [...Map.groupBy(gone.filter((b) => b.dispatch), (b) => b.dispatchId!).values()].map((bs) => ({ d: bs[0].dispatch!, to: bs[0].customer.name, boxes: bs.length, qty: parts(bs) })).sort((a, b) => (a.d.dispatchedAt ?? a.d.createdAt).getTime() - (b.d.dispatchedAt ?? b.d.createdAt).getTime());
  const own = s.dispatchId ? await db.dispatch.findUnique({ where: { id: s.dispatchId }, include: { customer: true } }) : null;
  if (loads.length || loading.length || own) {
    const d = own ?? loads[0]?.d ?? loading[0].dispatch!;
    // QA's check of these lots before they went on the truck (PDIR): each lot's newest answer for this load.
    const pdir = await db.pdir.findUnique({ where: { dispatchId: d.id }, include: { lots: { where: { lotId: { in: familyIds } }, orderBy: { createdAt: "desc" }, take: 1 } } });
    const loadCheck = pdir?.lots[0] && { label: "QA check before loading", value: `${pdir.number} · ${{ PENDING: "waiting for QA", PASSED: "passed", FAILED: "failed" }[pdir.lots[0].status]}` };
    put(loads.length && held <= 0 ? "done" : "active", {
      doc: own ? own.dcNumber : some(loads.length ? loads.map((l) => l.d.dcNumber) : loading.map((b) => b.dispatch!.dcNumber), 3), docQ: d.dcNumber, who: own?.customer.name ?? loads[0]?.to ?? loading[0].customer.name, when: d.dispatchedAt ? when(d.dispatchedAt) : d.status === "CANCELLED" ? "Cancelled" : "Being loaded",
      facts: [...loads.slice(0, 6).map((l) => ({ label: l.d.dcNumber, value: `${plural(l.boxes, "box", "boxes")} · ${fmt(l.qty)} parts · ${l.d.vehicleNumber ?? "no vehicle recorded"}`, q: l.d.dcNumber })), ...(loads.length > 6 ? [{ label: "More", value: `${loads.length - 6} more dispatches` }] : []), ...(loading.length ? [{ label: "Being loaded", value: `${plural(loading.length, "box", "boxes")} on ${some(loading.map((b) => b.dispatch!.dcNumber))}` }] : []), ...(loadCheck ? [loadCheck] : []), ...(held > 0 ? [{ label: "Still here", value: `${fmt(held)} parts` }] : [])],
    });
  } else put("todo", { doc: "Not dispatched yet", who: "Dispatch", facts: due && made ? [{ label: "Due", value: dueDay(due.dueDate) }] : [] });

  // 12 · Proof of delivery: done when every load these parts went on has one and none are left here.
  const back = lines.length ? await db.lot.findMany({ where: { podRef: { not: null }, returnForId: { in: lines.map((l) => l.id) } }, select: { podRef: true, lotNumber: true } }) : [];
  const loadIds = loads.map((l) => l.d.id), pods = loadIds.length ? await db.proofOfDelivery.findMany({ where: { removedAt: null, dispatches: { some: { id: { in: loadIds } } } }, orderBy: { receivedOn: "asc" }, include: { dispatches: { select: { id: true, dcNumber: true } } } }) : [];
  const unproved = loads.filter((l) => !pods.some((p) => p.dispatches.some((x) => x.id === l.d.id))), delivered = loads.length > 0 && unproved.length === 0 && held <= 0;
  put(delivered ? "done" : pods.length ? "active" : "todo", {
    doc: pods.length ? (some(pods.map((p) => p.number), 3) === "—" ? "Signed copy on file" : some(pods.map((p) => p.number), 3)) : sent > 0 ? "No proof of delivery recorded" : "After dispatch",
    who: po?.lines[0]?.customer.name ?? "Customer", when: pods.length ? dueDay(pods.at(-1)!.receivedOn) : "",
    facts: [
      ...pods.map((p) => ({ label: p.number ? `POD ${p.number}` : "Signed copy", value: `Received ${dueDay(p.receivedOn)}, for ${p.dispatches.map((x) => x.dcNumber).join(", ")}${p.note ? `. ${p.note}` : ""}`, href: fileUrl(p.fileRef) })),
      ...back.map((b) => ({ label: `Return ${b.lotNumber}`, value: `POD ${b.podRef}`, q: b.lotNumber })),
    ],
    notes: unproved.length ? [{ tone: "info", text: `No signed proof yet for ${some(unproved.map((l) => l.d.dcNumber))}. The Planner or Dispatch uploads it under Orders, Close order.` }] : [],
  });

  const states = resolveStages(raw);
  const stages = STAGES.map((x, i): StageView => ({ ...x, ...st[i], state: states[i], chip: STATE_CHIP[states[i]], here: i === s.at }));

  // ── the other lots of this PO ──
  let choices = s.choices;
  if (!choices && po) {
    const all = Map.groupBy([...siblings, ...(main && !siblings.some((l) => l.id === main.id) ? [main] : [])], (l) => l.supplierLotNo);
    const rowsOf = [...all.values()].map((ls) => ls.find((l) => !l.parentLotId) ?? ls[0]).sort((a, b) => a.lotNumber.localeCompare(b.lotNumber));
    choices = { label: `Lots for ${poNo ?? "this order"}`, more: 0, lots: rowsOf.map((l) => ({ code: l.lotNumber, state: l.supplierLotNo === main?.supplierLotNo ? lotState({ ...l, balances: family.flatMap((x) => x.balances) }) : lotState(l), on: l.supplierLotNo === main?.supplierLotNo, href: traceHref(l.lotNumber, { po: po!.key }) })) };
  }
  const at = choices?.lots.findIndex((l) => l.on) ?? -1, partCode = main?.item.code ?? run?.bom.fgItem.code ?? po?.lines[0]?.fgItem.code;
  const lead = main ? main.lotNumber : run?.bookingNumber;
  return {
    kind: "CHAIN", type: s.type, code: s.code,
    line: [partCode, po?.lines[0]?.customer.name, poNo, lead && lead !== s.code ? lead : null, !s.choices && choices && choices.lots.length > 1 && at >= 0 ? `lot ${at + 1} of ${choices.lots.length}` : null].filter(Boolean).join(" · "),
    status: statusLine(states),
    sub: hold ? "On QA hold" : sent > 0 && held <= 0 ? (delivered ? "Delivered · proof on file" : pods.length ? "Shipped · some proof of delivery missing" : "Shipped · no proof of delivery recorded") : sent > 0 ? `${fmt(sent)} shipped, ${fmt(held)} still here` : held > 0 ? `${fmt(held)} parts here` : made ? "Nothing left in stock" : `Up next: ${STAGES[Math.max(states.indexOf("next"), states.indexOf("active"), 0)].name}`,
    stages,
    flow: flowOf({
      made: run ? run.goodParts + run.rejectParts : 0,
      rejected: (run?.rejectParts ?? 0) + [...first, ...final, ...pdi].reduce((a, r) => a + n(r.failQty), 0),
      shipped: sent, inFg: fgQty, here: held,
    }),
    lots: { label: choices?.label ?? "", more: choices?.more ?? 0, rows: choices && (choices.lots.length > 1 || s.choices) ? choices.lots : [] },
    parts: s.parts ?? [], recall: s.recall ?? null,
    hold: main && family.some((l) => left(l) > 0 && l.pdiStatus !== "HOLD" && l.qcStatus !== "REJECTED") ? { lot: main.lotNumber, left: held } : null,
    held: hold ? { by: name(hold.pdiById), at: hold.pdiAt ? day(hold.pdiAt) : "", reason: hold.pdiNote } : null,
  };
}

// ───────── Pieces ─────────

const issueInclude = { lot: { include: { item: true } }, requestLine: { include: { item: true, request: true } } } satisfies Prisma.IssueLineInclude;

/** The job on the machine plan this run was: the one it was booked on. Bookings from before that was kept: the one running then, else the last that ended in the day before (as booking does). */
async function planOf(db: Db, run: { machineId: string; producedAt: Date; planSlotId: string | null; bom: { fgItemId: string } } | null, lot: FgLot | null, want: Scope["po"], po: PoLink | null) {
  const include = { machine: true, mould: true, demandLine: { include: { customerPo: true } } } as const;
  if (run?.planSlotId) return db.planSlot.findUnique({ where: { id: run.planSlotId }, include });
  if (run) return db.planSlot.findFirst({ where: { machineId: run.machineId, fgItemId: run.bom.fgItemId, kind: "JOB", startAt: { lte: run.producedAt }, endAt: { gt: new Date(run.producedAt.getTime() - 86_400_000) } }, orderBy: { startAt: "desc" }, include });
  if (lot?.demandLineId) return db.planSlot.findFirst({ where: { demandLineId: lot.demandLineId }, orderBy: { startAt: "desc" }, include });
  if (!lot && want && po) return db.planSlot.findFirst({ where: { kind: "JOB", fgItemId: want.itemId, OR: [{ demandLineId: { in: po.lines.map((l) => l.id) } }, { demandLineId: null, forStock: false, endAt: { gt: new Date() } }] }, orderBy: { startAt: "asc" }, include });
  return null;
}

/** What was issued for a run. An issue names the machine, not the run, so it is the last issue of each lot to that machine before it. */
async function issuesFor(db: Db, run: { machineId: string; producedAt: Date }, lotIds: string[]) {
  const all = await db.issueLine.findMany({ where: { lotId: { in: lotIds }, issuedAt: { lte: run.producedAt }, requestLine: { request: { OR: [{ machineId: run.machineId }, { machineId: null }] } } }, orderBy: { issuedAt: "desc" }, include: issueInclude });
  return [...Map.groupBy(all, (i) => i.lotId).values()].map((is) => is.find((i) => i.requestLine.request.machineId === run.machineId) ?? is[0]).sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime());
}

const materialInclude = {
  item: true, balances: { where: { qty: { gt: 0 } }, include: { location: true } }, inspections: { where: { reopenedAt: null }, orderBy: { inspectedAt: "desc" }, take: 1 },
  parentLot: { include: { inspections: { where: { reopenedAt: null }, orderBy: { inspectedAt: "desc" }, take: 1 } } },
  grnLine: { include: { grn: { include: { gateEntry: true, po: { include: { supplier: true } } } } } },
  gateLine: { include: { gateEntry: true, poLine: { include: { po: { include: { supplier: true } } } } } },
} satisfies Prisma.LotInclude;
type MaterialLot = Prisma.LotGetPayload<{ include: typeof materialInclude }>;

/** Bought-out parts and packing go out in dozens of small packs: the packs of one lot are shown as that lot, with what they add up to. */
function packsAsLots(rows: MaterialLot[], used: Map<string, number>): { lots: MaterialLot[]; used: Map<string, number> } {
  const packs = (l: MaterialLot) => (l.item.category === "BOP" || l.item.category === "PACKAGING") && l.parentLot;
  const groups = Map.groupBy(rows, (l) => (packs(l) ? l.parentLot!.id : l.id)), total = new Map<string, number>();
  const lots = [...groups.values()].map((ls) => {
    const first = ls[0], sum = ls.reduce((a, l) => a + (used.get(l.id) ?? 0), 0);
    if (ls.some((l) => used.has(l.id))) total.set(first.id, r3(sum));
    return packs(first) ? { ...first, lotNumber: first.parentLot!.lotNumber, balances: ls.flatMap((l) => l.balances) } : first;
  });
  return { lots, used: total };
}

async function materialCards(db: Db, lots: MaterialLot[], used: Map<string, number>): Promise<MaterialCard[]> {
  const sources = lots.filter((l) => l.item.category === "REGRIND");
  const [runs, lastBins] = await Promise.all([
    sources.length ? db.productionBooking.findMany({ where: { bookingNumber: { in: sources.map((l) => l.supplierLotNo) } }, include: { machine: true, bom: { include: { fgItem: true } }, lotUses: { include: { lot: { include: { item: true } } } } } }) : [],
    db.stockTransaction.findMany({ where: { lotId: { in: lots.map((l) => l.id) }, qty: { gt: 0 }, location: { type: "STORAGE" } }, orderBy: { createdAt: "desc" }, distinct: ["lotId"], include: { location: true } }),
  ]);
  return lots.map((l): MaterialCard => {
    const g = l.grnLine?.grn, dock = g ? null : l.gateLine, qc = l.inspections[0] ?? l.parentLot?.inspections[0], regrind = l.item.category === "REGRIND", src = regrind ? runs.find((r) => r.bookingNumber === l.supplierLotNo) : null, out = l.item.category === "BOP" && !!l.returnSource;
    const last = lastBins.find((t) => t.lotId === l.id)?.location?.code, v = (x: unknown) => (x === null || x === undefined ? null : String(Number(x)));
    const tests = qc ? [["MFI", v(qc.mfi)], ["moisture", v(qc.moisturePct) && `${v(qc.moisturePct)}%`], ["density", v(qc.density)], ["tensile", v(qc.tensile)]].filter(([, x]) => x).map(([k, x]) => `${k} ${x}`).join(", ") : "";
    return {
      code: l.item.code, name: l.item.name.startsWith(l.item.code) ? l.item.name.slice(l.item.code.length).trim() : l.item.name, used: used.has(l.id) ? `${fmt(used.get(l.id)!)} ${l.item.uom}` : null, lot: l.lotNumber,
      sourceLabel: regrind ? "Made from run" : out ? "Taken out of run" : "Heat no.", source: l.supplierLotNo, sourceQ: l.supplierLotNo, supplier: (g?.po ?? dock?.poLine.po)?.supplier.name ?? (regrind ? "In-house regrind" : out ? "Taken out of rejected parts" : "Opening stock"),
      receipt: g ? `${g.grnNumber} · ${day(g.createdAt)}` : dock ? `Rejected at the dock, ${day(dock.gateEntry.arrivedAt)}` : `${regrind ? "Crushed" : "Added"} ${day(l.receivedAt)}`, receiptQ: g?.grnNumber ?? null,
      bins: l.balances.length ? some(l.balances.map((b) => b.location.code), 3) : last ? `${last} (used up)` : "—",
      qa: l.qcStatus === "REJECTED" ? { text: "Rejected", tone: "danger" } : l.qcStatus === "PENDING_QC" ? { text: "Waiting for QC", tone: "warn" } : l.qcStatus === "DEVIATED" ? { text: "Passed on deviation", tone: "warn" } : { text: regrind || out ? "Approved" : "IQC approved", tone: "ok" },
      coa: qc?.coaUrl ?? g?.coaUrl ?? null,
      details: [
        ...(g ? [{ label: "Supplier PO", value: g.po.poNumber, q: g.po.poNumber }, { label: "Invoice", value: g.gateEntry?.invoiceNumber ?? "—" }, { label: "Vehicle", value: g.gateEntry?.vehicleNumber ?? "—" }] : []),
        ...(l.make ? [{ label: "Make", value: l.make }] : []), ...(qc ? [{ label: "IQC", value: [qc.reportNumber, day(qc.inspectedAt), tests, qc.remarks].filter(Boolean).join(" · ") }] : []),
      ],
      regrind: regrind ? { run: l.supplierLotNo, steps: src ? [
        { name: "Materials issued", text: src.lotUses.length ? "" : "That run recorded no material lots.", links: src.lotUses.map((u) => ({ code: u.lot.lotNumber, text: `${u.lot.item.code} ${fmt(n(u.qty))} ${u.lot.item.uom}` })) },
        { name: `Run ${src.bookingNumber}`, text: `${src.machine.code} · shift ${src.shift} · ${day(src.producedAt)} · ${src.bom.fgItem.code}`, links: [] },
        { name: "Crush & weigh", text: `Regrind lot ${l.lotNumber} · ${fmt(n(l.receivedQty))} ${l.item.uom} · ${l.returnReason ?? (src.regrindLotId === l.id ? "runner and sprue" : "rejected parts")}`, links: [] },
        { name: "QA", text: l.qcStatus === "PENDING_QC" ? "Waiting for QC" : l.reportRef && l.reportRef !== src.bookingNumber ? `From report ${l.reportRef}` : "Approved: made from approved material", links: [] },
        { name: "Regrind store", text: last ? `Bin ${last}` : "Not in a bin yet", links: [] },
      ] : [{ name: "Source", text: "The run this came from isn't recorded.", links: [] }] } : null,
    };
  }).sort((a, b) => Number(!!a.regrind) - Number(!!b.regrind) || a.code.localeCompare(b.code, "en", { numeric: true }));
}

// ───────── Codes that stand for many things ─────────

async function poList(db: Db, f: Extract<Found, { kind: "customerPo" }>): Promise<ListView> {
  const pos = await Promise.all(f.keys.map(async (key) => ({ key, lines: await poLines(db, key) })));
  return { kind: "LIST", type: "Customer PO", code: f.code, line: `${f.keys.length} customers have a PO with this number`, kpis: [], groups: [{ title: "Customer POs", empty: "", rows: pos.filter((p) => p.lines.length).map((p) => {
    const open = p.lines.some((l) => l.shippedQty < l.qty);
    return { code: f.code, text: `${p.lines[0].customer.name} · ${plural(uniq(p.lines.map((l) => l.fgItemId)).length, "part")} · ${fmt(p.lines.reduce((a, l) => a + l.qty, 0))} ordered`, chip: open ? "Open" : "All sent", tone: open ? "warn" as const : "ok" as const, href: traceHref(f.code, { po: p.key }) };
  }) }] };
}

async function itemList(db: Db, f: Extract<Found, { kind: "item" }>): Promise<ListView> {
  const item = await db.item.findUniqueOrThrow({ where: { id: f.id } }), fg = item.category === "FG", since = new Date(Date.now() - 30 * 86_400_000), u = item.uom;
  const stock = await db.lot.findMany({ where: { itemId: item.id, balances: { some: { qty: { gt: 0 } } } }, include: lotInclude, orderBy: { receivedAt: "desc" } });
  const used = await db.lot.findMany({ where: { itemId: item.id, parentLotId: null, balances: { none: { qty: { gt: 0 } } } }, include: lotInclude, orderBy: { receivedAt: "desc" }, take: 5 });
  const where: Prisma.ProductionBookingWhereInput = fg ? { bom: { fgItemId: item.id } } : { lotUses: { some: { lot: { itemId: item.id } } } };
  const [lotCount, runs, runCount, boms, pos, orders, sup] = await Promise.all([
    db.lot.count({ where: { itemId: item.id, parentLotId: null } }),
    db.productionBooking.findMany({ where, orderBy: { producedAt: "desc" }, take: 10, include: { machine: true, bom: { include: { fgItem: true } }, lotUses: { where: { lot: { itemId: item.id } } } } }),
    db.productionBooking.count({ where: { ...where, producedAt: { gte: since } } }),
    db.bom.findMany({ where: fg ? { fgItemId: item.id } : { lines: { some: { itemId: item.id } } }, include: { fgItem: true, mould: true, lines: { include: { item: true } } }, take: 20 }),
    fg ? [] : db.purchaseOrder.findMany({ where: { lines: { some: { itemId: item.id } } }, orderBy: { createdAt: "desc" }, take: 10, include: { supplier: true, lines: { where: { itemId: item.id } } } }),
    fg ? db.demandLine.findMany({ where: { fgItemId: item.id, type: { in: ["FIRM", "SPOT"] } }, include: { customer: true, customerPo: true }, orderBy: { dueDate: "desc" } }) : [],
    fg ? 0 : db.priceMaster.count({ where: { itemId: item.id } }),
  ]);
  const here = stock.reduce((a, l) => a + left(l), 0), usable = stock.filter((l) => l.qcStatus === "APPROVED" || l.qcStatus === "DEVIATED").reduce((a, l) => a + left(l), 0);
  const lotRows = [...stock.slice(0, 20), ...used].map((l) => ({
    code: l.lotNumber, text: [fg || item.category === "REGRIND" ? `Run ${l.supplierLotNo}` : `Heat ${l.supplierLotNo}`, left(l) > 0 ? `${fmt(left(l))} ${u} in ${some(l.balances.map((b) => b.location.code), 3)}` : "nothing left"].join(" · "),
    chip: left(l) === 0 ? (fg ? "Shipped or used" : "Used up") : l.qcStatus === "PENDING_QC" ? "Waiting for QC" : l.qcStatus === "REJECTED" ? "Rejected" : l.pdiStatus === "HOLD" ? "On hold" : "In stock", tone: (left(l) === 0 ? "neutral" : l.qcStatus === "REJECTED" || l.pdiStatus === "HOLD" ? "danger" : "warn") as Tone, href: traceHref(l.lotNumber),
  }));
  const bomRows = boms.map((b) => ({ code: b.fgItem.code, text: `${b.mould.code} · ${plural(b.lines.length, "material")}: ${some(b.lines.map((l) => `${l.item.code}${l.pct ? ` ${fmt(n(l.pct))}%` : ""}`), 5)}`, chip: "BOM", tone: "neutral" as Tone, href: `/bom/${b.id}` }));
  const runRows = runs.map((r) => ({ code: r.bookingNumber, text: `${r.machine.code} · ${day(r.producedAt)} · ${fg ? `${fmt(r.goodParts)} good, ${fmt(r.rejectParts)} rejected` : `${r.bom.fgItem.code} · ${fmt(r.lotUses.reduce((a, x) => a + n(x.qty), 0))} ${u} used`}`, chip: "Done", tone: "ok" as Tone, href: traceHref(r.bookingNumber) }));
  const byPo = [...Map.groupBy(orders, poKeyOf)].map(([key, ls]) => ({ key, no: ls[0].customerPo?.poNumber ?? basePo(ls[0].customerRef), customer: ls[0].customer.name, qty: ls.reduce((a, l) => a + l.qty, 0), sent: ls.reduce((a, l) => a + l.shippedQty, 0), due: ls.at(-1)!.dueDate })), open = byPo.filter((p) => p.sent < p.qty);
  return {
    kind: "LIST", type: fg ? "FG part" : "Item", code: item.code, line: `${item.name} · ${fg ? "finished part" : item.category.replace("RM_", "").replace("_", " ").toLowerCase()} · counted in ${u}`,
    kpis: fg ? [
      { label: "Open customer POs", value: fmt(open.length), sub: `${fmt(open.reduce((a, p) => a + p.qty - p.sent, 0))} parts to send` }, { label: "In stock", value: fmt(here), sub: `in ${plural(stock.length, "lot")}` },
      { label: "Runs", value: fmt(runCount), sub: "last 30 days" }, { label: "Sent", value: fmt(byPo.reduce((a, p) => a + p.sent, 0)), sub: "on all orders" },
    ] : [
      { label: "On hand", value: `${fmt(here)} ${u}`, sub: usable < here ? `${fmt(usable)} ${u} usable` : "all usable" }, { label: "Lots", value: fmt(lotCount), sub: `${fmt(stock.length)} in stock` },
      { label: "Used in runs", value: fmt(runCount), sub: "last 30 days" }, { label: "Suppliers", value: fmt(sup), sub: "with a price on file" },
    ],
    groups: [
      ...(fg ? [{ title: "Customer POs", empty: "No customer has ordered this part.", rows: [...open, ...byPo.filter((p) => p.sent >= p.qty)].slice(0, 10).map((p) => ({ code: p.no ?? "No PO number", text: `${p.customer} · ${fmt(p.qty)} parts · ${fmt(p.sent)} sent · due ${dueDay(p.due)}`, chip: p.sent < p.qty ? "Open" : "All sent", tone: (p.sent < p.qty ? "warn" : "ok") as Tone, href: p.no ? traceHref(p.no, { part: item.code, po: p.key }) : null })) }] : []),
      { title: fg ? "FG lots" : "Lots", empty: "No lots yet.", rows: lotRows },
      ...(fg ? [] : [{ title: "Supplier POs", empty: "Never ordered from a supplier.", rows: pos.map((p) => ({ code: p.poNumber, text: `${p.supplier.name} · ${fmt(p.lines.reduce((a, l) => a + n(l.qty), 0))} ${u} · ${day(p.createdAt)}`, chip: p.status.charAt(0) + p.status.slice(1).toLowerCase().replace("_", " "), tone: (p.status === "CLOSED" ? "ok" : "neutral") as Tone, href: traceHref(p.poNumber) })) }]),
      { title: "Production runs", empty: "No run yet.", rows: runRows },
      { title: fg ? "BOM" : "Used in BOMs", empty: fg ? "No BOM yet." : "Not in any BOM.", rows: bomRows },
    ],
  };
}
