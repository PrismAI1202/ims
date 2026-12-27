import { Prisma, type PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";
import { requestPartsIn } from "./part-requests";
import { checkGrid, demandFromGrid, MAX_WEEKS, normCode, weeksAfterClose, type PoGrid } from "@/lib/customer-po";

type Db = PrismaClient;

// New Customer PO (Planner). A PO is saved as a DRAFT (header + the grid as typed, nothing reaches MRP or the plan) or CONFIRMED:
// then every week with a quantity becomes a FIRM demand line and next month's tentative quantity a FORECAST line, all linked to the
// PO, so MRP, the plan, Orders, the KPIs and dispatch treat them like any other customer demand. Part codes are our item codes;
// a part we don't have, or that has no BOM, keeps the PO a draft until the admin has created the BOM (part-requests.ts).

export interface PoInput {
  id?: string;               // the draft being saved again or confirmed
  customerId: string;
  poNumber: string;
  poDate: string;            // YYYY-MM-DD
  closeDate: string;         // YYYY-MM-DD, the last day anything on the PO is due
  notes?: string;
  grid: PoGrid;
  userId?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Keeps only what a grid may hold, so a draft stored as JSON is always the same shape. */
function cleanGrid(g: PoGrid): PoGrid {
  const n = (x: unknown) => (typeof x === "number" ? x : null);
  const weeks = Math.min(Math.max(Math.trunc(Number(g?.weeks)) || 4, 1), MAX_WEEKS);
  return {
    weeks,
    dueDates: Array.from({ length: weeks }, (_, i) => {
      const d = g?.dueDates?.[i];
      return typeof d === "string" && DAY.test(d) && !Number.isNaN(asDate(d).getTime()) ? d : null;
    }),
    rows: (g?.rows ?? []).slice(0, 500).map((r) => ({
      code: String(r.code ?? "").slice(0, 30), description: String(r.description ?? "").slice(0, 120),
      weeks: Array.from({ length: MAX_WEEKS }, (_, i) => n(r.weeks?.[i])), total: n(r.total), tentative: n(r.tentative),
    })),
  };
}

async function checkHeader(input: PoInput, db: Db | Prisma.TransactionClient) {
  const poNumber = input.poNumber?.trim() ?? "";
  if (!input.customerId) throw new DomainError("Choose the customer.", ["customerId"]);
  if (!poNumber) throw new DomainError("Enter the customer's PO number.", ["poNumber"]);
  if (poNumber.length > 40) throw new DomainError("The PO number is too long (40 characters at most).", ["poNumber"]);
  if (!DAY.test(input.poDate ?? "") || Number.isNaN(asDate(input.poDate).getTime())) throw new DomainError("Give the PO date.", ["poDate"]);
  if (!DAY.test(input.closeDate ?? "") || Number.isNaN(asDate(input.closeDate).getTime())) throw new DomainError("Give the PO close target date.", ["closeDate"]);
  if (input.closeDate < input.poDate) throw new DomainError("The PO close target date can't be before the PO date.", ["closeDate"]);
  const customer = await db.customer.findUnique({ where: { id: input.customerId } });
  if (!customer || !customer.active) throw new DomainError("Choose an active customer.", ["customerId"]);
  const other = await db.customerPo.findFirst({ where: { customerId: input.customerId, poNumber, NOT: input.id ? { id: input.id } : undefined } });
  if (other) throw new DomainError(`${customer.name} already has PO ${poNumber}${other.status === "DRAFT" ? " (a draft)" : ""}.`, ["poNumber"]);
  const legacy = await db.demandLine.count({ where: { customerId: input.customerId, customerRef: poNumber, customerPoId: null } });
  if (legacy) throw new DomainError(`${customer.name} already has an order with PO number ${poNumber}.`, ["poNumber"]);
  if (input.id) {
    const mine = await db.customerPo.findUnique({ where: { id: input.id } });
    if (!mine) throw new DomainError("That draft no longer exists.");
    if (mine.status !== "DRAFT") throw new DomainError("This PO is already confirmed.");
  }
  return { customer, poNumber };
}

const header = (input: PoInput, poNumber: string) => ({
  customerId: input.customerId, poNumber, poDate: asDate(input.poDate), closeDate: asDate(input.closeDate),
  notes: input.notes?.trim().slice(0, 1000) || null,
});

/** Saves (or saves again) a draft. Only the header must be complete; the grid is kept as typed, problems and all. */
export const saveDraftPo = (input: PoInput, db: Db = defaultDb) => saveDraftIn(db, input);

async function saveDraftIn(db: Db | Prisma.TransactionClient, input: PoInput) {
  const { poNumber } = await checkHeader(input, db);
  const data = { ...header(input, poNumber), draft: cleanGrid(input.grid) as unknown as Prisma.InputJsonValue };
  return input.id
    ? db.customerPo.update({ where: { id: input.id }, data })
    : db.customerPo.create({ data: { ...data, createdById: input.userId } });
}

/** Saves the draft and asks the admin for the BOM of every part on it that has none. Returns the codes newly asked for. */
export async function saveDraftAndAsk(input: PoInput & { userName?: string; note?: string }, db: Db = defaultDb) {
  const po = await db.$transaction(async (tx) => {
    const saved = await saveDraftIn(tx, input);
    const asked = await requestPartsIn(tx, { customerPoId: saved.id, parts: cleanGrid(input.grid).rows, note: input.note, userId: input.userId, userName: input.userName });
    return { id: saved.id, poNumber: saved.poNumber, asked };
  });
  return po;
}

/** Confirms a PO: checks the grid like the review screen does and writes its demand lines. */
export async function confirmPo(input: PoInput, db: Db = defaultDb) {
  const grid = cleanGrid(input.grid);
  return db.$transaction(async (tx) => {
    const { poNumber } = await checkHeader(input, tx);
    const codes = [...new Set(grid.rows.map((r) => normCode(r.code)).filter(Boolean))];
    const existing = await tx.item.findMany({ where: { code: { in: codes } }, include: { boms: { select: { id: true } } } });
    const byCode = new Map(existing.map((i) => [i.code, i]));
    for (const i of existing) {
      if (i.category !== "FG") throw new DomainError(`${i.code} is a ${i.category.toLowerCase().replace(/_/g, " ")}, not a finished part.`);
      if (!i.active) throw new DomainError(`${i.code} is deactivated. Turn it back on in Materials first.`);
    }
    const check = checkGrid(grid, new Set(byCode.keys()), new Set(existing.filter((i) => i.boms.length === 0).map((i) => i.code)));
    if (grid.rows.length === 0) throw new DomainError("Add at least one part.");
    const late = weeksAfterClose(grid, input.closeDate);
    if (late.length) throw new DomainError(`Delivery week ${late.join(", ")} is due after the PO close target date. Change its date, or close the PO later.`, ["closeDate"]);
    const bad = check.rows.map((c, i) => ({ c, i })).filter(({ c }) => c.status === "error");
    if (bad.length) throw new DomainError(`${bad.length} row${bad.length === 1 ? " needs" : "s need"} fixing — ${bad.slice(0, 3).map(({ c, i }) => `row ${i + 1}: ${c.message}`).join(" | ")}`);

    if (check.needBom.length) throw new DomainError(`${check.needBom.slice(0, 5).join(", ")} ${check.needBom.length === 1 ? "has" : "have"} no BOM yet. Save the PO as a draft and ask the admin for the BOM; confirm it once the BOM is there.`);

    const po = input.id
      ? await tx.customerPo.update({ where: { id: input.id }, data: { ...header(input, poNumber), status: "CONFIRMED", draft: Prisma.DbNull, confirmedAt: new Date() } })
      : await tx.customerPo.create({ data: { ...header(input, poNumber), status: "CONFIRMED", confirmedAt: new Date(), createdById: input.userId } });

    const lines = demandFromGrid(grid, input.closeDate);
    await tx.demandLine.createMany({
      data: lines.map((l) => ({
        customerId: input.customerId, fgItemId: byCode.get(l.code)!.id, dueDate: asDate(l.dueDate), qty: l.qty, type: l.type,
        customerRef: poNumber, customerPoId: po.id,
      })),
    });
    return { id: po.id, poNumber, lines: lines.length };
  });
}

/** Throws a draft away. A confirmed PO is not deleted here. */
export async function deleteDraftPo(id: string, db: Db = defaultDb) {
  const po = await db.customerPo.findUnique({ where: { id } });
  if (!po) throw new DomainError("That draft no longer exists.");
  if (po.status !== "DRAFT") throw new DomainError("Only a draft can be deleted.");
  await db.customerPo.delete({ where: { id } });
}

/** What the New Customer PO page needs: customers, our finished parts (code, name, and whether it has a BOM) and requests for BOMs. */
export async function poFormData(db: Db = defaultDb) {
  const [customers, parts, requests] = await Promise.all([
    db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true } }),
    db.item.findMany({ where: { category: "FG", active: true }, orderBy: { code: "asc" }, select: { code: true, name: true, boms: { select: { id: true } } } }),
    db.partRequest.findMany({ where: { status: { in: ["PENDING", "REJECTED"] } }, orderBy: { createdAt: "asc" }, select: { code: true, status: true, reason: true } }),
  ]);
  return {
    customers, parts: parts.map((p) => ({ code: p.code, name: p.name, bom: p.boms.length > 0 })),
    requests: Object.fromEntries(requests.map((r) => [r.code, { status: r.status as "PENDING" | "REJECTED", reason: r.reason }])), // the newest wins
  };
}

