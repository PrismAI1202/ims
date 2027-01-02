import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { CheckAnswer } from "@/lib/qc-checks";
import { listDefaultChecks, removeDefaultCheck, saveDefaultCheck } from "./default-checks";
import { createGrn, createPurchaseOrder, recordQc } from "./inventory";
import { importItems } from "./item-import";
import { bookProduction, saveBom } from "./production";
import { checkedItems, missingStages, presetFor, removePreset, savePreset, type PresetInput } from "./qc-presets";
import { reopenQc } from "./qc-edit";
import { decideFirstQc, iqcQueue, qcReports } from "./quality";
import { rejectedLots, returnToVendor } from "./rtv";

// QC presets: who follows which, what a draft does, and what an answer stops. And items loaded from a file.

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());
let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  const tables = (await db.$queryRawUnsafe<{ tablename: string }[]>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((t) => t.tablename).filter((t) => !["_prisma_migrations", "AccessRole"].includes(t));
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const stg = await db.location.create({ data: { code: "STG", rack: "STG", shelf: "01", bin: "01", type: "STAGING", warehouseId: wh.id } });
  await db.location.create({ data: { code: "G1", rack: "G1", shelf: "01", bin: "01", type: "STORAGE", store: "REGRIND", warehouseId: wh.id } });
  const mk = async (code: string, category: string) => (await db.item.create({ data: { code, name: code, category: category as never, uom: category === "FG" ? "NOS" : "KG" } })).id;
  ids = { stg: stg.id, clip: await mk("FG-CLIP", "FG"), cap: await mk("FG-CAP", "FG"), pp: await mk("RM-PP", "RM_RESIN"), machine: (await db.machine.create({ data: { code: "M1", name: "90T" } })).id, mould: (await db.mould.create({ data: { code: "MLD", name: "Clip", cavities: 4 } })).id };
  await saveBom({ fgItemId: ids.clip, mouldId: ids.mould, partWeightG: 10, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }] }, db);
});

const preset = (over: Partial<PresetInput> = {}): PresetInput => ({
  name: "Resin basic", stages: ["IQC"], categories: ["RM_RESIN"], sampling: { how: "fixed", pieces: 3 }, needsCoa: false, itemIds: [ids.pp],
  checks: [{ key: "mfi", label: "MFI", type: "number", min: 10, max: 14, unit: "g", holds: true }, { key: "look", label: "Bags are dry", type: "ok" }], ...over,
});
const lot = async (no: string) => {
  const l = await db.lot.create({ data: { lotNumber: no, itemId: ids.pp, supplierLotNo: no, receivedQty: 100 } });
  await db.stockBalance.create({ data: { lotId: l.id, locationId: ids.stg, qty: 100 } });
  return l;
};

