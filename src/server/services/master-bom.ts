import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";
import { createItemIn } from "./masters";
import { finishDrafts, saveBomDraftIn } from "./bom-drafts";
import { bomTitle, shortName } from "./bom-view";
import { standInGroups } from "./bom-editor";
import { checkedItems } from "./qc-presets";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

// Master BOMs: an assembly (a finished part) made from other finished parts, each moulded on its own BOM, plus inserts and packing
// for the assembly. A part named here that isn't in the system yet is created, with an empty BOM draft, so the BOMs list shows it
// is still to be finished.

const MATERIAL = ["BOP", "PACKAGING"] as const;

export interface MasterLineInput { itemId: string; qty: number; supplierId?: string | null }
/** A component that isn't a part yet: it is created as a finished part with a BOM draft to finish. */
export interface NewPartInput { code: string; name: string; qty: number }
export interface MasterAltInput { forItemId: string; gradeId: string; maxPct: number | null }
export interface SaveMasterInput {
  fgItemId?: string; // the assembly; or `newAssembly` to create it
  newAssembly?: { code: string; name: string };
  model?: string | null; defaultQty?: number | null; customerIds?: string[];
  lines: MasterLineInput[]; newParts?: NewPartInput[];
  /** Approved grades that may stand in for the assembly's own inserts and packing, up to a % of each (null: all of it). Left out: kept as they are. */
  alternates?: MasterAltInput[];
  userName?: string;
}

const fail = (msg: string, fields?: string[]) => { throw new DomainError(msg, fields); };

export async function saveMasterBomIn(tx: Tx, input: SaveMasterInput) {
  if (input.defaultQty !== undefined && input.defaultQty !== null && !(Number.isInteger(input.defaultQty) && input.defaultQty > 0 && input.defaultQty <= 1e8)) fail("Parts to make must be a whole number above 0.", ["defaultQty"]);
  const fg = input.newAssembly
    ? await partByCode(tx, input.newAssembly.code, input.newAssembly.name, ["newCode"], "Added as a new assembly")
    : input.fgItemId ? await tx.item.findUnique({ where: { id: input.fgItemId } }) : null;
  if (!fg || fg.category !== "FG") return fail("Choose the assembly: a finished part, or a new one.", ["fgItemId"]);
  if (await tx.bom.findUnique({ where: { fgItemId: fg.id } })) fail(`${fg.code} has a moulding BOM, so it can't be an assembly as well. Pick another part or make a new one.`, ["fgItemId"]);

  // Parts named here that aren't in the system yet: create them, each with an empty draft BOM to finish.
  const lines: MasterLineInput[] = [...input.lines];
  for (const p of input.newParts ?? []) {
    if (!p.code.trim() || !p.name.trim()) fail("Give each new part a code and a name.", ["newPartCode"]);
    const part = await partByCode(tx, p.code, p.name, ["newPartCode"], "Added as a part of an assembly");
    lines.push({ itemId: part.id, qty: p.qty });
    if (!(await tx.bom.findUnique({ where: { fgItemId: part.id } })) && !(await tx.bomDraft.findFirst({ where: { kind: "PART", fgItemId: part.id } }))) {
      await saveBomDraftIn(tx, { kind: "PART", fgItemId: part.id, code: part.code, name: part.name, data: { fgItemId: part.id, lines: [] }, note: `Part of assembly ${fg.code}`, createdBy: input.userName });
    }
  }

  if (!lines.length) fail("Add the parts that go into the assembly.");
  const ids = lines.map((l) => l.itemId);
  if (new Set(ids).size !== ids.length) fail("A part or material is listed twice. Put it on one row with the total quantity.");
  const items = await tx.item.findMany({ where: { id: { in: ids } }, include: { masterBom: { select: { id: true } } } });
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const l of lines) {
    const it = byId.get(l.itemId);
    if (!it) return fail("A component isn't in the item master.");
    if (!(l.qty > 0)) fail(`Give a quantity above 0 for ${it.code}.`, ["qty"]);
    if (it.id === fg.id) fail("An assembly can't be one of its own parts.");
    if (it.category === "FG" && it.masterBom) fail(`${it.code} is an assembly itself. List its parts here instead.`);
    if (it.category !== "FG" && !(MATERIAL as readonly string[]).includes(it.category)) fail(`${it.code} can't go into an assembly: use finished parts, inserts and packing.`);
  }
  if (!lines.some((l) => byId.get(l.itemId)!.category === "FG")) fail("An assembly needs at least one finished part.");
  const supplierIds = [...new Set(lines.flatMap((l) => (l.supplierId ? [l.supplierId] : [])))];
  if (supplierIds.length && (await tx.supplier.count({ where: { id: { in: supplierIds }, active: true } })) !== supplierIds.length) fail("A material's supplier isn't an active supplier.", ["supplierId"]);
  const customerIds = input.customerIds && [...new Set(input.customerIds.filter(Boolean))];
  if (customerIds?.length && (await tx.customer.count({ where: { id: { in: customerIds } } })) !== customerIds.length) fail("One of the customers doesn't exist.");

  const existing = await tx.masterBom.findUnique({ where: { fgItemId: fg.id }, include: { alternates: true } });
  const own = new Set(lines.filter((l) => byId.get(l.itemId)!.category !== "FG").map((l) => l.itemId));
  // Given ones are checked; kept ones of a material taken off the assembly are dropped.
  const alternates: MasterAltInput[] = input.alternates ? await checkedAlternates(tx, input.alternates, own)
    : (existing?.alternates ?? []).filter((a) => own.has(a.forItemId)).map((a) => ({ forItemId: a.forItemId, gradeId: a.gradeId, maxPct: a.maxPct === null ? null : Number(a.maxPct) }));

  const data = {
    alternates: { create: alternates },
    model: input.model?.trim() || null, defaultQty: input.defaultQty ?? null,
    lines: { create: lines.map((l) => ({ itemId: l.itemId, qty: l.qty, supplierId: byId.get(l.itemId)!.category === "FG" ? null : l.supplierId || null })) },
    ...(customerIds && { customers: { create: customerIds.map((customerId) => ({ customerId })) } }),
  };
  await finishDrafts(tx, "MASTER", fg.id);
  if (existing) {
    await tx.masterBomLine.deleteMany({ where: { masterBomId: existing.id } });
    await tx.masterBomAlternate.deleteMany({ where: { masterBomId: existing.id } });
    if (customerIds) await tx.masterBomCustomer.deleteMany({ where: { masterBomId: existing.id } });
    return tx.masterBom.update({ where: { id: existing.id }, data, include: { lines: true } });
  }
  return tx.masterBom.create({ data: { fgItemId: fg.id, ...data }, include: { lines: true } });
}

