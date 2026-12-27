import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { confirmPo, deleteDraftPo, draftPo, draftPos, poAmendments, saveDraftAndAsk, saveDraftPo, type PoInput } from "./customer-po";
import { makeRequestedPart, partRequests, rejectPartRequest } from "./part-requests";
import { poTracker } from "./po-tracker";
import { saveBom } from "./production";
import type { PoGrid } from "@/lib/customer-po";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let customerId: string, resin: string, mould: string;
const recipe = () => ({ mouldId: mould, partWeightG: 10, lines: [{ itemId: resin, kind: "RESIN" as const, pct: 100 }] });
const row = (code: string, weeks: (number | null)[], total: number | null = null, tentative: number | null = null, description = `${code} part`) =>
  ({ code, description, weeks: [...weeks, ...Array(12 - weeks.length).fill(null)], total, tentative });
const grid = (rows: PoGrid["rows"]): PoGrid => ({ weeks: 4, rows });
const input = (over: Partial<PoInput> = {}): PoInput => ({
  customerId, poNumber: "4500012345", poDate: "2026-12-01", closeDate: "2026-12-28", notes: "COA with every consignment",
  grid: grid([row("PART-A", [2500, 2500, 2500, 2500], 10000, 12000), row("PART-B", [500, 500, 500, 500], 2000)]), ...over,
});

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["DemandLine", "CustomerPo", "PartRequest", "Customer", "Bom", "Mould", "Item"]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  customerId = (await db.customer.create({ data: { code: "OEM", name: "OEM Ltd", segment: "AUTOMOTIVE", labelFormat: "OEM" } })).id;
  await db.item.createMany({ data: [
    { code: "PART-A", name: "Part A", category: "FG", uom: "NOS" },
    { code: "PART-B", name: "Part B", category: "FG", uom: "NOS" },
    { code: "RM-PP", name: "PP resin", category: "RM_RESIN" },
  ] });
  resin = (await db.item.findUniqueOrThrow({ where: { code: "RM-PP" } })).id;
  mould = (await db.mould.create({ data: { code: "MLD-1", name: "Mould 1" } })).id;
  for (const code of ["PART-A", "PART-B"]) await saveBom({ ...recipe(), fgItemId: (await db.item.findUniqueOrThrow({ where: { code } })).id }, db);
});

