import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createMaterialRequest, issueStock, pickableLots } from "./inventory";
import { bomRows } from "./bom-view";
import { bookProduction, saveBom, varianceReport } from "./production";
import { setRule } from "./settings";
import { planMaterials } from "./planning";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  await setRule("requireFirstQc", false, db); // parts go straight to a bin: First QC has its own tests (quality.int.test.ts)
  for (const t of [
    "BookingConsumption", "ProductionBooking", "BomLine", "Bom", "IssueLine", "MaterialRequestLine", "MaterialRequest",
    "StockTransaction", "StockBalance", "QcInspection", "Lot", "PlanSlot", "DemandLine", "Customer", "Mould", "Machine", "Location", "Warehouse", "Item",
  ]) {
    await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  }
  const mk = async (code: string, category: string, extra: Record<string, unknown> = {}) =>
    (await db.item.create({ data: { code, name: code, category: category as never, ...extra } })).id;
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const bin = await db.location.create({ data: { code: "A-01-01", rack: "A", shelf: "01", bin: "01", type: "STORAGE", warehouseId: wh.id } });
  const machine = await db.machine.create({ data: { code: "IMM-1", name: "90T" } });
  const mould = await db.mould.create({ data: { code: "MLD-1", name: "Clip", cavities: 4, runnerWeightG: 8 } });
  ids = {
    bin: bin.id, machine: machine.id, mould: mould.id,
    fg: await mk("FG-CLIP", "FG"),
    pp: await mk("RM-PP", "RM_RESIN", { polymerGrade: "PP", maxRegrindPct: 25 }),
    abs: await mk("RM-ABS", "RM_RESIN", { polymerGrade: "ABS", maxRegrindPct: 20 }),
    mb: await mk("MB-BLK", "RM_MASTERBATCH"),
    rgPP: await mk("RG-PP", "REGRIND", { polymerGrade: "PP" }),
    rgABS: await mk("RG-ABS", "REGRIND", { polymerGrade: "ABS" }),
    insert: await mk("BOP-INS", "BOP", { uom: "NOS" }),
    box: await mk("PK-BOX", "PACKAGING", { uom: "NOS" }),
  };
});

const goodBom = () => ({
  fgItemId: ids.fg, mouldId: ids.mould, partWeightG: 10,
  lines: [
    { itemId: ids.pp, kind: "RESIN" as const, pct: 70 },
    { itemId: ids.mb, kind: "MASTERBATCH" as const, pct: 5 },
    { itemId: ids.rgPP, kind: "REGRIND" as const, pct: 25 },
    { itemId: ids.insert, kind: "BOP" as const, qtyPerPart: 2 },
  ],
});

