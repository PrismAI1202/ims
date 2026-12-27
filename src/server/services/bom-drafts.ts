import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";
import { partRequests } from "./part-requests";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

// BOMs saved before they are finished. A draft is what the editor had, kept as typed (`data`), for a part (a moulding BOM) or an
// assembly (a master BOM). Nothing plans, issues or books from a draft; saving the real BOM for that part removes it.

export type DraftKind = "PART" | "MASTER";
export interface DraftInput { id?: string; kind: DraftKind; fgItemId?: string | null; code: string; name: string; data: Prisma.InputJsonValue; note?: string | null; createdBy?: string | null }

/** Saves a draft: the one given by id, else the one already kept for this part and kind, else a new one. */
export async function saveBomDraftIn(tx: Db | Tx, input: DraftInput) {
  const code = input.code.trim(), name = input.name.trim();
  if (!code && !name) throw new DomainError("Choose the part first, or give it a code and a name.", ["fgItemId"]);
  const same = input.id ? await tx.bomDraft.findUnique({ where: { id: input.id } })
    : input.fgItemId ? await tx.bomDraft.findFirst({ where: { kind: input.kind, fgItemId: input.fgItemId } }) : null;
  const data = { kind: input.kind, fgItemId: input.fgItemId ?? null, code: code || name, name: name || code, data: input.data, ...(input.note !== undefined && { note: input.note }) };
  return same ? tx.bomDraft.update({ where: { id: same.id }, data }) : tx.bomDraft.create({ data: { ...data, createdBy: input.createdBy ?? null } });
}
export const saveBomDraft = (input: DraftInput, db: Db = defaultDb) => saveBomDraftIn(db, input);

/** Drafts to finish, newest first. */
export async function bomDrafts(db: Db = defaultDb) {
  const rows = await db.bomDraft.findMany({ orderBy: { updatedAt: "desc" } });
  return rows.map((d) => ({ id: d.id, kind: d.kind as DraftKind, fgItemId: d.fgItemId, code: d.code, name: d.name, note: d.note, by: d.createdBy, updatedAt: d.updatedAt, requestId: requestOf(d.data) }));
}
/** The planner's request a draft was started from. */
const requestOf = (data: Prisma.JsonValue) => { const id = data && typeof data === "object" && !Array.isArray(data) ? data.requestId : null; return typeof id === "string" ? id : null; };

/** BOMs still to be made: drafts to finish, and what the planner asked for. A request with a draft (`draftId`) is that draft, so it counts once. */
export async function bomsToFinish(db: Db = defaultDb) {
  const [drafts, asked] = await Promise.all([bomDrafts(db), partRequests(db)]);
  const requests = asked.map((r) => ({ ...r, draftId: drafts.find((d) => d.requestId === r.id)?.id ?? null }));
  return { drafts, requests, count: drafts.length + requests.filter((r) => !r.draftId).length };
}

export const bomDraft = (id: string, db: Db = defaultDb) => db.bomDraft.findUnique({ where: { id } });

export async function removeBomDraft(id: string, db: Db = defaultDb) {
  const done = await db.bomDraft.deleteMany({ where: { id } });
  if (done.count === 0) throw new DomainError("That draft is gone already.");
}

/** Called when the real BOM is saved: the part's drafts of that kind are finished. */
export const finishDrafts = (tx: Db | Tx, kind: DraftKind, fgItemId: string) => tx.bomDraft.deleteMany({ where: { kind, fgItemId } });
