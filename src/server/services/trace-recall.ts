import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";
import { findCode, type Found } from "./trace-find";
import type { RecallLot, RecallProduct, RecallSource } from "@/lib/trace-recall";
import { storeOfLocation } from "@/lib/stores";
import type { Tone } from "@/components/ui/tones";

type Db = PrismaClient;
export type { Tone };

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
  id: true, itemId: true, lotNumber: true, supplierLotNo: true, parentLotId: true, qcStatus: true, pdiStatus: true, receivedQty: true, receivedAt: true,
  item: { select: { code: true, name: true, category: true, uom: true } }, balances: { where: { qty: { gt: 0 } }, select: { qty: true, location: { select: { code: true, type: true, rack: true, store: true } } } },
  grnLine: { select: { grn: { select: { grnNumber: true, createdAt: true, po: { select: { poNumber: true, supplier: { select: { name: true } } } } } }, poLine: { select: { qty: true, receivedQty: true } } } },
} satisfies Prisma.LotSelect;
type RecallLotRow = Prisma.LotGetPayload<{ select: typeof lotSelect }>;

interface Run { number: string; at: Date; regrindTurn: number /* 0: used the material itself */ }
interface Reach {
  roots: RecallLotRow[]; runs: Run[]; regrind: RecallLotRow[]; fg: RecallLotRow[]; boxes: { lotId: string; customerId: string; dispatchId: string | null; status: string; qty: number }[];
  /** Run number -> the root lots that reached it, and the ones it used directly. */
  from: Map<string, { all: Set<string>; direct: Set<string> }>;
}
const held = (l: RecallLotRow) => l.balances.reduce((a, b) => a + n(b.qty), 0);

