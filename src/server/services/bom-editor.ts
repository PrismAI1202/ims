import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { ratesOf } from "@/lib/run-time";
import { checkedItems, presetsOf } from "./qc-presets";

// What the BOM and master BOM editors choose from, loaded once for both.

const MATERIALS = ["RM_RESIN", "RM_MASTERBATCH", "REGRIND", "BOP", "PACKAGING"] as const;

/** Equivalent groups with the grades QA approved or is still to decide. */
export async function standInGroups(db: PrismaClient = defaultDb) {
  const groups = await db.equivalentGroup.findMany({
    orderBy: { code: "asc" }, include: { grades: { where: { status: { not: "REJECTED" } }, orderBy: { priority: "asc" }, include: { supplier: { select: { name: true } }, item: { select: { code: true } } } } },
  });
  return groups.map((g) => ({
    id: g.id, name: g.name, itemId: g.itemId,
    grades: g.grades.map((x) => ({ id: x.id, name: x.item ? `${x.item.code} · ${x.gradeName}` : x.gradeName, supplier: x.supplier.name, kind: x.itemId ? "make" as const : "supplier" as const, approved: x.status === "APPROVED" }))
      .sort((a, b) => Number(b.approved) - Number(a.approved)),
  }));
}

/** Parts, materials (with their IQC preset), moulds, suppliers, groups, customers and prices for the BOM editor. */
export async function bomEditorOptions(db: PrismaClient = defaultDb) {
  const [fg, items, moulds, suppliers, groups, customers, prices, checked] = await Promise.all([
    db.item.findMany({ where: { category: "FG", active: true }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
    db.item.findMany({ where: { category: { in: [...MATERIALS] }, active: true }, orderBy: { code: "asc" } }),
    db.mould.findMany({ where: { active: true }, orderBy: { code: "asc" }, include: { runTimes: { include: { machine: { select: { code: true } } } } } }),
    db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    standInGroups(db),
    db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, code: true, name: true } }),
    db.priceMaster.findMany({ select: { itemId: true, supplierId: true } }),
    checkedItems(db),
  ]);
  const presets = await presetsOf(items.map((i) => i.id), db);
  const iqc = (id: string) => { const p = presets.get(id)?.IQC; return p && !p.draft ? p.name : null; };
  return {
    fgItems: fg, suppliers, groups, customers, prices,
    qcOf: Object.fromEntries(checked.filter((i) => i.category === "FG").map((i) => [i.id, i.presets])),
    moulds: moulds.map((m) => ({ id: m.id, code: m.code, name: m.name, cavities: m.cavities, rates: ratesOf(m) })),
    items: items.map((it) => ({ id: it.id, code: it.code, name: it.name, uom: it.uom, category: it.category as string, polymerGrade: it.polymerGrade, maxRegrindPct: it.maxRegrindPct === null ? null : Number(it.maxRegrindPct), iqc: iqc(it.id) })),
  };
}
/** The checks each finished part goes through with their presets, for the BOMs lists, by part. */
export const partQc = async (db: PrismaClient = defaultDb) => Object.fromEntries((await checkedItems(db)).filter((i) => i.category === "FG").map((i) => [i.id, { stages: i.stages, presets: i.presets }]));
