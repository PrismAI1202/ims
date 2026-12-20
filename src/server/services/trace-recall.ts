import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";
import { findCode, type Found } from "./trace-find";

type Db = PrismaClient;
export type Tone = "ok" | "warn" | "danger" | "info" | "neutral";

// The recall check: from a supplier PO, a heat number or a material lot, forward to every run, finished-goods lot and customer it
// reached, also through regrind. And the QA hold, on one product lot or on everything a recall finds that hasn't left yet.

const REGRIND_TURNS = 3; // how many times material is followed through regrind and back into a run
const n = (x: unknown) => Number(x ?? 0);
const round = (x: number) => Math.round(x * 1000) / 1000;

/** `in` lists are sent in parts: Postgres takes at most 32,767 values in one query. */
async function inParts<T>(ids: string[], load: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 10_000) out.push(...(await load(ids.slice(i, i + 10_000))));
  return out;
}

const lotSelect = {
  id: true, lotNumber: true, supplierLotNo: true, parentLotId: true, qcStatus: true, pdiStatus: true, receivedQty: true, receivedAt: true,
  item: { select: { code: true, name: true, category: true, uom: true } }, balances: { where: { qty: { gt: 0 } }, select: { qty: true, location: { select: { code: true, type: true } } } },
  grnLine: { select: { grn: { select: { grnNumber: true, createdAt: true, po: { select: { poNumber: true, supplier: { select: { name: true } } } } } }, poLine: { select: { qty: true, receivedQty: true } } } },
} satisfies Prisma.LotSelect;
type RecallLot = Prisma.LotGetPayload<{ select: typeof lotSelect }>;

interface Run { id: string; number: string; at: Date; machine: string; part: string; good: number; regrindTurn: number; used: number; via: string /* lot id */ }

interface Reach { roots: RecallLot[]; runs: Run[]; regrind: RecallLot[]; fg: RecallLot[]; boxes: { lotId: string; customerId: string; dispatchId: string | null; status: string; qty: number }[] }

const held = (l: RecallLot) => l.balances.reduce((a, b) => a + n(b.qty), 0);

/** Everything made from these lots. Packs split off a lot count as that lot. */
async function reachOf(db: Db, rootIds: string[]): Promise<Reach> {
  const roots = await inParts(rootIds, (ids) => db.lot.findMany({ where: { OR: [{ id: { in: ids } }, { parentLotId: { in: ids } }] }, select: lotSelect, orderBy: { receivedAt: "asc" } }));
  const runs = new Map<string, Run>();
  const regrind = new Map<string, RecallLot>();
  let frontier = roots.map((l) => l.id);
  for (let turn = 0; turn <= REGRIND_TURNS && frontier.length; turn++) {
    const uses = await inParts(frontier, (ids) => db.productionLotUse.findMany({
      where: { lotId: { in: ids } },
      select: { lotId: true, qty: true, booking: { select: { id: true, bookingNumber: true, producedAt: true, goodParts: true, machine: { select: { code: true } }, bom: { select: { fgItem: { select: { code: true } } } } } } },
    }));
    const fresh: string[] = [];
    for (const u of uses) {
      const b = u.booking, had = runs.get(b.id);
      if (had) { if (had.regrindTurn === turn) had.used += n(u.qty); continue; }
      runs.set(b.id, { id: b.id, number: b.bookingNumber, at: b.producedAt, machine: b.machine.code, part: b.bom.fgItem.code, good: b.goodParts, regrindTurn: turn, used: n(u.qty), via: u.lotId });
      fresh.push(b.bookingNumber);
    }
    const made = await inParts(fresh, (nos) => db.lot.findMany({ where: { item: { category: "REGRIND" }, supplierLotNo: { in: nos } }, select: lotSelect }));
    frontier = [];
    for (const l of made) if (!regrind.has(l.id) && !roots.some((r) => r.id === l.id)) { regrind.set(l.id, l); frontier.push(l.id); }
  }
  const all = [...runs.values()];
  // Parts split off after assembly, and packs, carry their run's number.
  const fg = await inParts(all.map((r) => r.number), (nos) => db.lot.findMany({ where: { supplierLotNo: { in: nos }, item: { category: "FG" } }, select: lotSelect }));
  const boxes = await inParts(fg.map((l) => l.id), async (ids) =>
    (await db.fgBox.groupBy({ by: ["lotId", "customerId", "dispatchId", "status"], where: { lotId: { in: ids }, status: { in: ["IN_STOCK", "DISPATCHED"] } }, _sum: { qty: true } })).map((b) => ({ ...b, qty: b._sum.qty ?? 0 })));
  return { roots, runs: all, regrind: [...regrind.values()], fg, boxes };
}