export interface DraftRow {
  id: string; poNumber: string; customer: string; savedAt: Date; parts: number;
  waiting: string[];                              // parts the admin still has to give a BOM
  rejected: { code: string; reason: string }[];   // parts the admin said no to
  ready: boolean;                                 // nothing left to fix or wait for: it can be confirmed
  asked: boolean;                                 // it had to wait for a BOM at some point
}

/** Every draft customer PO, last saved first, with what it is waiting for. */
export async function draftPos(db: Db = defaultDb): Promise<DraftRow[]> {
  const drafts = await db.customerPo.findMany({ where: { status: "DRAFT" }, orderBy: { updatedAt: "desc" }, include: { customer: { select: { name: true } }, partRequests: { select: { id: true } } } });
  if (drafts.length === 0) return [];
  const grids = drafts.map((d) => cleanGrid(d.draft as unknown as PoGrid));
  const codes = [...new Set(grids.flatMap((g) => g.rows.map((r) => normCode(r.code))))];
  const [items, requests] = await Promise.all([
    db.item.findMany({ where: { code: { in: codes }, category: "FG", active: true }, select: { code: true, boms: { select: { id: true } } } }),
    db.partRequest.findMany({ where: { code: { in: codes } }, orderBy: { createdAt: "asc" } }),
  ]);
  const known = new Set(items.map((i) => i.code)), noBom = new Set(items.filter((i) => i.boms.length === 0).map((i) => i.code));
  const last = new Map(requests.map((r) => [r.code, r]));
  return drafts.map((d, i) => {
    const check = checkGrid(grids[i], known, noBom);
    const of = (status: string) => check.needBom.filter((c) => last.get(c)?.status === status);
    return {
      id: d.id, poNumber: d.poNumber, customer: d.customer.name, savedAt: d.updatedAt, parts: grids[i].rows.length,
      waiting: of("PENDING"), rejected: of("REJECTED").map((code) => ({ code, reason: last.get(code)!.reason ?? "" })),
      ready: check.blocking === 0 && weeksAfterClose(grids[i], d.closeDate.toISOString().slice(0, 10)).length === 0, asked: d.partRequests.length > 0,
    };
  });
}