describe("saveBom", () => {
  it("saves a valid BOM and replaces its lines on re-save (no duplicates)", async () => {
    const first = await saveBom(goodBom(), db);
    // The regrind line of an old-style recipe is kept as regrind allowed in place of the resin, and its % goes onto the resin.
    expect(first.lines).toHaveLength(3);
    expect(first.lines.find((l) => l.itemId === ids.pp)?.pct?.toNumber()).toBe(95);
    expect(first.alternates.map((a) => [a.kind, a.itemId, Number(a.maxPct)])).toEqual([["REGRIND", ids.rgPP, 25]]);
    const edit = goodBom();
    edit.lines = [
      { itemId: ids.pp, kind: "RESIN", pct: 95 }, { itemId: ids.mb, kind: "MASTERBATCH", pct: 5 },
    ] as never;
    const second = await saveBom(edit, db);
    expect(second.id).toBe(first.id);
    expect(await db.bomLine.count({ where: { bomId: first.id } })).toBe(2);
    expect(await db.bom.count()).toBe(1);
  });

  it("keeps the model, default quantity, customers and each material's supplier, and keeps them when an import leaves them out", async () => {
    const cus = await db.customer.create({ data: { code: "TATA-1", name: "TATA IPD-1", segment: "AUTOMOTIVE" } });
    const sup = await db.supplier.upsert({ where: { code: "TEG" }, update: { active: true }, create: { code: "TEG", name: "TEGRAL" } });
    const b = { ...goodBom(), model: " Sierra ", defaultQty: 2000, customerIds: [cus.id], lines: [
      { itemId: ids.pp, kind: "RESIN" as const, pct: 95, supplierId: sup.id }, { itemId: ids.mb, kind: "MASTERBATCH" as const, pct: 5 },
    ] };
    const saved = await saveBom(b, db);
    const read = () => db.bom.findUniqueOrThrow({ where: { id: saved.id }, include: { customers: true, lines: true } });
    let bom = await read();
    expect([bom.model, bom.defaultQty, bom.customers.map((c) => c.customerId)]).toEqual(["Sierra", 2000, [cus.id]]);
    expect(bom.lines.find((l) => l.itemId === ids.pp)?.supplierId).toBe(sup.id);
    await saveBom({ ...goodBom(), lines: [{ itemId: ids.pp, kind: "RESIN", pct: 95 }, { itemId: ids.mb, kind: "MASTERBATCH", pct: 5 }] }, db);
    bom = await read();
    expect([bom.model, bom.defaultQty, bom.customers.length, bom.lines.find((l) => l.itemId === ids.pp)?.supplierId]).toEqual(["Sierra", 2000, 1, sup.id]);
    await saveBom({ ...b, customerIds: [], lines: [{ ...b.lines[0], supplierId: "" }, b.lines[1]] }, db);
    bom = await read();
    expect([bom.customers.length, bom.lines.find((l) => l.itemId === ids.pp)?.supplierId]).toEqual([0, null]);
    await expect(saveBom({ ...b, defaultQty: 1.5 }, db)).rejects.toThrow(/whole number/);
  });

  it("rejects a blend that does not add to 100%", async () => {
    const b = goodBom();
    b.lines[0] = { itemId: ids.pp, kind: "RESIN", pct: 60 };
    await expect(saveBom(b, db)).rejects.toThrow(/100%/);
  });

  it("enforces the resin's max regrind ratio", async () => {
    const b = goodBom();
    b.lines[0] = { itemId: ids.pp, kind: "RESIN", pct: 65 };
    b.lines[2] = { itemId: ids.rgPP, kind: "REGRIND", pct: 30 }; // PP allows 25
    await expect(saveBom(b, db)).rejects.toThrow(/grade allows \(25%\)/);
  });

  it("rejects regrind of a different polymer than the resin", async () => {
    const b = goodBom();
    b.lines[2] = { itemId: ids.rgABS, kind: "REGRIND", pct: 25 };
    await expect(saveBom(b, db)).rejects.toThrow(/ABS.*PP/);
  });

  it("rejects an item used as the wrong kind, and a non-FG part", async () => {
    const b = goodBom();
    b.lines[1] = { itemId: ids.pp, kind: "MASTERBATCH", pct: 5 };
    await expect(saveBom(b, db)).rejects.toThrow(/can't be used as a masterbatch/);
    await expect(saveBom({ ...goodBom(), fgItemId: ids.pp }, db)).rejects.toThrow(/finished-goods/);
  });
});

describe("bookProduction", () => {
  const booking = (over: Record<string, unknown> = {}) => ({
    machineId: "", shift: "A" as const, shots: 1000, goodParts: 3900, rejectParts: 50, ...over,
  });

  it("freezes expected consumption and turns runners into an approved regrind lot", async () => {
    const bom = await saveBom(goodBom(), db);
    const { booking: b, regrindLotId } = await bookProduction({ ...booking(), bomId: bom.id, machineId: ids.machine }, db);

    const exp = Object.fromEntries(b.consumption.map((c) => [c.itemId, Number(c.expectedQty)]));
    expect(exp[ids.pp]).toBeCloseTo(45.6, 3); // 95% of 1000 shots × 48 g (regrind is only allowed, not planned)
    expect(exp[ids.insert]).toBe(2 * 3950);
    expect(Number(b.runnerKg)).toBe(8); // 1000 × 8 g

    const lot = await db.lot.findUniqueOrThrow({ where: { id: regrindLotId! } });
    expect(lot.itemId).toBe(ids.rgPP);
    expect(lot.qcStatus).toBe("APPROVED");
    const bal = await db.stockBalance.findFirstOrThrow({ where: { lotId: lot.id } });
    expect(Number(bal.qty)).toBe(8);
    expect(await db.stockTransaction.count({ where: { lotId: lot.id, type: "REGRIND_IN" } })).toBe(1);
    // the regrind can be issued back to the floor through the normal flow
    expect((await pickableLots(ids.rgPP, db))[0].available).toBe(8);
  });

  it("tags the finished-goods lot with the PO week of the job running now", async () => {
    const bom = await saveBom(goodBom(), db);
    const cust = await db.customer.create({ data: { code: "C1", name: "Cust", segment: "AUTOMOTIVE" } });
    const line = await db.demandLine.create({ data: { customerId: cust.id, fgItemId: ids.fg, dueDate: new Date("2027-01-07"), qty: 10000, type: "FIRM" } });
    const hour = 3_600_000;
    await db.planSlot.create({ data: { machineId: ids.machine, startAt: new Date(Date.now() - hour), endAt: new Date(Date.now() + hour), kind: "JOB", mouldId: ids.mould, fgItemId: ids.fg, demandLineId: line.id } });
    const { fgLotId } = await bookProduction({ ...booking(), bomId: bom.id, machineId: ids.machine }, db);
    expect((await db.lot.findUniqueOrThrow({ where: { id: fgLotId! } })).demandLineId).toBe(line.id);
  });

  it("uses a weighed runner figure over the calculated one", async () => {
    const bom = await saveBom(goodBom(), db);
    const { booking: b } = await bookProduction({ ...booking(), bomId: bom.id, machineId: ids.machine, runnerKgActual: 9.4 }, db);
    expect(Number(b.runnerKg)).toBe(9.4);
    const bal = await db.stockBalance.findFirstOrThrow({ where: { lot: { itemId: ids.rgPP } } });
    expect(Number(bal.qty)).toBe(9.4);
  });

  it("books but skips regrind stock when no regrind item exists for the grade", async () => {
    await db.item.delete({ where: { id: ids.rgPP } }).catch(() => undefined);
    const noRegrind = { ...goodBom(), lines: goodBom().lines.filter((l) => l.kind !== "REGRIND").map((l) => l.kind === "RESIN" ? { ...l, pct: 95 } : l) };
    await db.item.updateMany({ where: { category: "REGRIND" }, data: { active: false } });
    const bom = await saveBom(noRegrind, db);
    const r = await bookProduction({ ...booking(), bomId: bom.id, machineId: ids.machine }, db);
    expect(r.regrindSkipped).toBe(true);
    expect(r.regrindLotId).toBeUndefined();
    expect(Number(r.booking.runnerKg)).toBe(8); // still logged
  });

  it("holds the regrind actually fed to the grade's limit", async () => {
    const bom = await saveBom(goodBom(), db); // PP allows 25% regrind
    for (const [itemId, lotNumber] of [[ids.pp, "L-PP"], [ids.mb, "L-MB"], [ids.rgPP, "L-RG"]]) {
      await db.lot.create({ data: { lotNumber, itemId, supplierLotNo: "S", receivedQty: 100, qcStatus: "APPROVED" } });
    }
    const fed = (pp: number, rg: number) => [{ lotNumber: "L-PP", qty: pp }, { lotNumber: "L-MB", qty: 2 }, { lotNumber: "L-RG", qty: rg }];
    await expect(bookProduction({ ...booking(), bomId: bom.id, machineId: ids.machine, materialLots: fed(28, 20) }, db))
      .rejects.toThrow(/regrind lots fed are 40%.*at most 25%/);
    expect(await db.productionBooking.count()).toBe(0);
    await expect(bookProduction({ ...booking(), bomId: bom.id, machineId: ids.machine, materialLots: fed(36, 12) }, db)).resolves.toBeTruthy(); // 24%
  });

  it("links bought-out parts to the lots the store gave the machine, and says when they were too few", async () => {
    const bom = await saveBom(goodBom(), db); // 2 inserts in each part
    const lots = [];
    for (const [no, qty] of [["INS-A", 300], ["INS-B", 300]] as const) {
      const lot = await db.lot.create({ data: { lotNumber: no, itemId: ids.insert, supplierLotNo: `H-${no}`, receivedQty: qty, qcStatus: "APPROVED" } });
      await db.stockBalance.create({ data: { lotId: lot.id, locationId: ids.bin, qty } });
      lots.push(lot);
    }
    const req = await createMaterialRequest({ machineId: ids.machine, lines: [{ itemId: ids.insert, qty: 600 }] }, db);
    const line = await db.materialRequestLine.findFirstOrThrow({ where: { requestId: req.id } });
    for (const l of lots) await issueStock({ requestLineId: line.id, lotNumber: l.lotNumber, locationCode: "A-01-01", qty: 300 } as never, db);

    const run = (goodParts: number) => bookProduction({ bomId: bom.id, machineId: ids.machine, shift: "A", shots: 100, goodParts, rejectParts: 10 }, db);
    const used = async (id: string) => (await db.productionLotUse.findMany({ where: { bookingId: id }, include: { lot: true }, orderBy: { lot: { lotNumber: "asc" } } })).map((u) => [u.lot.lotNumber, Number(u.qty)]);
    const first = await run(190); // 200 parts with the rejects
    expect(first.partsShort).toEqual([]);
    expect(await used(first.booking.id)).toEqual([["INS-A", 300], ["INS-B", 100]]);
    const second = await run(190); // 400 needed, 200 left
    expect(await used(second.booking.id)).toEqual([["INS-B", 200]]);
    expect(second.partsShort).toEqual([{ code: "BOP-INS", uom: "NOS", short: 200 }]);
  });

  it("rejects more parts than shots × cavities and unknown machines", async () => {
    const bom = await saveBom(goodBom(), db);
    await expect(
      bookProduction({ ...booking({ goodParts: 4001, rejectParts: 0 }), bomId: bom.id, machineId: ids.machine }, db),
    ).rejects.toThrow(/exceed/);
    await expect(bookProduction({ ...booking(), bomId: bom.id, machineId: "nope" }, db)).rejects.toThrow(/machine/);
    expect(await db.productionBooking.count()).toBe(0); // nothing half-written
  });
});

describe("the stage each material is needed for", () => {
  it("saves it, keeps it when a file leaves it out, and only moulding materials are planned, asked for and used at the press", async () => {
    const clip = (await db.item.create({ data: { code: "BOP-CLIP", name: "Clip", category: "BOP", uom: "NOS" } })).id;
    const lines = [
      { itemId: ids.pp, kind: "RESIN" as const, pct: 95 }, { itemId: ids.mb, kind: "MASTERBATCH" as const, pct: 5 },
      { itemId: ids.insert, kind: "BOP" as const, qtyPerPart: 2 }, // moulded in: moulding, the kind's usual step
      { itemId: clip, kind: "BOP" as const, qtyPerPart: 1, stage: "ASSEMBLY" as const },
      { itemId: ids.box, kind: "PACKAGING" as const, qtyPerPart: 0.01 }, // packing, the kind's usual step
    ];
    const bom = await saveBom({ ...goodBom(), lines }, db);
    const stages = async () => Object.fromEntries((await db.bomLine.findMany({ where: { bomId: bom.id } })).map((l) => [l.itemId, l.stage]));
    expect(await stages()).toEqual({ [ids.pp]: "MOULDING", [ids.mb]: "MOULDING", [ids.insert]: "MOULDING", [clip]: "ASSEMBLY", [ids.box]: "PACKING" });
    await saveBom({ ...goodBom(), lines: lines.map((l) => ({ itemId: l.itemId, kind: l.kind, pct: l.pct, qtyPerPart: l.qtyPerPart })) }, db); // an import with no stage column
    expect((await stages())[clip]).toBe("ASSEMBLY");

    const plan = await planMaterials(db);
    expect(plan.boms[ids.fg].lines.map((l) => l.itemId).sort()).toEqual([ids.pp, ids.mb, ids.insert].sort());

    const { booking: b } = await bookProduction({ machineId: ids.machine, shift: "A", shots: 100, goodParts: 400, rejectParts: 0, bomId: bom.id }, db);
    expect(b.consumption.map((c) => c.itemId).sort()).toEqual([ids.pp, ids.mb, ids.insert].sort());
  });
});

describe("one material at two stages", () => {
  it("saves both lines, and the press is asked for and uses only the moulded-in share", async () => {
    const lines = [
      { itemId: ids.pp, kind: "RESIN" as const, pct: 100 },
      { itemId: ids.insert, kind: "BOP" as const, qtyPerPart: 2, stage: "MOULDING" as const, supplierId: null },
      { itemId: ids.insert, kind: "BOP" as const, qtyPerPart: 1, stage: "ASSEMBLY" as const, supplierId: null },
    ];
    const bom = await saveBom({ ...goodBom(), lines }, db);
    const saved = await db.bomLine.findMany({ where: { bomId: bom.id, itemId: ids.insert } });
    expect(saved.map((l) => [l.stage, Number(l.qtyPerPart)]).sort()).toEqual([["ASSEMBLY", 1], ["MOULDING", 2]]);
    await saveBom({ ...goodBom(), lines }, db); // saved again: still two lines, not merged
    expect(await db.bomLine.count({ where: { bomId: bom.id, itemId: ids.insert } })).toBe(2);
    const plan = await planMaterials(db);
    expect(plan.boms[ids.fg].lines.filter((l) => l.itemId === ids.insert).map((l) => l.qtyPerPart)).toEqual([2]);
    await expect(saveBom({ ...goodBom(), lines: [...lines, { itemId: ids.insert, kind: "BOP" as const, qtyPerPart: 3, stage: "ASSEMBLY" as const, supplierId: null }] }, db))
      .rejects.toThrow(/twice for the same stage/);
  });
});

describe("varianceReport", () => {
  async function stockAndIssue(itemId: string, qty: number, issueQty: number) {
    const lot = await db.lot.create({ data: { lotNumber: `L-${itemId.slice(-4)}`, itemId, supplierLotNo: "S", receivedQty: qty, qcStatus: "APPROVED" } });
    await db.stockBalance.create({ data: { lotId: lot.id, locationId: ids.bin, qty } });
    const req = await createMaterialRequest({ lines: [{ itemId, qty: issueQty }] }, db);
    const line = await db.materialRequestLine.findFirstOrThrow({ where: { requestId: req.id } });
    await issueStock({ requestLineId: line.id, lotNumber: lot.lotNumber, locationCode: "A-01-01", qty: issueQty }, db);
  }

  it("compares BOM-expected use with what the store issued", async () => {
    const bom = await saveBom(goodBom(), db);
    await bookProduction({ shots: 1000, goodParts: 3900, rejectParts: 50, shift: "B", bomId: bom.id, machineId: ids.machine }, db);
    await stockAndIssue(ids.pp, 100, 50); // expected 45.6 → over-issued by 4.4

    const day = (d: number) => new Date(Date.now() + d * 86_400_000);
    const rep = await varianceReport(day(-1), day(1), db);
    const pp = rep.rows.find((r) => r.itemId === ids.pp)!;
    expect(pp.expected).toBeCloseTo(45.6, 3);
    expect(pp.issued).toBe(50);
    expect(pp.variance).toBeCloseTo(4.4, 3);
    expect(pp.variancePct).toBeCloseTo(9.6, 0);
    const mb = rep.rows.find((r) => r.itemId === ids.mb)!;
    expect(mb.issued).toBe(0);
    expect(mb.variance).toBeLessThan(0); // booked but nothing issued
    expect(rep.totals).toMatchObject({ bookings: 1, goodParts: 3900, rejectParts: 50, runnerKg: 8 });
  });

  it("ignores activity outside the date window", async () => {
    const bom = await saveBom(goodBom(), db);
    await bookProduction({ shots: 10, goodParts: 40, rejectParts: 0, shift: "A", bomId: bom.id, machineId: ids.machine }, db);
    const past = await varianceReport(new Date("2020-01-01"), new Date("2020-02-01"), db);
    expect(past.rows).toEqual([]);
    expect(past.totals.bookings).toBe(0);
  });
});

describe("bomRows", () => {
  const NOW = new Date("2026-10-21T10:00:00.000Z"), at = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
  it("lists the parts on the machines in running order, and gives shared stock to the first one", async () => {
    const other = (await db.item.create({ data: { code: "FG-CAP", name: "FG-CAP", category: "FG" } })).id, idle = (await db.item.create({ data: { code: "FG-IDLE", name: "FG-IDLE", category: "FG" } })).id;
    for (const fgItemId of [ids.fg, other, idle]) await saveBom({ fgItemId, mouldId: ids.mould, partWeightG: 10, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }] }, db);
    const lot = (lotNumber: string, qcStatus: "APPROVED" | "PENDING_QC", qty: number) => db.lot.create({ data: { lotNumber, supplierLotNo: lotNumber, itemId: ids.pp, qcStatus, receivedQty: qty, balances: { create: { locationId: ids.bin, qty } } } });
    await lot("L1", "APPROVED", 60);
    await lot("L2", "PENDING_QC", 500); // not usable yet
    const run = (fgItemId: string, from: number, to: number) => db.planSlot.create({ data: { machineId: ids.machine, mouldId: ids.mould, fgItemId, kind: "JOB", qty: 4000, startAt: at(from), endAt: at(to), startedAt: from < 0 ? at(from) : null } });
    await run(other, 10, 20); await run(ids.fg, -5, 5); await run(idle, 24 * 8, 24 * 9); // the last is past the week
    const { all, planned } = await bomRows(db, NOW);
    expect(all.map((r) => r.code)).toEqual(["FG-CAP", "FG-CLIP", "FG-IDLE"]);
    // half of FG-CLIP is made: 500 shots x 48 g = 24 kg. FG-CAP needs 48 kg and 36 is left.
    expect(planned.map((r) => [r.code, r.plan!.qty, r.plan!.runs[0].running, r.before[ids.pp], r.plan!.short.map((s) => s.qty)])).toEqual([["FG-CLIP", 2000, true, 0, []], ["FG-CAP", 4000, false, 24, [12]]]);
    expect(all[2]).toMatchObject({ plan: null, stock: { [ids.pp]: 60 }, before: { [ids.pp]: 72 }, maxRegrindPct: 25 });
  });
});