describe("QC presets", () => {
  it("is followed once saved: a draft is used nowhere and takes no item from a preset in use", async () => {
    const draft = await savePreset(preset({ name: "Draft one", draft: true, checks: [] }), db);
    expect(await presetFor(ids.pp, "IQC", db)).toBeNull();
    const a = await savePreset(preset(), db);
    expect(await presetFor(ids.pp, "IQC", db)).toMatchObject({ id: a.id, name: "Resin basic" });
    await savePreset(preset({ id: draft.id, name: "Draft one", draft: true, checks: [] }), db);
    expect((await presetFor(ids.pp, "IQC", db))?.id).toBe(a.id);
    expect(await savePreset(preset({ name: "Resin strict" }), db)).toMatchObject({ tagged: 1, replaced: 1 });
    expect((await presetFor(ids.pp, "IQC", db))?.name).toBe("Resin strict");
    await expect(savePreset(preset({ name: "resin BASIC" }), db)).rejects.toThrow(/already a preset/);
    await expect(savePreset(preset({ id: a.id, draft: true }), db)).rejects.toThrow(/can't become a draft/);
    await expect(savePreset(preset({ name: "For parts", itemIds: [ids.clip] }), db)).rejects.toThrow(/FG-CLIP isn't a kind/);
  });

  it("is followed at each of its checks, and leaves alone a check the item was given another preset for", async () => {
    const parts = (over: Partial<PresetInput>) => preset({ name: "Parts", stages: ["FIRST_QC", "PDI"], categories: ["FG"], itemIds: [ids.clip], ...over });
    const at = async () => [(await presetFor(ids.clip, "FIRST_QC", db))?.name, (await presetFor(ids.clip, "PDI", db))?.name];
    const p = await savePreset(parts({}), db);
    expect(p).toMatchObject({ tagged: 1, replaced: 0 });
    expect(await at()).toEqual(["Parts", "Parts"]);
    await savePreset(parts({ name: "Loading", stages: ["PDI"] }), db);
    expect(await savePreset(parts({ id: p.id }), db)).toMatchObject({ tagged: 1, replaced: 0 });
    expect(await at()).toEqual(["Parts", "Loading"]);
    await savePreset(parts({ id: p.id, stages: ["FIRST_QC"] }), db);
    expect(await savePreset(parts({ id: p.id }), db)).toMatchObject({ replaced: 1 }); // PDI added to it: now it is for PDI too
    expect(await at()).toEqual(["Parts", "Parts"]);
    await expect(savePreset(parts({ name: "Mixed", stages: ["IQC", "PDI"] }), db)).rejects.toThrow(/can't be used at the other checks/);
    expect(await removePreset(p.id, db)).toMatchObject({ items: 1 });
  });

  it("is made from default checks, which keep one name each and may leave the limits out", async () => {
    const c = await saveDefaultCheck({ label: "Part weight", stages: ["FIRST_QC"], check: { type: "measure", unit: "g" } }, db);
    await expect(saveDefaultCheck({ label: "part WEIGHT", stages: ["PDI"], check: { type: "ok" } }, db)).rejects.toThrow(/already a default check/);
    await expect(saveDefaultCheck({ label: "Shade", stages: ["PDI"], check: { type: "pick", options: ["One"] } }, db)).rejects.toThrow(/two answers/);
    await saveDefaultCheck({ id: c.id, label: "Part weight", stages: ["PDI", "FIRST_QC"], check: { type: "measure", unit: "kg" } }, db);
    expect(await listDefaultChecks(db)).toMatchObject([{ label: "Part weight", stages: ["FIRST_QC", "PDI"], check: { type: "measure", unit: "kg", min: null } }]);
    await removeDefaultCheck(c.id, db);
    expect(await listDefaultChecks(db)).toEqual([]);
  });

  it("says which checks an item still has no preset for", async () => {
    const gaps = async () => Object.fromEntries((await checkedItems(db)).map((i) => [i.code, missingStages(i)]));
    expect(await gaps()).toEqual({ "FG-CLIP": ["FIRST_QC", "PDI"], "FG-CAP": ["FIRST_QC", "PDI"], "RM-PP": ["IQC"] });
    const p = await savePreset(preset(), db);
    expect((await gaps())["RM-PP"]).toEqual([]);
    await removePreset(p.id, db);
    expect((await gaps())["RM-PP"]).toEqual(["IQC"]);
  });

  it("holds a lot at IQC on a failed check that stops it, and keeps the preset and answers on the report", async () => {
    const p = { id: (await savePreset(preset(), db)).id, name: "Resin basic", needsCoa: false }, l = await lot("L1");
    const checks: CheckAnswer[] = [{ key: "mfi", label: "MFI", ok: false, value: "18 g", want: "10 to 14 g", holds: true }, { key: "look", label: "Bags are dry", ok: true }];
    await expect(recordQc({ lotId: l.id, decision: "APPROVED", checks, preset: p }, db)).rejects.toThrow(/MFI failed, and that holds/);
    await recordQc({ lotId: l.id, decision: "DEVIATED", remarks: "Runs fine at 18", checks, preset: p }, db);
    expect(await db.qcInspection.findFirstOrThrow({ where: { lotId: l.id } })).toMatchObject({ presetId: p.id, presetName: "Resin basic", checks });
    const l2 = await lot("L2");
    await expect(recordQc({ lotId: l2.id, decision: "APPROVED", checks: [], preset: { ...p, needsCoa: true } }, db)).rejects.toThrow(/COA/);
  });

  it("sends the part that failed IQC back to the supplier and passes the rest, and Edit QC joins them again", async () => {
    const supplier = await db.supplier.create({ data: { code: "S1", name: "Polychem" } });
    await db.priceMaster.create({ data: { supplierId: supplier.id, itemId: ids.pp, price: 90 } });
    const po = await createPurchaseOrder({ supplierId: supplier.id, segment: "NON_AUTOMOTIVE", lines: [{ itemId: ids.pp, qty: 100, price: 90 }] }, db);
    const poLine = await db.purchaseOrderLine.findFirstOrThrow({ where: { poId: po.id } });
    await createGrn({ poId: po.id, vehicleNumber: "GJ01", invoiceNumber: "INV-1", lines: [{ poLineId: poLine.id, qty: 100, supplierLotNo: "H-1" }] }, db);
    const l = await db.lot.findFirstOrThrow({ where: { supplierLotNo: "H-1" } }), held = async (id: string) => Number((await db.stockBalance.aggregate({ _sum: { qty: true }, where: { lotId: id } }))._sum.qty ?? 0);
    const checks: CheckAnswer[] = [{ key: "dry", label: "Moisture", ok: false, value: "3 %", holdsPart: true }], ask = { lotId: l.id, decision: "APPROVED" as const, checks };
    await expect(recordQc(ask, db)).rejects.toThrow(/Enter how much/);
    await expect(recordQc({ ...ask, failedQty: 100 }, db)).rejects.toThrow(/reject the lot/);
    const first = await recordQc({ ...ask, failedQty: 25 }, db);
    const apart = await db.lot.findUniqueOrThrow({ where: { lotNumber: first.sentBack! } });
    expect([first.qcStatus, await held(l.id), apart.qcStatus, await held(apart.id)]).toEqual(["APPROVED", 75, "REJECTED", 25]);
    expect((await iqcQueue(db)).map((r) => [r.lotNumber, r.qty, r.status])).toEqual([[apart.lotNumber, 25, "To send back"]]);
    expect((await rejectedLots(db))[0]).toMatchObject({ supplier: "Polychem", onHand: 25, suggestedReason: "Moisture 3 %." });
    const [report, ...more] = await qcReports("IQC", {}, db);
    expect([more.length, report.pass, report.fail, report.action, report.regrindLot]).toEqual([0, 75, 25, "RETURN", apart.lotNumber]);

    await reopenQc({ stage: "IQC", id: report.id, press: false }, db);
    expect([(await db.lot.findUniqueOrThrow({ where: { id: l.id } })).qcStatus, await held(l.id), await held(apart.id)]).toEqual(["PENDING_QC", 100, 0]);
    const again = await recordQc({ ...ask, failedQty: 10.5 }, db);
    await returnToVendor({ lotNumber: again.sentBack!, qty: 10.5, reason: "Moisture" }, db);
    expect(Number((await db.purchaseOrderLine.findUniqueOrThrow({ where: { id: poLine.id } })).receivedQty)).toBe(89.5);
    await expect(reopenQc({ stage: "IQC", id: (await qcReports("IQC", { id: again.reportNumber }, db))[0].id, press: false }, db)).rejects.toThrow(/already been sent back/);
  });

  it("scraps the part that failed when no supplier sent the lot", async () => {
    const l = await lot("L9"), done = await recordQc({ lotId: l.id, decision: "APPROVED", failedQty: 40, remarks: "Wet" }, db);
    expect([done.sentBack, Number((await db.stockBalance.findFirstOrThrow({ where: { lotId: l.id } })).qty)]).toEqual([null, 60]);
    await reopenQc({ stage: "IQC", id: (await qcReports("IQC", {}, db))[0].id, press: false }, db);
    expect(Number((await db.stockBalance.findFirstOrThrow({ where: { lotId: l.id } })).qty)).toBe(100);
  });

  it("passes nothing as good at First QC when a holding check failed", async () => {
    const bom = await db.bom.findFirstOrThrow(), made = await bookProduction({ bomId: bom.id, machineId: ids.machine, shift: "A", shots: 30, goodParts: 100, rejectParts: 0 }, db);
    const checks: CheckAnswer[] = [{ key: "gauge", label: "Gauge fits", ok: false, holds: true }];
    const { lotNumber } = await db.lot.findUniqueOrThrow({ where: { id: made.fgLotId! } });
    await expect(decideFirstQc({ lotNumber, checks }, db)).rejects.toThrow(/Gauge fits failed, and that holds/);
    const part: CheckAnswer[] = [{ key: "gauge", label: "Gauge fits", ok: false, holdsPart: true }];
    await expect(decideFirstQc({ lotNumber, checks: part }, db)).rejects.toThrow(/the parts that failed can't pass/);
    await decideFirstQc({ lotNumber, checks: part, scrap: 5, reason: "Gauge" }, db); // the rest of the lot passes
    const r = await db.qcInspection.findFirstOrThrow({ where: { stage: "FIRST_QC" } });
    expect([Number(r.passQty), Number(r.failQty)]).toEqual([95, 5]);
  });
});

describe("items from a file", () => {
  it("adds new ones with their suppliers, leaves the rest, and keeps nothing when a row is wrong", async () => {
    await db.supplier.create({ data: { code: "S1", name: "Polychem" } }); await db.supplier.create({ data: { code: "S2", name: "Tegral" } });
    const row = { code: "RM-NEW", name: "ABS natural", type: "resin", supplier: "S1", price: 100 };
    await expect(importItems([row, { code: "X", name: "", type: "thing" }], db)).rejects.toMatchObject({ errors: expect.arrayContaining([expect.objectContaining({ row: 3 })]) });
    expect(await db.item.count({ where: { code: "RM-NEW" } })).toBe(0);
    expect(await importItems([row, { code: "RM-NEW", supplier: "Tegral", price: "1,100" }, { code: "RM-PP", name: "PP", type: "resin" }], db)).toEqual({ created: 1, skipped: ["RM-PP"] });
    const item = await db.item.findUniqueOrThrow({ where: { code: "RM-NEW" }, include: { prices: { orderBy: { price: "asc" } } } });
    expect([item.category, item.uom, item.prices.map((p) => Number(p.price))]).toEqual(["RM_RESIN", "KG", [100, 1100]]);
  });
});