describe("customer PO", () => {
  it("confirming writes a firm line per week and a forecast line for next month, linked to the PO", async () => {
    const r = await confirmPo(input(), db);
    expect(r).toMatchObject({ poNumber: "4500012345", lines: 9 });
    const po = await db.customerPo.findUniqueOrThrow({ where: { id: r.id }, include: { lines: { include: { fgItem: true }, orderBy: [{ dueDate: "asc" }] } } });
    expect(po.status).toBe("CONFIRMED");
    expect(po.notes).toBe("COA with every consignment");
    const a = po.lines.filter((l) => l.fgItem.code === "PART-A").map((l) => [l.type, l.dueDate.toISOString().slice(0, 10), l.qty, l.customerRef]);
    expect(a).toEqual([
      ["FIRM", "2026-12-07", 2500, "4500012345"], ["FIRM", "2026-12-14", 2500, "4500012345"],
      ["FIRM", "2026-12-21", 2500, "4500012345"], ["FIRM", "2026-12-28", 2500, "4500012345"],
      ["FORECAST", "2027-01-01", 12000, "4500012345"],
    ]);
  });

  it("uses the planner's own due date for a delivery week, the rest counting back from the close date", async () => {
    const g: PoGrid = { weeks: 6, dueDates: [null, "2026-12-12"], rows: [row("PART-A", [1, 2, 0, 0, 0, 6])] };
    await confirmPo(input({ grid: g, closeDate: "2027-01-11" }), db);
    const due = (await db.demandLine.findMany({ orderBy: { dueDate: "asc" } })).map((l) => [l.dueDate.toISOString().slice(0, 10), l.qty]);
    expect(due).toEqual([["2026-12-07", 1], ["2026-12-12", 2], ["2027-01-11", 6]]);
  });

  it("closes on a date: not before the PO date, and nothing on it due later", async () => {
    await expect(saveDraftPo(input({ closeDate: "" }), db)).rejects.toThrow(/close target date/);
    await expect(confirmPo(input({ closeDate: "2026-11-30" }), db)).rejects.toThrow(/before the PO date/);
    const g: PoGrid = { weeks: 2, dueDates: ["2026-12-29", null], rows: [row("PART-A", [1, 2])] };
    await expect(confirmPo(input({ grid: g }), db)).rejects.toThrow(/Delivery week 1 is due after/);
    expect(await db.demandLine.count()).toBe(0);
    const d = await saveDraftPo(input(), db);
    expect((await draftPo(d.id, db))?.closeDate).toBe("2026-12-28");
  });

  it("a new product keeps the PO a draft: the admin makes it with its BOM, then the PO can be confirmed", async () => {
    const g = grid([row("PART-A", [10]), row("5011010", [3000], null, null, "WINDOW CAP BLACK")]);
    await expect(confirmPo(input({ grid: g }), db)).rejects.toThrow(/5011010 has no BOM yet/);
    expect(await db.item.findUnique({ where: { code: "5011010" } })).toBeNull();

    const d = await saveDraftAndAsk({ ...input({ grid: g }), userName: "Pat" }, db);
    expect(d.asked).toEqual(["5011010"]);
    expect(await draftPos(db)).toMatchObject([{ id: d.id, parts: 2, waiting: ["5011010"], ready: false, asked: true }]);
    expect((await saveDraftAndAsk(input({ id: d.id, grid: g }), db)).asked).toEqual([]); // not asked for twice

    const [r] = await partRequests(db);
    expect(r).toMatchObject({ code: "5011010", name: "WINDOW CAP BLACK", requestedBy: "Pat", customerPo: { poNumber: "4500012345" } });
    await makeRequestedPart({ ...recipe(), requestId: r.id, name: "Window cap", userName: "Ada" }, db);
    expect(await db.item.findUnique({ where: { code: "5011010" }, include: { boms: true } })).toMatchObject({ name: "Window cap", category: "FG", boms: [{ mouldId: mould }] });
    expect(await partRequests(db)).toEqual([]);
    await expect(makeRequestedPart({ ...recipe(), requestId: r.id }, db)).rejects.toThrow(/has its BOM already/);

    expect(await draftPos(db)).toMatchObject([{ waiting: [], rejected: [], ready: true }]);
    expect((await confirmPo(input({ id: d.id, grid: g }), db)).lines).toBe(2);
  });

  it("a part of ours without a BOM waits too, and a BOM made any other way closes the request", async () => {
    const item = await db.item.create({ data: { code: "PART-C", name: "Part C", category: "FG", uom: "NOS" } });
    const g = grid([row("PART-C", [5])]);
    await expect(confirmPo(input({ grid: g }), db)).rejects.toThrow(/PART-C has no BOM yet/);
    const d = await saveDraftAndAsk(input({ grid: g }), db);
    await saveBom({ ...recipe(), fgItemId: item.id }, db);
    expect(await partRequests(db)).toEqual([]);
    expect((await draftPos(db))[0].ready).toBe(true);
    await expect(saveDraftAndAsk(input({ id: d.id, grid: g }), db)).rejects.toThrow(/has a BOM already/);
  });

  it("the admin can refuse with a reason, which the draft shows, and the planner can ask again", async () => {
    const g = grid([row("X-1", [5])]);
    const d = await saveDraftAndAsk(input({ grid: g }), db);
    const [r] = await partRequests(db);
    await expect(rejectPartRequest(r.id, " ", "Ada", db)).rejects.toThrow(/reason/);
    await rejectPartRequest(r.id, "Use PART-A", "Ada", db);
    expect(await draftPos(db)).toMatchObject([{ waiting: [], rejected: [{ code: "X-1", reason: "Use PART-A" }], ready: false }]);
    expect((await saveDraftAndAsk(input({ id: d.id, grid: g }), db)).asked).toEqual(["X-1"]);
    expect(await draftPos(db)).toMatchObject([{ waiting: ["X-1"], rejected: [] }]);
  });

  it("asking needs a part name, and never works for a material", async () => {
    await expect(saveDraftAndAsk(input({ grid: grid([row("X-1", [5], null, null, "")]) }), db)).rejects.toThrow(/part name of X-1/);
    await expect(saveDraftAndAsk(input({ grid: grid([row("RM-PP", [5])]) }), db)).rejects.toThrow(/not a finished part/);
    expect(await db.customerPo.count()).toBe(0); // the draft isn't half-saved
  });

  it("refuses to confirm while a row has a problem, and writes nothing", async () => {
    await expect(confirmPo(input({ grid: grid([row("PART-A", [1, 1, 1, 1], 10)]) }), db)).rejects.toThrow(/row 1: Weeks add up to 4, total says 10/);
    expect(await db.customerPo.count()).toBe(0);
    expect(await db.demandLine.count()).toBe(0);
  });

  it("refuses a material code that is not a finished part", async () => {
    await expect(confirmPo(input({ grid: grid([row("RM-PP", [5])]) }), db)).rejects.toThrow(/RM-PP is a rm resin, not a finished part/);
  });

  it("needs a PO number, once per customer", async () => {
    await expect(saveDraftPo(input({ poNumber: " " }), db)).rejects.toThrow(/PO number/);
    await confirmPo(input(), db);
    await expect(confirmPo(input(), db)).rejects.toThrow(/OEM Ltd already has PO 4500012345/);
    await expect(saveDraftPo(input(), db)).rejects.toThrow(/already has PO/);
  });

  it("a draft keeps the grid as typed (problems and all) and stays out of demand until confirmed", async () => {
    const bad = grid([row("PART-A", [1, 1], 10)]);
    const d = await saveDraftPo(input({ grid: bad }), db);
    expect(await db.demandLine.count()).toBe(0);
    expect((await draftPo(d.id, db))?.grid.rows[0]).toMatchObject({ code: "PART-A", total: 10 });
    expect(await draftPos(db)).toMatchObject([{ id: d.id, poNumber: "4500012345", customer: "OEM Ltd", parts: 1, ready: false }]);

    await saveDraftPo(input({ id: d.id, notes: "edited" }), db); // saving again updates the same draft
    expect(await db.customerPo.count()).toBe(1);

    const r = await confirmPo(input({ id: d.id }), db);
    expect(r.id).toBe(d.id);
    const po = await db.customerPo.findUniqueOrThrow({ where: { id: d.id } });
    expect(po.status).toBe("CONFIRMED");
    expect(po.draft).toBeNull();
    expect(await draftPo(d.id, db)).toBeNull();
    await expect(confirmPo(input({ id: d.id }), db)).rejects.toThrow(/already has PO|already confirmed/);
  });

  it("deletes a draft, never a confirmed PO", async () => {
    const d = await saveDraftPo(input(), db);
    await deleteDraftPo(d.id, db);
    expect(await db.customerPo.count()).toBe(0);
    const c = await confirmPo(input(), db);
    await expect(deleteDraftPo(c.id, db)).rejects.toThrow(/Only a draft/);
  });

  it("lists the customer's amendments newest first, without prices for those who may not see them", async () => {
    const { id } = await confirmPo(input(), db);
    await db.customerPoAmendment.createMany({ data: [
      { customerPoId: id, number: 1, reason: "Resin price", changes: [{ code: "PART-A", name: "Part A", was: 10, now: 11 }] },
      { customerPoId: id, number: 2, reason: "Model change", changes: [{ code: "PART-B", name: "Part B", was: null, now: 5 }, { code: "PART-C", name: "Part C", was: 7, now: null }] },
    ] });
    const all = await poAmendments(id, true, db);
    expect(all.map((a) => a.number)).toEqual([2, 1]);
    expect(all[0].changes).toMatchObject([{ what: "added", was: null, now: 5 }, { what: "removed", was: 7, now: null }]);
    expect((await poAmendments(id, false, db)).flatMap((a) => a.changes).map((c) => [c.what, c.was, c.now])).toEqual([["added", null, null], ["removed", null, null], ["price", null, null]]);
    expect((await poTracker({ filter: "all" }, db)).rows[0].amendments).toBe(2);
  });
});