/** The lots a recall starts from. */
async function rootsOf(db: Db, f: Found): Promise<string[]> {
  if (f.kind === "lot") return [f.id];
  if (f.kind === "heat") return f.lotIds;
  if (f.kind === "supplierPo" || f.kind === "grn") {
    return (await db.lot.findMany({ where: { parentLotId: null, grnLine: f.kind === "grn" ? { grnId: { in: f.ids } } : { grn: { poId: f.id } } }, select: { id: true } })).map((l) => l.id);
  }
  return [];
}

export interface TreeRow { depth: number; kind: string; code: string; text: string; chip: string; tone: Tone; me: boolean; open: boolean }
export interface RecallView {
  kind: "RECALL"; type: string; code: string; line: string;
  kpis: { label: string; value: string; sub: string }[];
  rows: TreeRow[]; runs: number; shownRuns: number;
  /** What a hold would stop: product lots, and material or regrind lots. */
  hold: { products: number; materials: number; viaRegrind: number };
  heldAlready: number; warnings: string[];
}

const fmt = (x: number) => round(x).toLocaleString("en-IN");
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
/** "RM-8 ABS High Impact", without saying the code twice when the name starts with it. */
export const itemLabel = (i: { code: string; name: string }) => (i.name.startsWith(i.code) ? i.name : `${i.code} ${i.name}`);
const uniq = <T,>(xs: T[]) => [...new Set(xs)];

/** The product and material lots a hold applies to: still here, not rejected, and not held yet. */
function holdable(r: Reach, withRegrind: boolean) {
  const direct = new Set(r.runs.filter((x) => x.regrindTurn === 0).map((x) => x.number));
  return {
    products: r.fg.filter((l) => held(l) > 0 && l.pdiStatus !== "HOLD" && l.qcStatus !== "REJECTED" && (withRegrind || direct.has(l.supplierLotNo))),
    materials: [...r.roots.filter((l) => l.item.category !== "FG"), ...(withRegrind ? r.regrind : [])].filter((l) => held(l) > 0 && (l.qcStatus === "APPROVED" || l.qcStatus === "DEVIATED")),
  };
}

