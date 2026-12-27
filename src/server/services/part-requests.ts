import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";
import { createItemIn } from "./masters";
import { saveBomIn, type SaveBomInput } from "./production";
import { normCode } from "@/lib/customer-po";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

// Products a customer PO needs that can't be planned yet. The Planner can't make a BOM, so they ask; the admin creates the product and
// its BOM from the request (which closes it, see saveBomIn) or says no with a reason. The PO waits as a draft meanwhile.

export interface AskInput { customerPoId?: string; parts: { code: string; description: string }[]; note?: string; userId?: string; userName?: string }

/** Asks for the BOM of every part listed that has none. A part someone already asked for isn't asked for twice. */
export async function requestPartsIn(tx: Tx, input: AskInput): Promise<string[]> {
  const wanted = new Map(input.parts.map((p) => [normCode(p.code), p.description.trim()]));
  wanted.delete("");
  const codes = [...wanted.keys()];
  const [items, open] = await Promise.all([
    tx.item.findMany({ where: { code: { in: codes } }, include: { boms: { select: { id: true } } } }),
    tx.partRequest.findMany({ where: { code: { in: codes }, status: "PENDING" }, select: { code: true } }),
  ]);
  const byCode = new Map(items.map((i) => [i.code, i])), asked = new Set(open.map((r) => r.code));
  const need = codes.filter((c) => !byCode.get(c)?.boms.length);
  for (const code of codes) {
    const item = byCode.get(code);
    if (item && item.category !== "FG") throw new DomainError(`${code} is a ${item.category.toLowerCase().replace(/_/g, " ")}, not a finished part.`);
    if (item && !item.active) throw new DomainError(`${code} is deactivated. Ask the admin to turn it back on in Materials.`);
    if (!item && !wanted.get(code)) throw new DomainError(`Give the part name of ${code}, so the admin knows what it is.`);
  }
  if (need.length === 0) throw new DomainError("Every part on this PO has a BOM already. There is nothing to ask for.");
  const fresh = need.filter((c) => !asked.has(c));
  await tx.partRequest.createMany({
    data: fresh.map((code) => ({
      code, name: byCode.get(code)?.name ?? wanted.get(code)!, note: input.note?.trim().slice(0, 500) || null,
      customerPoId: input.customerPoId, requestedById: input.userId, requestedBy: input.userName,
    })),
  });
  return fresh;
}

const withPo = { customerPo: { select: { poNumber: true, customer: { select: { name: true } } } } } as const;
/** What is waiting for the admin, oldest first. */
export const partRequests = (db: Db = defaultDb) => db.partRequest.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, include: withPo });

/** One request that is still open, with the item when we already have it (then only the BOM is missing). */
export async function openPartRequest(id: string, db: Db = defaultDb) {
  const r = await db.partRequest.findUnique({ where: { id }, include: withPo });
  if (!r || r.status !== "PENDING") return null;
  return { ...r, item: await db.item.findUnique({ where: { code: r.code }, select: { id: true, name: true } }) };
}

/** Creates the product when we don't have it, and its BOM. Saving the BOM closes the request. */
export async function makeRequestedPart(input: { requestId: string; name?: string; userName?: string } & Omit<SaveBomInput, "fgItemId">, db: Db = defaultDb) {
  const { requestId, name, userName, ...bom } = input;
  return db.$transaction(async (tx) => {
    const r = await tx.partRequest.findUnique({ where: { id: requestId } });
    if (!r) throw new DomainError("That request no longer exists.");
    if (r.status !== "PENDING") throw new DomainError(r.status === "DONE" ? `${r.code} has its BOM already.` : `The request for ${r.code} was turned down.`);
    const item = await tx.item.findUnique({ where: { code: r.code } })
      ?? await createItemIn(tx, { code: r.code, name: name?.trim() || r.name, category: "FG", uom: "NOS", minStock: 0, reorderPoint: 0, maxStock: 0 }, null, "Added with the BOM the planner asked for");
    const saved = await saveBomIn(tx, { ...bom, fgItemId: item.id });
    await tx.partRequest.updateMany({ where: { code: r.code, status: "DONE", decidedBy: null }, data: { decidedBy: userName } });
    return { code: r.code, bomId: saved.id };
  });
}

export async function rejectPartRequest(id: string, reason: string, userName: string, db: Db = defaultDb) {
  const why = reason.trim();
  if (!why) throw new DomainError("Give a reason, so the planner knows what to do.", ["reason"]);
  const done = await db.partRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "REJECTED", reason: why.slice(0, 500), decidedAt: new Date(), decidedBy: userName } });
  if (done.count === 0) throw new DomainError("That request was already dealt with.");
  return db.partRequest.findUniqueOrThrow({ where: { id } });
}