/** Everything made from these lots. Packs split off a lot count as that lot. */
async function reachOf(db: Db, rootIds: string[]): Promise<Reach> {
  const roots = await inParts(rootIds, (ids) => db.lot.findMany({ where: { OR: [{ id: { in: ids } }, { parentLotId: { in: ids } }] }, select: lotSelect, orderBy: { receivedAt: "asc" } }));
  const rootId = new Set(roots.map((l) => l.id));
  const runs = new Map<string, Run>(), regrind = new Map<string, RecallLotRow>(), usedBy = new Map<string, Set<string>>(); // run number -> lots it used
  // Bought-out parts taken out of rejects and used again carry only themselves, so they are followed when the recall is about that part.
  const itemOf = new Map(roots.map((l) => [l.id, l.itemId])), takenOut = { item: { category: "BOP" as const }, returnSource: { not: null }, itemId: { in: [...new Set(itemOf.values())] } };
  let frontier = [...rootId];
  for (let turn = 0; turn <= REGRIND_TURNS && frontier.length; turn++) {
    const uses = await inParts(frontier, (ids) => db.productionLotUse.findMany({ where: { lotId: { in: ids } }, select: { lotId: true, booking: { select: { bookingNumber: true, producedAt: true } } } }));
    const fresh: string[] = [];
    for (const { lotId, booking: b } of uses) {
      usedBy.set(b.bookingNumber, (usedBy.get(b.bookingNumber) ?? new Set()).add(lotId));
      if (runs.has(b.bookingNumber)) continue;
      runs.set(b.bookingNumber, { number: b.bookingNumber, at: b.producedAt, regrindTurn: turn });
      fresh.push(b.bookingNumber);
    }
    const made = await inParts(fresh, (nos) => db.lot.findMany({ where: { supplierLotNo: { in: nos }, OR: [{ item: { category: "REGRIND" } }, takenOut] }, select: lotSelect }));
    frontier = [];
    for (const l of made) if (!regrind.has(l.id) && !rootId.has(l.id)) { regrind.set(l.id, l); frontier.push(l.id); }
  }
  // Which of the starting lots reached each run. Regrind carries the lots of the run it came from, so it is repeated until nothing is added.
  const from: Reach["from"] = new Map([...usedBy].map(([run, lots]) => { const direct = new Set([...lots].filter((id) => rootId.has(id))); return [run, { all: new Set(direct), direct }]; }));
  for (let more = true; more;) {
    more = false;
    for (const [run, lots] of usedBy) for (const id of lots) {
      const back = regrind.get(id), mine = from.get(run)!.all;
      for (const root of (back && from.get(back.supplierLotNo)?.all) ?? []) if (!mine.has(root) && (back!.item.category === "REGRIND" || itemOf.get(root) === back!.itemId)) { mine.add(root); more = true; }
    }
  }
  // Parts split off after assembly, and packs, carry their run's number.
  const fg = await inParts([...runs.keys()], (nos) => db.lot.findMany({ where: { supplierLotNo: { in: nos }, item: { category: "FG" } }, select: lotSelect }));
  const boxes = await inParts(fg.map((l) => l.id), async (ids) =>
    (await db.fgBox.groupBy({ by: ["lotId", "customerId", "dispatchId", "status"], where: { lotId: { in: ids }, status: { in: ["IN_STOCK", "DISPATCHED"] } }, _sum: { qty: true } })).map((b) => ({ ...b, qty: b._sum.qty ?? 0 })));
  return { roots, runs: [...runs.values()], regrind: [...regrind.values()], fg, boxes, from };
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

export interface RecallView {
  kind: "RECALL"; type: string; code: string; line: string;
  sources: RecallSource[]; products: RecallProduct[]; lots: RecallLot[];
  /** Regrind made from it, and how much is left. */
  regrind: { lots: number; left: string; /** "regrind", or the part itself taken out of rejects. */ what: string } | null;
  /** What a hold would stop: product lots, and material or regrind lots. */
  hold: { products: number; materials: number; viaRegrind: number };
  heldAlready: number; warnings: string[];
}

const fmt = (x: number) => round(x).toLocaleString("en-IN");
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
/** "RM-8 ABS High Impact", without saying the code twice when the name starts with it. */
export const itemLabel = (i: { code: string; name: string }) => (i.name.startsWith(i.code) ? i.name : `${i.code} ${i.name}`);
const uniq = <T,>(xs: T[]) => [...new Set(xs)];
const some = (xs: string[], max: number) => { const u = uniq(xs.filter(Boolean)); return u.slice(0, max).join(", ") + (u.length > max ? ` +${u.length - max} more` : ""); };
const WHERE: Record<string, string> = { FG: "FG store", WIP: "WIP store", STAGING: "Staging", ASSEMBLY: "At assembly", REGRIND: "Regrind store", RM: "RM store", PKG: "Packaging store", CONSUMABLES: "Consumables store" };

/** The product and material lots a hold applies to: still here, not rejected, and not held yet. */
function holdable(r: Reach, withRegrind: boolean) {
  const direct = new Set(r.runs.filter((x) => x.regrindTurn === 0).map((x) => x.number));
  return {
    products: r.fg.filter((l) => held(l) > 0 && l.pdiStatus !== "HOLD" && l.qcStatus !== "REJECTED" && (withRegrind || direct.has(l.supplierLotNo))),
    materials: [...r.roots.filter((l) => l.item.category !== "FG"), ...(withRegrind ? r.regrind : [])].filter((l) => held(l) > 0 && (l.qcStatus === "APPROVED" || l.qcStatus === "DEVIATED")),
  };
}

export async function recallView(f: Found, opts: { type: string }, db: Db = defaultDb): Promise<RecallView> {
  const r = await reachOf(db, await rootsOf(db, f));
  const po = f.kind === "supplierPo" ? await db.purchaseOrder.findUnique({ where: { id: f.id }, include: { supplier: true, lines: { include: { item: true } } } }) : null;
  const [dispatches, customers] = await Promise.all([
    inParts(uniq(r.boxes.map((b) => b.dispatchId).filter((x): x is string => !!x)), (ids) => db.dispatch.findMany({ where: { id: { in: ids } }, select: { id: true, dcNumber: true, dispatchedAt: true } })),
    db.customer.findMany({ where: { id: { in: uniq(r.boxes.map((b) => b.customerId)) } }, select: { id: true, name: true } }),
  ]);
  const dc = new Map(dispatches.map((d) => [d.id, d.dispatchedAt ? `${d.dcNumber} on ${day(d.dispatchedAt)}` : d.dcNumber])), cust = new Map(customers.map((c) => [c.id, c.name]));
  const boxesOf = Map.groupBy(r.boxes, (b) => b.lotId);

  // Packs are shown as the lot they were split from.
  const rootId = new Set(r.roots.map((l) => l.id)), parentOf = new Map(r.roots.map((l) => [l.id, l.parentLotId && rootId.has(l.parentLotId) ? l.parentLotId : l.id]));
  const family = Map.groupBy(r.roots, (l) => parentOf.get(l.id)!), parents = r.roots.filter((l) => parentOf.get(l.id) === l.id), place = new Map(parents.map((l, i) => [l.id, i]));
  const sources = parents.map((l): RecallSource => {
    const all = family.get(l.id)!, left = all.reduce((a, x) => a + held(x), 0), waits = all.some((x) => held(x) > 0 && x.qcStatus === "PENDING_QC");
    const bins = uniq(all.flatMap((x) => x.balances.map((b) => b.location.code)));
    return {
      lot: l.lotNumber, item: l.item.code, heat: l.supplierLotNo, grn: l.grnLine?.grn.grnNumber ?? null, left: `${fmt(left)} ${l.item.uom}`, bins: some(bins, 4),
      chip: l.qcStatus === "REJECTED" ? "Rejected" : waits ? "Waiting for QC" : left > 0 ? "In stock" : "Used up", tone: l.qcStatus === "REJECTED" ? "danger" : waits || left > 0 ? "warn" : "neutral",
    };
  });

  const at = new Map(r.runs.map((x) => [x.number, x.at.getTime()])), can = holdable(r, true), direct = holdable(r, false), canHold = new Set(can.products.map((l) => l.id));
  const split = new Set(r.fg.map((l) => l.parentLotId));
  const lots = r.fg.flatMap((l): RecallLot[] => {
    const mine = boxesOf.get(l.id) ?? [], sent = mine.filter((b) => b.status === "DISPATCHED"), here = held(l), shipped = sent.reduce((a, b) => a + b.qty, 0);
    if (here <= 0 && shipped <= 0 && split.has(l.id)) return []; // emptied into its packs, which are listed
    const stores = uniq(l.balances.map((b) => WHERE[storeOfLocation(b.location) ?? b.location.type] ?? "Here"));
    const [chip, tone]: [string, Tone] = here > 0 && l.pdiStatus === "HOLD" ? ["On hold", "danger"] : here > 0 && l.qcStatus === "REJECTED" ? ["Rejected", "danger"] : here > 0 && shipped > 0 ? ["Part shipped", "warn"]
      : here > 0 ? [l.qcStatus === "PENDING_QC" ? "Waiting for QC" : "Not shipped", "warn"] : shipped > 0 ? ["Shipped", "ok"] : ["Nothing left", "neutral"];
    const { all, direct: used } = r.from.get(l.supplierLotNo)!, index = (ids: Set<string>) => uniq([...ids].map((id) => place.get(parentOf.get(id)!)!)), src = index(all), own = index(used);
    return [{
      part: l.item.code, lot: l.lotNumber, run: l.supplierLotNo, qty: n(l.receivedQty), here, shipped, chip, tone, canHold: canHold.has(l.id), customers: uniq(mine.map((b) => cust.get(b.customerId)!)), sentTo: uniq(sent.map((b) => cust.get(b.customerId)!)),
      where: [here > 0 ? `${stores.join(", ")} · ${shipped > 0 ? `${fmt(here)} in ` : ""}${some(l.balances.map((b) => b.location.code), 3)}` : "", shipped > 0 ? `${here > 0 ? `${fmt(shipped)} sent: ` : ""}${some(sent.map((b) => dc.get(b.dispatchId!) ?? ""), 2)}` : ""].filter(Boolean).join(" · ") || "None of it is here",
      src, regrind: src.filter((i) => !own.includes(i)),
    }];
  }).sort((a, b) => at.get(b.run)! - at.get(a.run)! || a.lot.localeCompare(b.lot));

  // Products with the most left to stop come first.
  const left = new Map<string, number>();
  for (const l of lots) left.set(l.part, (left.get(l.part) ?? 0) + l.here);
  const names = new Map(r.fg.map((l) => [l.item.code, l.item.name]));
  const products = [...left].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en", { numeric: true })).map(([code]) => ({ code, name: names.get(code)! }));

  const made = new Set(r.fg.map((l) => l.supplierLotNo)), none = r.runs.filter((x) => !made.has(x.number)), first = parents[0];
  // Regrind is weighed and parts taken out of rejects are counted: never one sum.
  const uoms = [...new Set(r.regrind.map((l) => l.item.uom))], rgLeft = uoms.map((u) => `${fmt(r.regrind.filter((l) => l.item.uom === u).reduce((a, l) => a + held(l), 0))} ${u}`).join(" and ");
  const kinds = new Set(r.regrind.map((l) => l.item.category)), rgWhat = [kinds.has("REGRIND") && "regrind", kinds.has("BOP") && "bought-out parts taken out of rejects"].filter(Boolean).join(" and ");
  return {
    kind: "RECALL", type: opts.type, code: f.code,
    line: po ? `${po.lines.map((l) => `${itemLabel(l.item)}, ${fmt(n(l.qty))} ${l.item.uom} ordered and ${fmt(n(l.receivedQty))} received`).join("; ")} · ${po.supplier.name} · ${day(po.createdAt)}`
      : first ? [uniq(parents.map((l) => itemLabel(l.item))).slice(0, 3).join(", "), f.kind === "lot" ? `heat ${first.supplierLotNo}` : null, first.grnLine?.grn.po.supplier.name, first.grnLine?.grn.grnNumber].filter(Boolean).join(" · ") : "",
    sources, products, lots,
    regrind: r.regrind.length ? { lots: r.regrind.length, left: rgLeft, what: rgWhat } : null,
    hold: { products: can.products.length, materials: can.materials.length, viaRegrind: can.products.length + can.materials.length - direct.products.length - direct.materials.length },
    heldAlready: r.fg.filter((l) => held(l) > 0 && l.pdiStatus === "HOLD").length,
    warnings: [
      ...(po && parents.length === 0 ? ["Nothing has been received against this PO yet."] : []),
      ...(parents.length > 0 && r.runs.length === 0 ? ["Nothing has been made from it yet: no production run has recorded using it."] : []),
      ...(none.length ? [`${fmt(none.length)} run${none.length === 1 ? "" : "s"} used it but no finished-goods lot is recorded: ${some(none.map((x) => x.number), 5)}.`] : []),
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