export async function recallView(f: Found, opts: { type: string; all?: boolean }, db: Db = defaultDb): Promise<RecallView> {
  const r = await reachOf(db, await rootsOf(db, f));
  const po = f.kind === "supplierPo" ? await db.purchaseOrder.findUnique({ where: { id: f.id }, include: { supplier: true, lines: { include: { item: true } } } }) : null;
  const [dispatches, customers] = await Promise.all([
    inParts(uniq(r.boxes.map((b) => b.dispatchId).filter((x): x is string => !!x)), (ids) => db.dispatch.findMany({ where: { id: { in: ids } }, select: { id: true, dcNumber: true } })),
    db.customer.findMany({ where: { id: { in: uniq(r.boxes.map((b) => b.customerId)) } }, select: { id: true, name: true } }),
  ]);
  const dc = new Map(dispatches.map((d) => [d.id, d.dcNumber])), cust = new Map(customers.map((c) => [c.id, c.name]));
  const boxesOf = Map.groupBy(r.boxes, (b) => b.lotId), fgOf = Map.groupBy(r.fg, (l) => l.supplierLotNo), rgOf = Map.groupBy(r.regrind, (l) => l.supplierLotNo);
  const parentOf = new Map(r.roots.map((l) => [l.id, l.parentLotId && r.roots.some((x) => x.id === l.parentLotId) ? l.parentLotId : l.id]));
  const parents = r.roots.filter((l) => parentOf.get(l.id) === l.id);
  const packsOf = (id: string) => r.roots.filter((l) => parentOf.get(l.id) === id);

  const limit = opts.all ? 1000 : 60;
  const shown = new Set([...r.runs].sort((a, b) => a.regrindTurn - b.regrindTurn || b.at.getTime() - a.at.getTime()).slice(0, limit).map((x) => x.id));
  const rows: TreeRow[] = [];
  const add = (depth: number, kind: string, code: string, text: string, chip: string, tone: Tone, open = false) => rows.push({ depth, kind, code, text, chip, tone, me: code === f.code, open });

  const fgRow = (depth: number, l: RecallLot) => {
    const mine = boxesOf.get(l.id) ?? [], sent = mine.filter((b) => b.status === "DISPATCHED"), here = held(l), out = sent.reduce((a, b) => a + b.qty, 0);
    const text = [`${l.item.code} · ${fmt(n(l.receivedQty))} parts`, here > 0 ? `${fmt(here)} here in ${uniq(l.balances.map((b) => b.location.code)).slice(0, 3).join(", ")}` : null,
      uniq(mine.map((b) => cust.get(b.customerId))).join(", "), uniq(sent.map((b) => dc.get(b.dispatchId!))).slice(0, 3).join(", ")].filter(Boolean).join(" · ");
    const [chip, tone]: [string, Tone] = here > 0 && l.pdiStatus === "HOLD" ? ["On hold", "danger"] : here > 0 && out > 0 ? ["Part shipped", "warn"] : here > 0 ? [l.qcStatus === "PENDING_QC" ? "Waiting for QC" : "In stock", "warn"] : out > 0 ? ["Shipped", "ok"] : ["Nothing left", "neutral"];
    add(depth, "FG lot", l.lotNumber, text, chip, tone, true);
  };
  const runRow = (depth: number, x: Run) => {
    add(depth, "Run", x.number, `${x.machine} · ${day(x.at)} · ${x.part}${x.regrindTurn ? " · through regrind" : ""} · used ${fmt(x.used)}`, "Done", "neutral", true);
    for (const l of fgOf.get(x.number) ?? []) fgRow(depth + 1, l);
    for (const l of rgOf.get(x.number) ?? []) add(depth + 1, "Regrind", l.lotNumber, `${l.item.code} · ${fmt(n(l.receivedQty))} ${l.item.uom} from this run${held(l) > 0 ? ` · ${fmt(held(l))} left` : ""}`, held(l) > 0 ? "In stock" : "Used", held(l) > 0 ? "warn" : "neutral", true);
  };

  let top = 0;
  if (po) { add(0, "PO", po.poNumber, `${po.lines.map((l) => `${fmt(n(l.qty))} ${l.item.uom} ${l.item.code}`).join(", ")} · ${po.supplier.name} · ${day(po.createdAt)}`, po.status === "CLOSED" ? "Fully received" : po.status === "PARTIAL" ? "Part received" : po.status.charAt(0) + po.status.slice(1).toLowerCase().replace("_", " "), po.status === "CLOSED" ? "ok" : "neutral"); top = 1; }
  const byRoot = Map.groupBy(r.runs.filter((x) => x.regrindTurn === 0 && shown.has(x.id)), (x) => parentOf.get(x.via)!);
  for (const [grn, lots] of Map.groupBy(parents, (l) => l.grnLine?.grn.grnNumber ?? "")) {
    const g = lots[0].grnLine?.grn, at = g ? top + 1 : top;
    if (g) add(top, "GRN", grn, `${lots.map((l) => `${fmt(n(l.receivedQty))} ${l.item.uom} ${l.item.code}`).join(", ")} from ${g.po.supplier.name} · ${day(g.createdAt)}`, "Received", "neutral", true);
    for (const l of lots) {
      const family = packsOf(l.id), left = family.reduce((a, x) => a + held(x), 0), waits = family.some((x) => held(x) > 0 && x.qcStatus === "PENDING_QC");
      add(at, "Lot", l.lotNumber, `${l.item.code} · heat ${l.supplierLotNo} · ${fmt(left)} ${l.item.uom} left${left > 0 ? ` in ${uniq(family.flatMap((x) => x.balances.map((b) => b.location.code))).slice(0, 4).join(", ")}` : ""}${family.length > 1 ? ` · ${family.length - 1} packs` : ""}`,
        l.qcStatus === "REJECTED" ? "Rejected" : waits ? "Waiting for QA" : left > 0 ? "In stock" : "Used up", l.qcStatus === "REJECTED" ? "danger" : waits || left > 0 ? "warn" : "neutral");
      for (const x of (byRoot.get(l.id) ?? []).sort((a, b) => b.at.getTime() - a.at.getTime())) runRow(at + 1, x);
    }
  }
  for (const x of r.runs.filter((y) => y.regrindTurn > 0 && shown.has(y.id)).sort((a, b) => b.at.getTime() - a.at.getTime())) runRow(top + 1, x);

  const sent = r.boxes.filter((b) => b.status === "DISPATCHED"), shipped = sent.reduce((a, b) => a + b.qty, 0);
  const here = r.fg.reduce((a, l) => a + held(l), 0), rawLeft = r.roots.reduce((a, l) => a + held(l), 0), rgLeft = r.regrind.reduce((a, l) => a + held(l), 0);
  const through = r.runs.filter((x) => x.regrindTurn > 0).length, can = holdable(r, true), direct = holdable(r, false);
  const uoms = uniq(r.roots.map((l) => l.item.uom)), first = parents[0];
  return {
    kind: "RECALL", type: opts.type, code: f.code,
    line: po ? `${po.lines.map((l) => itemLabel(l.item)).join(", ")} · ${po.supplier.name} · ordered ${day(po.createdAt)}`
      : first ? [uniq(parents.map((l) => itemLabel(l.item))).slice(0, 3).join(", "), f.kind === "lot" ? `heat ${first.supplierLotNo}` : null, first.grnLine?.grn.po.supplier.name, first.grnLine?.grn.grnNumber].filter(Boolean).join(" · ") : "",
    kpis: [
      { label: "Production runs", value: fmt(r.runs.length), sub: through ? `${fmt(through)} of them through regrind` : "used it directly" },
      { label: "FG lots", value: fmt(r.fg.length), sub: "made from it" },
      { label: "Shipped", value: fmt(shipped), sub: shipped ? `parts to ${uniq(sent.map((b) => b.customerId)).length} customer${uniq(sent.map((b) => b.customerId)).length === 1 ? "" : "s"}` : "nothing has left" },
      { label: "Not shipped", value: fmt(here), sub: "parts still here" },
      { label: "Material left", value: uoms.length > 1 ? "Mixed units" : `${fmt(rawLeft)} ${uoms[0] ?? ""}`.trim(), sub: rgLeft > 0 ? `+ ${fmt(rgLeft)} kg of regrind from it` : "in our stores" },
    ],
    rows, runs: r.runs.length, shownRuns: shown.size,
    hold: { products: can.products.length, materials: can.materials.length, viaRegrind: can.products.length + can.materials.length - direct.products.length - direct.materials.length },
    heldAlready: r.fg.filter((l) => held(l) > 0 && l.pdiStatus === "HOLD").length,
    warnings: [
      ...(po && parents.length === 0 ? ["Nothing has been received against this PO yet."] : []),
      ...(parents.length > 0 && r.runs.length === 0 ? ["No production run has recorded using this material yet."] : []),
    ],
  };
}