/** Each stand-in is a grade QA approved for one of the assembly's own materials; one limit per material. */
async function checkedAlternates(tx: Tx, alts: MasterAltInput[], own: Set<string>): Promise<MasterAltInput[]> {
  const grades = new Map((await tx.equivalentGrade.findMany({ where: { id: { in: alts.map((a) => a.gradeId) } }, include: { group: { select: { itemId: true } } } })).map((g) => [g.id, g]));
  for (const a of alts) {
    const g = grades.get(a.gradeId);
    if (!own.has(a.forItemId) || g?.group.itemId !== a.forItemId) fail("A stand-in is for a material that isn't in this assembly.");
    if (g!.status !== "APPROVED") fail(`${g!.gradeName} isn't approved by QA yet, so it can't be allowed here.`);
    if (a.maxPct !== null && !(a.maxPct > 0 && a.maxPct <= 100)) fail("A stand-in may replace above 0% and up to 100% of its material.", [`altPct_${a.forItemId}`]);
  }
  return [...new Map(alts.map((a) => [a.gradeId, a])).values()];
}

export const saveMasterBom = (input: SaveMasterInput, db: Db = defaultDb) => db.$transaction((tx) => saveMasterBomIn(tx, input));

/** The finished part with this code, or a new one with this name. */
/** A finished part by its code: the one in the item master, else a new FG item with that code and name. */
/** `from`: where a new part comes from, for the admin's list of items to complete (its stock levels). */
export async function partByCode(tx: Tx, rawCode: string, rawName: string, fields: string[], from = "Added from a BOM") {
  const code = rawCode.trim().toUpperCase(), name = rawName.trim();
  if (!code || !name) fail("Give the new part a code and a name.", fields);
  const found = await tx.item.findUnique({ where: { code } });
  if (found) {
    if (found.category !== "FG") fail(`${code} is already in the item master, and it isn't a finished part.`, fields);
    return found;
  }
  return createItemIn(tx, { code, name, category: "FG", uom: "NOS", minStock: 0, reorderPoint: 0, maxStock: 0 }, null, from);
}

export type PartState = { bomId: string } | { draftId: string } | null;
export interface MasterRow {
  id: string; fgItemId: string; code: string; name: string; title: string; model: string | null; defaultQty: number;
  customers: { id: string; name: string }[];
  parts: { itemId: string; code: string; name: string; qty: number; state: PartState }[];
  materials: { itemId: string; code: string; name: string; category: string; uom: string; qty: number; supplier: string | null; supplierId: string | null; packSize: number | null }[];
  /** Approved grades allowed for its own materials, up to a % of each (null: all of it). */
  alternates: { forItemId: string; forCode: string; gradeId: string; name: string; supplier: string; approved: boolean; maxPct: number | null }[];
}