/** A draft as the editor opens it. */
export async function draftPo(id: string, db: Db = defaultDb) {
  const d = await db.customerPo.findUnique({ where: { id } });
  if (!d || d.status !== "DRAFT") return null;
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  return {
    id: d.id, customerId: d.customerId, poNumber: d.poNumber, poDate: iso(d.poDate), closeDate: iso(d.closeDate), notes: d.notes ?? "",
    grid: cleanGrid(d.draft as unknown as PoGrid),
  };
}

/** What an amendment did to one part. `was` and `now` are prices, null for a reader who may not see them, and where there is none. */
export interface PoAmendmentRow { id: string; number: number; reason: string; by: string | null; at: number; changes: { code: string; name: string; what: "added" | "removed" | "price"; was: number | null; now: number | null }[] }

/** The customer's amendments to a PO, newest first. `poKey` is the PO's id; older orders without one have none. */
export async function poAmendments(poKey: string, prices: boolean, db: Db = defaultDb): Promise<PoAmendmentRow[]> {
  const rows = await db.customerPoAmendment.findMany({ where: { customerPoId: poKey }, orderBy: { number: "desc" } });
  return rows.map((r) => ({
    id: r.id, number: r.number, reason: r.reason, by: r.createdBy, at: r.createdAt.getTime(),
    changes: (r.changes as unknown as { code: string; name: string; was: number | null; now: number | null }[]).map((c) => ({
      code: c.code, name: c.name, what: c.was === null ? "added" as const : c.now === null ? "removed" as const : "price" as const, was: prices ? c.was : null, now: prices ? c.now : null,
    })),
  }));
}
