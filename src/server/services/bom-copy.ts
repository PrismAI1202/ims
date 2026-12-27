import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { bomForEditor } from "./bom-view";
import { saveBomDraftIn } from "./bom-drafts";
import { DomainError } from "./inventory";
import { partByCode } from "./master-bom";

// Duplicating a BOM for variants of a part (another colour, a customer's own marking): the BOM is copied, as a draft, to each of the
// other finished parts, for someone to change what differs (the masterbatch, an insert, the packing) and save it as that part's BOM.
// Nothing plans or issues from a draft until it is saved.

type Db = PrismaClient;

/** Why a part can't take a copied BOM, or null: it has a BOM, is an assembly, or already has a draft waiting. */
export async function bomBlockedFor(tx: Db | Prisma.TransactionClient, fgItemId: string, code: string): Promise<string | null> {
  const [bom, master, draft] = await Promise.all([
    tx.bom.findUnique({ where: { fgItemId }, select: { id: true } }),
    tx.masterBom.findUnique({ where: { fgItemId }, select: { id: true } }),
    tx.bomDraft.findFirst({ where: { kind: "PART", fgItemId }, select: { id: true } }),
  ]);
  return bom ? `${code} has a BOM already. Open it to change it.`
    : master ? `${code} is an assembly (master BOM), so it has no moulding BOM.`
    : draft ? `${code} has a draft BOM waiting. Finish or remove that draft first.` : null;
}

export type CopyTarget = { fgItemId: string } | { code: string; name: string };
export interface DuplicateInput { fromFgItemId: string; to: CopyTarget[]; userName?: string | null }

/** Copies the BOM of `fromFgItemId` into a draft for each target part, all or none. New parts (code and name) become FG items. */
export async function duplicateBom(input: DuplicateInput, db: Db = defaultDb) {
  const source = await bomForEditor(input.fromFgItemId, db);
  if (!source) throw new DomainError("That part has no saved BOM to copy.");
  const from = await db.item.findUniqueOrThrow({ where: { id: input.fromFgItemId }, select: { code: true } });
  if (input.to.length === 0) throw new DomainError("Pick the parts to copy it to, or add a new part.", ["toItemId", "newCode"]);
  // The BOM as the editor opens it, without its own id and part: those are the target's.
  const recipe: Record<string, unknown> = { ...source };
  delete recipe.id; delete recipe.fgItemId;

  return db.$transaction(async (tx) => {
    const done: { draftId: string; code: string }[] = [];
    const seen = new Set<string>([input.fromFgItemId]);
    for (const t of input.to) {
      const part = "fgItemId" in t ? await tx.item.findUnique({ where: { id: t.fgItemId } }) : await partByCode(tx, t.code, t.name, ["newCode"], `Added as a copy of the BOM of ${from.code}`);
      if (!part || part.category !== "FG" || !part.active) throw new DomainError("Copy only to finished parts in use.", ["toItemId"]);
      if (seen.has(part.id)) throw new DomainError(part.id === input.fromFgItemId ? `${part.code} is the part being copied.` : `${part.code} is listed twice.`, ["toItemId", "newCode"]);
      seen.add(part.id);
      const why = await bomBlockedFor(tx, part.id, part.code);
      if (why) throw new DomainError(why, ["toItemId", "newCode"]);
      const draft = await saveBomDraftIn(tx, {
        kind: "PART", fgItemId: part.id, code: part.code, name: part.name, data: { ...recipe, fgItemId: part.id } as Prisma.InputJsonValue,
        note: `Copy of ${from.code}`, createdBy: input.userName ?? null,
      });
      done.push({ draftId: draft.id, code: part.code });
    }
    return done;
  });
}
