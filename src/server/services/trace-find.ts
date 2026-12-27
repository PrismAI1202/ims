import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { basePo, poKeyOf } from "@/lib/po-key";
import { codeOf } from "@/lib/scan-parse";
import { SEARCH_FOR, type SearchFor } from "@/lib/trace";
import type { QcStageKey } from "./quality";

type Db = PrismaClient;

// What a searched or scanned code is: the first step of every trace. Codes the plant issues are unique; a customer's PO number and a
// supplier's heat number are not ours, so they come last and may stand for several things.

export type Found =
  | { kind: "box"; code: string; lotId: string }
  | { kind: "lot"; code: string; id: string; category: string }
  | { kind: "run"; code: string; id: string }
  | { kind: "report"; code: string; lotId: string; stage: QcStageKey; category: string }
  | { kind: "request"; code: string; id: string; slip: boolean }
  | { kind: "grn"; code: string; ids: string[]; what: "GRN" | "Supplier invoice" | "Gate entry" }
  | { kind: "supplierPo"; code: string; id: string }
  | { kind: "dispatch"; code: string; id: string }
  | { kind: "item"; code: string; id: string; category: string }
  | { kind: "customerPo"; code: string; keys: string[] }
  | { kind: "heat"; code: string; lotIds: string[] };

/** Postgres ILIKE reads % and _ as wildcards; a typed code means them literally. */
export const literal = (s: string) => s.replace(/[\\%_]/g, "\\$&");
const same = (s: string) => ({ equals: literal(s), mode: "insensitive" as const });

export async function findCode(raw: string, db: Db = defaultDb): Promise<Found | null> {
  const q = codeOf(raw), code = q.toUpperCase();
  if (!q || q.length > 120) return null;

  const [box, lot, run, report] = await Promise.all([
    db.fgBox.findUnique({ where: { boxCode: code } }),
    db.lot.findUnique({ where: { lotNumber: code }, include: { item: true } }),
    db.productionBooking.findUnique({ where: { bookingNumber: code } }),
    db.qcInspection.findUnique({ where: { reportNumber: code }, include: { lot: { include: { item: true } } } }),
  ]);
  if (box) return { kind: "box", code: box.boxCode, lotId: box.lotId };
  if (lot) return { kind: "lot", code: lot.lotNumber, id: lot.id, category: lot.item.category };
  if (run) return { kind: "run", code: run.bookingNumber, id: run.id };
  if (report) return { kind: "report", code, lotId: report.lotId, stage: report.stage, category: report.lot.item.category };

  const [mr, slip, grn, po, dc, item] = await Promise.all([
    db.materialRequest.findUnique({ where: { requestNumber: code } }),
    db.issueLine.findFirst({ where: { slipNumber: code }, include: { requestLine: true } }),
    db.grn.findUnique({ where: { grnNumber: code } }),
    db.purchaseOrder.findFirst({ where: { OR: [{ poNumber: same(q) }, { externalRef: same(q) }] } }),
    db.dispatch.findUnique({ where: { dcNumber: code } }),
    db.item.findFirst({ where: { code: same(q) } }),
  ]);
  if (mr) return { kind: "request", code: mr.requestNumber, id: mr.id, slip: false };
  if (slip) return { kind: "request", code, id: slip.requestLine.requestId, slip: true };
  if (grn) return { kind: "grn", code: grn.grnNumber, ids: [grn.id], what: "GRN" };
  if (po) return { kind: "supplierPo", code: po.poNumber, id: po.id };
  if (dc) return { kind: "dispatch", code: dc.dcNumber, id: dc.id };
  if (item) return { kind: "item", code: item.code, id: item.id, category: item.category };

  const [orders, heat, gates] = await Promise.all([
    db.demandLine.findMany({
      where: { OR: [{ customerRef: same(q) }, { customerRef: { startsWith: `${literal(q)}/`, mode: "insensitive" } }, { customerPo: { poNumber: same(q) } }] },
      select: { customerId: true, customerPoId: true, customerRef: true, customerPo: { select: { poNumber: true } } }, distinct: ["customerId", "customerPoId", "customerRef"],
    }),
    db.lot.findMany({ where: { supplierLotNo: same(q), parentLotId: null }, select: { id: true, supplierLotNo: true } }),
    db.gateEntry.findMany({ where: { OR: [{ invoiceNumber: same(q) }, { entryNumber: same(q) }] }, include: { grns: { select: { id: true } } } }),
  ]);
  if (orders.length) return { kind: "customerPo", code: orders[0].customerPo?.poNumber ?? basePo(orders[0].customerRef) ?? q, keys: [...new Set(orders.map(poKeyOf))] };
  if (heat.length) return { kind: "heat", code: heat[0].supplierLotNo, lotIds: heat.map((l) => l.id) };
  const grns = gates.flatMap((g) => g.grns.map((x) => x.id));
  if (!grns.length) return null;
  const byEntry = gates[0].entryNumber.toUpperCase() === code;
  return { kind: "grn", code: byEntry ? gates[0].entryNumber : gates[0].invoiceNumber, ids: grns, what: byEntry ? "Gate entry" : "Supplier invoice" };
}