// ───────── QA hold ─────────

export interface HoldResult { products: string[]; materials: string[]; /** Lots on a truck being loaded: they can't be held until they are unloaded. */ loading: string[] }

/** Product lots: no dispatch takes a box of a held lot (PDI releases it). Material: back to waiting for QA, so it can't be issued (IQC releases it). */
async function placeHold(tx: Prisma.TransactionClient, products: { id: string; lotNumber: string }[], materials: { id: string; lotNumber: string }[], reason: string, userId?: string): Promise<HoldResult> {
  const loads = products.length ? await tx.fgBox.findMany({ where: { status: "IN_STOCK", dispatch: { status: "LOADING" } }, select: { lotId: true, dispatch: { select: { dcNumber: true } } } }) : [];
  const onTruck = new Map(loads.map((b) => [b.lotId, b.dispatch!.dcNumber]));
  const now = new Date(), stamp = { pdiNote: reason, pdiById: userId ?? null, pdiAt: now };
  const free = products.filter((l) => !onTruck.has(l.id));
  for (let i = 0; i < free.length; i += 5000) await tx.lot.updateMany({ where: { id: { in: free.slice(i, i + 5000).map((l) => l.id) }, pdiStatus: { not: "HOLD" } }, data: { pdiStatus: "HOLD", ...stamp } });
  // A material lot has no final inspection, so its note field carries why QA stopped it.
  for (let i = 0; i < materials.length; i += 5000) await tx.lot.updateMany({ where: { id: { in: materials.slice(i, i + 5000).map((l) => l.id) }, qcStatus: { in: ["APPROVED", "DEVIATED"] } }, data: { qcStatus: "PENDING_QC", ...stamp } });
  return { products: free.map((l) => l.lotNumber), materials: materials.map((l) => l.lotNumber), loading: products.filter((l) => onTruck.has(l.id)).map((l) => `${l.lotNumber} on ${onTruck.get(l.id)}`) };
}

