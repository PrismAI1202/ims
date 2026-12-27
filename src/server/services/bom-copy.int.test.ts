import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { saveBom } from "./production";
import { duplicateBom } from "./bom-copy";
import { bomDrafts } from "./bom-drafts";
import { saveMasterBom } from "./master-bom";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["BomDraft", "MasterBomLine", "MasterBom", "BomLine", "BomAlternate", "BomCustomer", "Bom", "Mould", "Item"]) {
    await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  }
  const mk = async (code: string, category: string, extra: Record<string, unknown> = {}) => (await db.item.create({ data: { code, name: `${code} name`, category: category as never, ...extra } })).id;
  const mould = await db.mould.create({ data: { code: "M-1", name: "Cover", cavities: 2 } });
  ids = {
    mould: mould.id, grey: await mk("COVER-GRY", "FG"), black: await mk("COVER-BLK", "FG"), other: await mk("HOUSING", "FG"),
    pp: await mk("RM-PP", "RM_RESIN", { polymerGrade: "PP" }), mbGrey: await mk("MB-GRY", "RM_MASTERBATCH"), screw: await mk("SCREW", "BOP"),
  };
  await saveBom({ fgItemId: ids.grey, mouldId: ids.mould, partWeightG: 40, model: "Sierra", lines: [{ itemId: ids.pp, kind: "RESIN", pct: 98 }, { itemId: ids.mbGrey, kind: "MASTERBATCH", pct: 2 }] }, db);
});

describe("duplicating a BOM", () => {
  it("makes a draft copy for each part picked or named, new parts becoming finished parts", async () => {
    const made = await duplicateBom({ fromFgItemId: ids.grey, to: [{ fgItemId: ids.black }, { code: "cover-red", name: "Cover, red" }], userName: "Asha" }, db);
    expect(made.map((m) => m.code)).toEqual(["COVER-BLK", "COVER-RED"]);
    const red = await db.item.findUniqueOrThrow({ where: { code: "COVER-RED" } });
    expect(red.category).toBe("FG");

    const drafts = await bomDrafts(db);
    expect(drafts.map((d) => [d.code, d.note, d.by]).sort()).toEqual([["COVER-BLK", "Copy of COVER-GRY", "Asha"], ["COVER-RED", "Copy of COVER-GRY", "Asha"]]);
    const black = await db.bomDraft.findFirstOrThrow({ where: { fgItemId: ids.black } });
    expect(black.data).toMatchObject({ fgItemId: ids.black, mouldId: ids.mould, partWeightG: 40, model: "Sierra", lines: [{ itemId: ids.pp, value: 98 }, { itemId: ids.mbGrey, value: 2 }] });
    expect((black.data as Record<string, unknown>).id).toBeUndefined();
    expect(await db.bom.count()).toBe(1); // nothing is planned from a draft
  });

  it("refuses a part with a BOM, an assembly, one with a draft, the part itself, and makes nothing then", async () => {
    await saveMasterBom({ fgItemId: ids.other, lines: [{ itemId: ids.grey, qty: 1 }, { itemId: ids.screw, qty: 2 }] }, db);
    await expect(duplicateBom({ fromFgItemId: ids.grey, to: [{ fgItemId: ids.black }, { fgItemId: ids.other }] }, db)).rejects.toThrow(/HOUSING is an assembly/);
    expect(await db.bomDraft.count()).toBe(0); // all or none
    await expect(duplicateBom({ fromFgItemId: ids.grey, to: [{ fgItemId: ids.grey }] }, db)).rejects.toThrow(/being copied/);
    await duplicateBom({ fromFgItemId: ids.grey, to: [{ fgItemId: ids.black }] }, db);
    await expect(duplicateBom({ fromFgItemId: ids.grey, to: [{ fgItemId: ids.black }] }, db)).rejects.toThrow(/draft BOM waiting/);
    await expect(duplicateBom({ fromFgItemId: ids.black, to: [{ code: "X", name: "X" }] }, db)).rejects.toThrow(/no saved BOM/);
  });
});