// ───────── Suggestions while typing ─────────

export interface Suggestion { type: string; code: string; desc: string }

const join = (...xs: (string | null | undefined)[]) => xs.filter(Boolean).join(" · ");
const num = (x: unknown) => Number(x).toLocaleString("en-IN");
const lotType = (category: string, pack: boolean) => (category === "FG" ? "FG lot" : category === "REGRIND" ? "Regrind lot" : pack ? "RM pack" : "RM lot");

/** What a found code is, in the words the suggestions use. */
export function typeOf(f: Found): string {
  switch (f.kind) {
    case "box": return "Box";
    case "lot": return lotType(f.category, /-P\d+$/.test(f.code));
    case "run": return "Run";
    case "report": return "QC report";
    case "request": return f.slip ? "Issue slip" : "MR slip";
    case "grn": return f.what === "Supplier invoice" ? "Invoice" : f.what;
    case "supplierPo": return "Supplier PO";
    case "dispatch": return "Dispatch";
    case "item": return f.category === "FG" ? "FG part" : "Item";
    case "customerPo": return "Customer PO";
    case "heat": return "Heat lot";
  }
}

/** Codes containing what was typed, a few of each kind, the ones that start with it first. `only` keeps the kinds one start card is about. */
export async function suggestCodes(raw: string, db: Db = defaultDb, only?: SearchFor): Promise<Suggestion[]> {
  const q = codeOf(raw);
  if (q.length < 2 || q.length > 120) return [];
  const has = { contains: literal(q), mode: "insensitive" as const }, take = 4;
  const [orders, pos, grns, gates, items, lots, heats, mrs, slips, runs, reports, boxes, dcs] = await Promise.all([
    db.demandLine.findMany({ where: { OR: [{ customerRef: has }, { customerPo: { poNumber: has } }] }, distinct: ["customerId", "customerRef"], take: 8, select: { customerRef: true, customerPo: { select: { poNumber: true } }, customer: { select: { name: true } } } }),
    db.purchaseOrder.findMany({ where: { OR: [{ poNumber: has }, { externalRef: has }] }, take, orderBy: { createdAt: "desc" }, include: { supplier: true, lines: { include: { item: true }, take: 3 } } }),
    db.grn.findMany({ where: { grnNumber: has }, take, orderBy: { createdAt: "desc" }, include: { po: { include: { supplier: true } } } }),
    db.gateEntry.findMany({ where: { invoiceNumber: has, grns: { some: {} } }, take, orderBy: { arrivedAt: "desc" }, include: { po: { include: { supplier: true } } } }),
    db.item.findMany({ where: { OR: [{ code: has }, { name: has }] }, take: 6, orderBy: { code: "asc" } }),
    db.lot.findMany({ where: { lotNumber: has }, take: 6, orderBy: { receivedAt: "desc" }, include: { item: true } }),
    db.lot.findMany({ where: { supplierLotNo: has, parentLotId: null, grnLineId: { not: null } }, distinct: ["supplierLotNo"], take, include: { item: true, grnLine: { include: { grn: { include: { po: { include: { supplier: true } } } } } } } }),
    db.materialRequest.findMany({ where: { requestNumber: has }, take, orderBy: { createdAt: "desc" }, include: { lines: { include: { item: true } } } }),
    db.issueLine.findMany({ where: { slipNumber: has }, distinct: ["slipNumber"], take, include: { requestLine: { include: { request: true } } } }),
    db.productionBooking.findMany({ where: { bookingNumber: has }, take, orderBy: { producedAt: "desc" }, include: { machine: true, bom: { include: { fgItem: true } } } }),
    db.qcInspection.findMany({ where: { reportNumber: has }, take, orderBy: { inspectedAt: "desc" }, include: { lot: true } }),
    db.fgBox.findMany({ where: { boxCode: has }, take, orderBy: { boxCode: "desc" }, include: { lot: { include: { item: true } }, customer: true } }),
    db.dispatch.findMany({ where: { dcNumber: has }, take, orderBy: { createdAt: "desc" }, include: { customer: true } }),
  ]);
  const all: Suggestion[] = [
    ...orders.map((o) => ({ type: "Customer PO", code: o.customerPo?.poNumber ?? basePo(o.customerRef)!, desc: o.customer.name })),
    ...pos.map((p) => ({ type: "Supplier PO", code: p.poNumber, desc: join(p.supplier.name, p.lines.map((l) => l.item.code).join(", "), p.externalRef) })),
    ...grns.map((g) => ({ type: "GRN", code: g.grnNumber, desc: join(g.po.supplier.name, g.po.poNumber) })),
    ...gates.map((g) => ({ type: "Invoice", code: g.invoiceNumber, desc: join("Supplier invoice", g.po?.supplier.name) })),
    ...items.map((i) => ({ type: i.category === "FG" ? "FG part" : "Item", code: i.code, desc: i.name.startsWith(i.code) ? i.name.slice(i.code.length).trim() : i.name })),
    ...lots.map((l) => ({ type: lotType(l.item.category, !!l.parentLotId), code: l.lotNumber, desc: join(l.item.code, `${num(l.receivedQty)} ${l.item.uom}`) })),
    ...heats.map((l) => ({ type: "Heat lot", code: l.supplierLotNo, desc: join(l.item.code, l.grnLine?.grn.po.supplier.name, "recall check") })),
    ...mrs.map((r) => ({ type: "MR slip", code: r.requestNumber, desc: r.lines.map((l) => l.item.code).join(", ") })),
    ...slips.map((s) => ({ type: "Issue slip", code: s.slipNumber!, desc: `For ${s.requestLine.request.requestNumber}` })),
    ...runs.map((b) => ({ type: "Run", code: b.bookingNumber, desc: join(b.machine.code, `shift ${b.shift}`, b.bom.fgItem.code) })),
    ...reports.map((r) => ({ type: "QC report", code: r.reportNumber!, desc: r.lot.lotNumber })),
    ...boxes.map((b) => ({ type: "Box", code: b.boxCode, desc: join(b.lot.item.code, `${num(b.qty)} parts`, b.customer.name) })),
    ...dcs.map((d) => ({ type: "Dispatch", code: d.dcNumber, desc: d.customer.name })),
  ];
  const seen = new Set<string>(), lower = q.toLowerCase();
  const rank = (s: Suggestion) => { const c = s.code.toLowerCase(); return c === lower ? 0 : c.startsWith(lower) ? 1 : c.includes(lower) ? 2 : 3; };
  const kinds: readonly string[] | null = only ? SEARCH_FOR[only] : null; // before the cut to 10, or a card could show nothing while matches exist
  return all.filter((s) => { if (kinds && !kinds.includes(s.type)) return false; const k = `${s.type}|${s.code}`; return seen.has(k) ? false : (seen.add(k), true); })
    .map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).slice(0, 10).map((x) => x.s);
}

