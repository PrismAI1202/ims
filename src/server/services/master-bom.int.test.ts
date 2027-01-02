import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { saveBom } from "./production";
import { masterBomRows, saveMasterBom } from "./master-bom";
import { bomDrafts, saveBomDraft } from "./bom-drafts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["BomDraft", "MasterBomLine", "MasterBom", "BomLine", "BomAlternate", "Bom", "PartRequest", "EquivalentGrade", "EquivalentGroup", "Supplier", "Mould", "Item"]) {
    await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  }
  const mk = async (code: string, category: string, extra: Record<string, unknown> = {}) => (await db.item.create({ data: { code, name: `${code} name`, category: category as never, ...extra } })).id;
  const mould = await db.mould.create({ data: { code: "M-1", name: "Housing", cavities: 1 } });
  ids = { mould: mould.id, housing: await mk("HOUSING", "FG"), cover: await mk("COVER", "FG"), assy: await mk("ASSY", "FG"), pp: await mk("RM-PP", "RM_RESIN", { polymerGrade: "PP" }), screw: await mk("SCREW", "BOP", { uom: "NOS" }) };
  await saveBom({ fgItemId: ids.housing, mouldId: ids.mould, partWeightG: 50, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }] }, db);
});

describe("master BOMs", () => {
  it("combines parts into an assembly, and names a new part with a draft BOM to finish", async () => {
    const m = await saveMasterBom({
      fgItemId: ids.assy, model: "Sierra", defaultQty: 500,
      lines: [{ itemId: ids.housing, qty: 1 }, { itemId: ids.cover, qty: 2 }, { itemId: ids.screw, qty: 4 }],
      newParts: [{ code: "clip-9", name: "Clip", qty: 1 }], userName: "Asha",
    }, db);
    expect(m.lines).toHaveLength(4);
    const [row] = await masterBomRows(db);
    expect(row.parts.map((p) => [p.code, p.qty, p.state === null ? "none" : "bomId" in p.state ? "bom" : "draft"])).toEqual([["CLIP-9", 1, "draft"], ["COVER", 2, "none"], ["HOUSING", 1, "bom"]]);
    expect(row.materials.map((x) => [x.code, x.qty])).toEqual([["SCREW", 4]]);
    expect((await bomDrafts(db)).map((d) => [d.kind, d.code, d.note])).toEqual([["PART", "CLIP-9", "Part of assembly ASSY"]]);
    // Finishing the new part's BOM clears its draft.
    const clip = await db.item.findUniqueOrThrow({ where: { code: "CLIP-9" } });
    await saveBom({ fgItemId: clip.id, mouldId: ids.mould, partWeightG: 5, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }] }, db);
    expect(await bomDrafts(db)).toEqual([]);
  });

  it("keeps which stand-ins may replace its inserts, and how much", async () => {
    const sup = await db.supplier.create({ data: { code: "S2", name: "Screws Ltd" } }), group = await db.equivalentGroup.create({ data: { code: "EQ-1", name: "Screw", itemId: ids.screw, spec: "" } });
    const grade = await db.equivalentGrade.create({ data: { groupId: group.id, gradeName: "Screw B", supplierId: sup.id, priority: 10 } });
    const base = { fgItemId: ids.assy, lines: [{ itemId: ids.housing, qty: 1 }, { itemId: ids.screw, qty: 4 }] }, alternates = [{ forItemId: ids.screw, gradeId: grade.id, maxPct: 50 }];
    await expect(saveMasterBom({ ...base, alternates }, db)).rejects.toThrow(/isn't approved by QA/);
    await db.equivalentGrade.update({ where: { id: grade.id }, data: { status: "APPROVED" } });
    await expect(saveMasterBom({ ...base, alternates: [{ ...alternates[0], maxPct: 120 }] }, db)).rejects.toThrow(/up to 100%/);
    await saveMasterBom({ ...base, alternates }, db);
    await saveMasterBom(base, db); // left out: kept
    expect((await masterBomRows(db))[0].alternates).toMatchObject([{ forCode: "SCREW", name: "Screw B", approved: true, maxPct: 50 }]);
    await saveMasterBom({ ...base, lines: [base.lines[0]] }, db); // the screw is gone, so is its stand-in
    expect((await masterBomRows(db))[0].alternates).toEqual([]);
  });

  it("keeps assemblies and moulded parts apart", async () => {
    await expect(saveMasterBom({ fgItemId: ids.housing, lines: [{ itemId: ids.cover, qty: 1 }] }, db)).rejects.toThrow(/moulding BOM/);
    await expect(saveMasterBom({ fgItemId: ids.assy, lines: [{ itemId: ids.screw, qty: 1 }] }, db)).rejects.toThrow(/at least one finished part/);
    await expect(saveMasterBom({ fgItemId: ids.assy, lines: [{ itemId: ids.assy, qty: 1 }] }, db)).rejects.toThrow(/its own parts/);
    await saveMasterBom({ fgItemId: ids.assy, lines: [{ itemId: ids.housing, qty: 1 }] }, db);
    await expect(saveBom({ fgItemId: ids.assy, mouldId: ids.mould, partWeightG: 5, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }] }, db)).rejects.toThrow(/assembly/);
  });

  it("keeps one draft per part and kind, and saving the master BOM finishes it", async () => {
    await saveBomDraft({ kind: "MASTER", fgItemId: ids.assy, code: "ASSY", name: "Assy", data: { parts: [] } }, db);
    await saveBomDraft({ kind: "MASTER", fgItemId: ids.assy, code: "ASSY", name: "Assy", data: { parts: [1] } }, db);
    expect(await db.bomDraft.count()).toBe(1);
    await saveMasterBom({ fgItemId: ids.assy, lines: [{ itemId: ids.housing, qty: 1 }] }, db);
    expect(await db.bomDraft.count()).toBe(0);
    await expect(saveBomDraft({ kind: "PART", code: " ", name: "", data: {} }, db)).rejects.toThrow(/Choose the part/);
  });
});