/** Every master BOM with its parts (and whether each has a BOM, a draft or nothing yet) and its own materials. */
export async function masterBomRows(db: Db = defaultDb, where: Prisma.MasterBomWhereInput = {}): Promise<MasterRow[]> {
  const rows = await db.masterBom.findMany({
    where, include: {
      alternates: { include: { grade: { include: { supplier: { select: { name: true } } } } } },
      fgItem: { select: { code: true, name: true } }, customers: { include: { customer: { select: { id: true, name: true } } } },
      lines: { include: { item: { include: { boms: { select: { id: true } }, bomDrafts: { where: { kind: "PART" }, select: { id: true } } } }, supplier: { select: { name: true } } } },
    },
  });
  return rows.map((m) => ({
    id: m.id, fgItemId: m.fgItemId, code: m.fgItem.code, name: m.fgItem.name, title: bomTitle(m.model, m.fgItem), model: m.model, defaultQty: m.defaultQty ?? 1000,
    customers: m.customers.map((c) => c.customer).sort((a, b) => a.name.localeCompare(b.name)),
    parts: m.lines.filter((l) => l.item.category === "FG").map((l) => ({
      itemId: l.itemId, code: l.item.code, name: l.item.name, qty: Number(l.qty),
      state: l.item.boms[0] ? { bomId: l.item.boms[0].id } : l.item.bomDrafts[0] ? { draftId: l.item.bomDrafts[0].id } : null,
    })).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true })),
    materials: m.lines.filter((l) => l.item.category !== "FG").map((l) => ({
      itemId: l.itemId, code: l.item.code, name: l.item.name, category: l.item.category, uom: l.item.uom, qty: Number(l.qty), supplier: l.supplier?.name ?? null, supplierId: l.supplierId,
      packSize: l.item.packSize === null ? null : Number(l.item.packSize),
    })),
    alternates: m.alternates.map((a) => ({
      forItemId: a.forItemId, forCode: m.lines.find((l) => l.itemId === a.forItemId)?.item.code ?? "", gradeId: a.gradeId, name: a.grade.gradeName, supplier: a.grade.supplier.name, approved: a.grade.status === "APPROVED",
      maxPct: a.maxPct === null ? null : Number(a.maxPct),
    })),
  })).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
}

/** Usable stock (passed QC) of these items wherever it is held: finished parts in WIP, assembly or FG, materials in the stores. */
export async function usableStock(itemIds: string[], db: Db = defaultDb) {
  const rows = await db.stockBalance.findMany({
    where: { qty: { gt: 0 }, lot: { itemId: { in: itemIds }, qcStatus: { in: ["APPROVED", "DEVIATED"] } } },
    select: { qty: true, lot: { select: { itemId: true } } },
  });
  const out: Record<string, number> = Object.fromEntries(itemIds.map((id) => [id, 0]));
  for (const r of rows) out[r.lot.itemId] += Number(r.qty);
  return out;
}

/** What the master editor chooses from: assemblies are finished parts with no moulding BOM; parts are any finished part that is not an assembly. */
export async function masterFormOptions(db: Db = defaultDb) {
  const [fg, materials, suppliers, customers, prices, groups, checked] = await Promise.all([
    db.item.findMany({ where: { category: "FG", active: true }, orderBy: { code: "asc" }, select: {
      id: true, code: true, name: true, masterBom: { select: { id: true } }, bomDrafts: { where: { kind: "PART" }, select: { id: true } },
      boms: { select: { id: true, lines: { where: { pct: { not: null } }, orderBy: { pct: "desc" }, select: { pct: true, item: { select: { code: true, name: true } } } } } },
    } }),
    db.item.findMany({ where: { category: { in: ["BOP", "PACKAGING"] }, active: true }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, category: true, uom: true } }),
    db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, code: true, name: true } }),
    db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, code: true, name: true } }),
    db.priceMaster.findMany({ select: { itemId: true, supplierId: true } }),
    standInGroups(db), checkedItems(db),
  ]);
  const presets = new Map(checked.map((i) => [i.id, i.presets])), named = (p?: { name: string; draft: boolean }) => (p && !p.draft ? p.name : null);
  return {
    assemblies: fg.filter((i) => i.boms.length === 0).map(({ id, code, name }) => ({ id, code, name })),
    parts: fg.filter((i) => !i.masterBom).map((i) => ({
      id: i.id, code: i.code, name: i.name, state: i.boms.length ? "bom" as const : i.bomDrafts.length ? "draft" as const : "none" as const,
      bomId: i.boms[0]?.id ?? null, blend: i.boms[0]?.lines.map((l) => `${shortName(l.item)} ${Number(l.pct)}%`).join(" · ") ?? "", firstQc: named(presets.get(i.id)?.FIRST_QC),
    })),
    materials: materials.map((m) => ({ ...m, category: m.category as string, iqc: named(presets.get(m.id)?.IQC) })), suppliers, customers, prices, groups,
    qcOf: Object.fromEntries(checked.filter((i) => i.category === "FG").map((i) => [i.id, i.presets])),
  };
}