/** One real code of each kind to try. They belong together: the latest shipped box, its run, and what that run was made from. */
export async function exampleCodes(db: Db = defaultDb): Promise<{ type: string; code: string }[]> {
  const load = await db.dispatch.findFirst({ where: { status: "DISPATCHED", boxes: { some: {} } }, orderBy: { dispatchedAt: "desc" }, include: { boxes: { take: 1, orderBy: { boxCode: "asc" }, include: { lot: { include: { item: true } } } } } });
  const box = load?.boxes[0];
  const include = { lotUses: { include: { lot: { include: { item: true, grnLine: { include: { grn: { include: { po: true } } } } } } } }, bom: { include: { fgItem: true } } } as const;
  const run = (box && await db.productionBooking.findFirst({ where: { OR: [{ fgLotId: box.lotId }, { bookingNumber: box.lot.supplierLotNo }] }, include }))
    ?? await db.productionBooking.findFirst({ orderBy: { producedAt: "desc" }, include });
  const raw = run?.lotUses.find((u) => u.lot.grnLine)?.lot, regrind = run?.lotUses.find((u) => u.lot.item.category === "REGRIND")?.lot;
  const [order, mr, fg] = await Promise.all([
    box ? db.demandLine.findFirst({ where: { customerId: load!.customerId, fgItemId: box.lot.itemId, customerRef: { not: null } }, orderBy: { dueDate: "desc" } }) : null,
    run ? db.issueLine.findFirst({ where: { lotId: { in: run.lotUses.map((u) => u.lotId) }, issuedAt: { lte: run.producedAt } }, orderBy: { issuedAt: "desc" }, include: { requestLine: { include: { request: true } } } }) : null,
    box ? null : run?.fgLotId ? db.lot.findUnique({ where: { id: run.fgLotId } }) : null,
  ]);
  const out: [string, string | null | undefined][] = [
    ["Customer PO", basePo(order?.customerRef ?? null)], ["Supplier PO", raw?.grnLine?.grn.po.poNumber], ["GRN", raw?.grnLine?.grn.grnNumber], ["RM item", raw?.item.code], ["RM lot", raw?.lotNumber],
    ["Heat lot", raw?.supplierLotNo], ["Regrind lot", regrind?.lotNumber], ["MR slip", mr?.requestLine.request.requestNumber], ["Run", run?.bookingNumber],
    ["FG lot", box?.lot.lotNumber ?? fg?.lotNumber], ["Box", box?.boxCode], ["Dispatch", load?.dcNumber], ["FG part", run?.bom.fgItem.code],
  ];
  return out.flatMap(([type, code]) => (code ? [{ type, code }] : []));
}