const checkReason = (reason: string) => {
  const r = reason.trim();
  if (r.length < 3) throw new DomainError("Say why it is put on hold.", ["reason"]);
  return r;
};

/** Holds one finished-goods lot: what is left of it, its packs, and the parts of its run that were split off after assembly. */
export async function holdProduct(input: { lotNumber: string; reason: string; userId?: string }, db: Db = defaultDb): Promise<HoldResult> {
  const reason = checkReason(input.reason);
  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUnique({ where: { lotNumber: input.lotNumber.trim() }, include: { item: true } });
    if (!lot || lot.item.category !== "FG") throw new DomainError(`${input.lotNumber} is not a finished-goods lot.`);
    const family = await tx.lot.findMany({
      where: { item: { category: "FG" }, OR: [{ id: lot.id }, { parentLotId: lot.id }, { supplierLotNo: lot.supplierLotNo, itemId: lot.itemId }], qcStatus: { not: "REJECTED" }, pdiStatus: { not: "HOLD" }, balances: { some: { qty: { gt: 0 } } } },
      select: { id: true, lotNumber: true },
    });
    if (family.length === 0) throw new DomainError(`Nothing of ${lot.lotNumber} is left here to hold, or it is already on hold.`);
    const done = await placeHold(tx, family, [], reason, input.userId);
    if (done.products.length === 0) throw new DomainError(`${done.loading.join(", ")} is being loaded. Unload it first, then put it on hold.`);
    return done;
  });
}

/** Holds everything a recall finds that hasn't left: product lots, the material itself, and its regrind. */
export async function holdRecall(input: { code: string; reason: string; regrind: boolean; materials: boolean; userId?: string }, db: Db = defaultDb): Promise<HoldResult> {
  const reason = checkReason(input.reason);
  const found = await findCode(input.code, db);
  const roots = found ? await rootsOf(db, found) : [];
  if (roots.length === 0) throw new DomainError(`Nothing was received under ${input.code}, so there is nothing to hold.`);
  const can = holdable(await reachOf(db, roots), input.regrind);
  const materials = input.materials ? can.materials : [];
  if (can.products.length + materials.length === 0) throw new DomainError("Nothing is left here to hold, or all of it is already on hold.");
  return db.$transaction((tx) => placeHold(tx, can.products, materials, reason, input.userId), { timeout: 30_000 });
}
