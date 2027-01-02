import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { checkProblems, cleanChecks, inOrder, type DefaultCheck, type PresetStage } from "@/lib/qc-presets";
import { DomainError } from "./inventory";

// The default checks: what a check's name is picked from while a preset is made (Materials, Default checks). A preset copies the check,
// so changing one here leaves the presets that have it as they are, and a name typed in a preset isn't added here.

export async function listDefaultChecks(db: PrismaClient | Prisma.TransactionClient = defaultDb): Promise<DefaultCheck[]> {
  const rows = await db.qcDefaultCheck.findMany({ orderBy: [{ seq: "asc" }, { label: "asc" }] });
  return rows.map((r) => ({ id: r.id, label: r.label, stages: inOrder(r.stages), check: { ...cleanChecks([r.check])[0], label: r.label } }));
}

export async function saveDefaultCheck(input: { id?: string; label: string; stages: PresetStage[]; check: unknown; userId?: string }, db: PrismaClient = defaultDb) {
  const label = input.label.trim().slice(0, 80), stages = inOrder(input.stages), check = { ...cleanChecks([input.check])[0], label };
  if (!label) throw new DomainError("Give the check a name.", ["label"]);
  if (!stages.length) throw new DomainError("Choose when the check is done.");
  const wrong = checkProblems(check, `“${label}”`);
  if (wrong.length) throw new DomainError(wrong.join(" "));
  return db.$transaction(async (tx) => {
    const same = await tx.qcDefaultCheck.findFirst({ where: { label: { equals: label, mode: "insensitive" }, ...(input.id && { id: { not: input.id } }) } });
    if (same) throw new DomainError(`There is already a default check called ${same.label}.`, ["label"]);
    const data = { label, stages, check: { ...check }, updatedBy: input.userId ?? null };
    if (!input.id) return tx.qcDefaultCheck.create({ data: { ...data, seq: ((await tx.qcDefaultCheck.aggregate({ _max: { seq: true } }))._max.seq ?? 0) + 1 } });
    if (!(await tx.qcDefaultCheck.findUnique({ where: { id: input.id } }))) throw new DomainError("This check was removed by someone else.");
    return tx.qcDefaultCheck.update({ where: { id: input.id }, data });
  });
}

export async function removeDefaultCheck(id: string, db: PrismaClient = defaultDb) {
  const c = await db.qcDefaultCheck.findUnique({ where: { id } });
  if (!c) throw new DomainError("This check was already removed.");
  await db.qcDefaultCheck.delete({ where: { id } });
  return c.label;
}
