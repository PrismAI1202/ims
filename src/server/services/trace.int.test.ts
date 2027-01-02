import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { addProof, podPos } from "./pod";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { completeDispatch, createDispatch, scanBox } from "./dispatch";
import { packBoxes } from "./fg";
import { bookProduction, saveBom } from "./production";
import { traceQuery, type FgTrace, type MaterialTrace } from "./trace";
import { setRule } from "./settings";
import { trace, type ChainView, type ListView } from "./trace-chain";
import { findCode, suggestCodes } from "./trace-find";
import { holdProduct, holdRecall, type RecallView } from "./trace-recall";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  await setRule("requireFirstQc", false, db); // parts go straight to a bin: First QC has its own tests (quality.int.test.ts)
  for (const t of [
    "ReturnableLedger", "FgBox", "DispatchLine", "Dispatch", "ProductionLotUse", "BookingConsumption", "ProductionBooking",
    "BomLine", "Bom", "QcInspection", "StockTransaction", "StockBalance", "Lot", "GrnLine", "Grn", "GateEntry",
    "PurchaseOrderLine", "PurchaseOrder", "DemandLine", "CustomerPo", "PlanSlot", "MaterialRequest", "Mould", "Machine", "Location", "Warehouse", "Customer", "Supplier", "Item",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);

  const mk = async (code: string, category: string, extra: Record<string, unknown> = {}) =>
    (await db.item.create({ data: { code, name: code, category: category as never, ...extra } })).id;
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const bin = await db.location.create({ data: { code: "A-01-01", rack: "A", shelf: "01", bin: "01", type: "STORAGE", warehouseId: wh.id } });
  const machine = await db.machine.create({ data: { code: "IMM-1", name: "90T" } });
  const mould = await db.mould.create({ data: { code: "MLD-1", name: "Clip", cavities: 4, runnerWeightG: 8 } });
  ids = {
    bin: bin.id, machine: machine.id,
    fg: await mk("FG-CLIP", "FG", { uom: "NOS" }),
    pp: await mk("RM-PP", "RM_RESIN", { polymerGrade: "PP" }),
    mb: await mk("MB-BLK", "RM_MASTERBATCH"),
    rg: await mk("RG-PP", "REGRIND", { polymerGrade: "PP" }),
    apex: (await db.customer.create({ data: { code: "APEX", name: "Apex Motors", segment: "AUTOMOTIVE", labelFormat: "OEM" } })).id,
    bright: (await db.customer.create({ data: { code: "BRIGHT", name: "Bright Home", segment: "NON_AUTOMOTIVE", labelFormat: "GENERIC" } })).id,
  };
  const sup = await db.supplier.create({ data: { code: "SUP", name: "PolyChem" } });
  ids.sup = sup.id;
  await saveBom({
    fgItemId: ids.fg, mouldId: mould.id, partWeightG: 10,
    lines: [{ itemId: ids.pp, kind: "RESIN", pct: 70 }, { itemId: ids.mb, kind: "MASTERBATCH", pct: 5 }, { itemId: ids.rg, kind: "REGRIND", pct: 25 }],
  }, db);
});

// A received, QC-approved raw material lot with a real GRN → PO → supplier chain.
async function receivedLot(itemId: string, heat: string, qty = 1000) {
  const po = await db.purchaseOrder.create({ data: { poNumber: `PO-${heat}`, supplierId: ids.sup, segment: "AUTOMOTIVE", status: "CLOSED" } });
  const poLine = await db.purchaseOrderLine.create({ data: { poId: po.id, itemId, qty, receivedQty: qty, price: 10 } });
  const gate = await db.gateEntry.create({ data: { entryNumber: `GE-${heat}`, poId: po.id, vehicleNumber: "MH12AB1", invoiceNumber: `INV-${heat}` } });
  const grn = await db.grn.create({ data: { grnNumber: `GRN-${heat}`, poId: po.id, gateEntryId: gate.id, coaUrl: `coa-${heat}.pdf` } });
  const gl = await db.grnLine.create({ data: { grnId: grn.id, poLineId: poLine.id } });
  const lot = await db.lot.create({ data: { lotNumber: `LOT-${heat}`, itemId, grnLineId: gl.id, supplierLotNo: heat, receivedQty: qty, qcStatus: "APPROVED" } });
  await db.qcInspection.create({ data: { lotId: lot.id, decision: "APPROVED", mfi: 12.5, moisturePct: 0.02 } });
  return lot;
}

async function produce(lots: { lotNumber: string; qty: number }[], opts: { shots?: number; good?: number } = {}) {
  const bom = await db.bom.findFirstOrThrow();
  const r = await bookProduction({
    bomId: bom.id, machineId: ids.machine, shift: "B", shots: opts.shots ?? 1000, goodParts: opts.good ?? 3800, rejectParts: 100, materialLots: lots,
  }, db);
  await db.lot.updateMany({ where: { pdiStatus: "PENDING" }, data: { pdiStatus: "RELEASED" } }); // these tests are about tracing, not final inspection
  return r;
}

describe("recording material lots on a booking", () => {
  it("stores which lots fed the run", async () => {
    const pp = await receivedLot(ids.pp, "HEAT-PP-1");
    const mb = await receivedLot(ids.mb, "HEAT-MB-1");
    const r = await produce([{ lotNumber: pp.lotNumber, qty: 30 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    expect(await db.productionLotUse.count({ where: { bookingId: r.booking.id } })).toBe(2);
  });

  it("rejects unknown lots, unapproved lots, lots outside the BOM and missing quantities", async () => {
    const pp = await receivedLot(ids.pp, "HEAT-PP-1");
    await expect(produce([{ lotNumber: "LOT-NOPE", qty: 1 }])).rejects.toThrow(/Unknown material lot/);
    await expect(produce([{ lotNumber: pp.lotNumber, qty: 0 }])).rejects.toThrow(/quantity used/);
    await db.lot.update({ where: { id: pp.id }, data: { qcStatus: "PENDING_QC" } });
    await expect(produce([{ lotNumber: pp.lotNumber, qty: 5 }])).rejects.toThrow(/PENDING_QC/);
    const other = await db.item.create({ data: { code: "RM-OTHER", name: "x", category: "RM_RESIN" } });
    const lot = await db.lot.create({ data: { lotNumber: "L-O", itemId: other.id, supplierLotNo: "S", receivedQty: 5, qcStatus: "APPROVED" } });
    await expect(produce([{ lotNumber: lot.lotNumber, qty: 5 }])).rejects.toThrow(/not part of this part's BOM/);
    expect(await db.productionBooking.count()).toBe(0);
  });

  it("when required, insists every resin and masterbatch is covered", async () => {
    const pp = await receivedLot(ids.pp, "HEAT-PP-1");
    const bom = await db.bom.findFirstOrThrow();
    const base = { bomId: bom.id, machineId: ids.machine, shift: "A" as const, shots: 100, goodParts: 300, rejectParts: 0, requireMaterialLots: true };
    await expect(bookProduction({ ...base }, db)).rejects.toThrow(/Scan the lot of RM-PP/);
    await expect(bookProduction({ ...base, materialLots: [{ lotNumber: pp.lotNumber, qty: 3 }] }, db)).rejects.toThrow(/Scan the lot of MB-BLK/);
    const mb = await receivedLot(ids.mb, "HEAT-MB-1");
    await expect(bookProduction({ ...base, materialLots: [{ lotNumber: pp.lotNumber, qty: 3 }, { lotNumber: mb.lotNumber, qty: 1 }] }, db)).resolves.toBeTruthy();
  });
});

describe("traceQuery: box back to supplier", () => {
  async function shipped() {
    const pp = await receivedLot(ids.pp, "HEAT-PP-1");
    const mb = await receivedLot(ids.mb, "HEAT-MB-1");
    const r = await produce([{ lotNumber: pp.lotNumber, qty: 30 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    const fgLot = await db.lot.findUniqueOrThrow({ where: { id: r.fgLotId! } });
    const [b1, b2] = await packBoxes({ lotNumber: fgLot.lotNumber, binCode: "A-01-01", customerId: ids.apex, qtyPerBox: 500, boxCount: 2 }, db);
    const [b3] = await packBoxes({ lotNumber: fgLot.lotNumber, binCode: "A-01-01", customerId: ids.bright, qtyPerBox: 300, boxCount: 1 }, db);
    const fgItem = ids.fg;
    const d = await createDispatch({ customerId: ids.apex, vehicleNumber: "MH12", lines: [{ itemId: fgItem, qty: 1000 }] }, db);
    await scanBox({ dispatchId: d.id, scan: b1.boxCode }, db);
    await scanBox({ dispatchId: d.id, scan: b2.boxCode }, db);
    await completeDispatch({ dispatchId: d.id }, db);
    return { pp, mb, r, fgLot, b1, b3, d };
  }

  it("answers: which machine, shift, mould, resin heat lot, supplier invoice and QC for this box?", async () => {
    const { b1, r } = await shipped();
    const t = (await traceQuery(b1.boxCode.toLowerCase(), db)) as FgTrace;
    expect(t.kind).toBe("FG");
    expect(t.box).toMatchObject({ boxCode: b1.boxCode, customer: "Apex Motors", status: "DISPATCHED" });
    expect(t.booking).toMatchObject({ number: r.booking.bookingNumber, shift: "B", machine: "IMM-1", mould: "MLD-1", good: 3800 });
    const pp = t.materials.find((m) => m.itemCode === "RM-PP")!;
    expect(pp).toMatchObject({ supplierLotNo: "HEAT-PP-1", qtyUsed: 30 });
    expect(pp.po).toEqual({ number: "PO-HEAT-PP-1", supplier: "PolyChem" });
    expect(pp.grn).toMatchObject({ number: "GRN-HEAT-PP-1", invoice: "INV-HEAT-PP-1", coa: "coa-HEAT-PP-1.pdf" });
    expect(pp.qc).toMatchObject({ decision: "APPROVED", mfi: 12.5 });
    expect(t.dispatches).toHaveLength(1);
    expect(t.dispatches[0]).toMatchObject({ customer: "Apex Motors", boxes: 1 }); // only this box's shipment, not the whole lot
    expect(t.warnings).toEqual([]);
  });

  it("recall: from a supplier heat number, finds every customer who got parts made from it", async () => {
    await shipped();
    const t = (await traceQuery("heat-pp-1", db)) as MaterialTrace;
    expect(t.kind).toBe("MATERIAL");
    expect(t.lots[0]).toMatchObject({ supplierLotNo: "HEAT-PP-1", supplier: "PolyChem", grn: "GRN-HEAT-PP-1" });
    expect(t.bookings).toHaveLength(1);
    expect(t.boxes).toHaveLength(3);
    const apex = t.customers.find((c) => c.name === "Apex Motors")!;
    const bright = t.customers.find((c) => c.name === "Bright Home")!;
    expect(apex).toMatchObject({ boxes: 2, qty: 1000, shipped: 1000 });
    expect(bright).toMatchObject({ boxes: 1, qty: 300, shipped: 0 }); // boxed but still in our stock
  });

  it("also resolves an internal lot number and a finished-goods lot or booking number", async () => {
    const { pp, fgLot, r } = await shipped();
    expect(((await traceQuery(pp.lotNumber, db)) as MaterialTrace).kind).toBe("MATERIAL");
    expect(((await traceQuery(fgLot.lotNumber, db)) as FgTrace).fgLot.lotNumber).toBe(fgLot.lotNumber);
    expect(((await traceQuery(r.booking.bookingNumber, db)) as FgTrace).kind).toBe("FG"); // not the regrind lot sharing that reference
  });

  it("says plainly when nothing matches", async () => {
    expect((await traceQuery("BX-NOPE", db)).kind).toBe("NONE");
    expect((await traceQuery("   ", db)).kind).toBe("NONE");
  });
});

describe("traceability gaps are warned about, not hidden", () => {
  it("warns when a run didn't record its material lots", async () => {
    const r = await produce([]);
    const fgLot = await db.lot.findUniqueOrThrow({ where: { id: r.fgLotId! } });
    const t = (await traceQuery(fgLot.lotNumber, db)) as FgTrace;
    expect(t.materials).toEqual([]);
    expect(t.warnings[0]).toMatch(/no material lots recorded/);
  });

  it("warns when a lot has no production use yet", async () => {
    const pp = await receivedLot(ids.pp, "HEAT-IDLE");
    const t = (await traceQuery("HEAT-IDLE", db)) as MaterialTrace;
    expect(t.bookings).toEqual([]);
    expect(t.warnings[0]).toMatch(/No production run has recorded using this material/);
    expect(t.lots[0].lotNumber).toBe(pp.lotNumber);
  });
});

describe("regrind chains back to the run that made it", () => {
  it("follows regrind to the original resin lot, and forward from that resin through the regrind", async () => {
    const pp = await receivedLot(ids.pp, "HEAT-PP-1");
    const mb = await receivedLot(ids.mb, "HEAT-MB-1");
    const first = await produce([{ lotNumber: pp.lotNumber, qty: 30 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    const regrind = await db.lot.findUniqueOrThrow({ where: { id: first.regrindLotId! } });

    // second run uses the regrind from the first plus a fresh resin lot
    const pp2 = await receivedLot(ids.pp, "HEAT-PP-2");
    const second = await produce([{ lotNumber: pp2.lotNumber, qty: 20 }, { lotNumber: mb.lotNumber, qty: 2 }, { lotNumber: regrind.lotNumber, qty: 8 }]);
    const fg2 = await db.lot.findUniqueOrThrow({ where: { id: second.fgLotId! } });

    const back = (await traceQuery(fg2.lotNumber, db)) as FgTrace;
    const rg = back.materials.find((m) => m.itemCode === "RG-PP")!;
    expect(rg.regrindFrom?.bookingNumber).toBe(first.booking.bookingNumber);
    expect(rg.regrindFrom?.materials.map((m) => m.supplierLotNo).sort()).toEqual(["HEAT-MB-1", "HEAT-PP-1"]);

    // recall HEAT-PP-1: it reached run 1 directly and run 2 through regrind
    const fwd = (await traceQuery("HEAT-PP-1", db)) as MaterialTrace;
    expect(fwd.bookings.map((b) => b.number).sort()).toEqual([first.booking.bookingNumber, second.booking.bookingNumber].sort());
  });
});

// ───────── The Traceability screen: one sequence from the customer's PO to the proof of delivery ─────────

describe("the sequence from PO to POD", () => {
  /** Two orders from Apex, a run, three boxes, and a load of 1000 parts that fills the older order. */
  async function story() {
    const due = (d: string) => new Date(`${d}T00:00:00Z`);
    await db.demandLine.create({ data: { customerId: ids.apex, fgItemId: ids.fg, qty: 1000, dueDate: due("2026-12-10"), customerRef: "CPO-0871", type: "FIRM" } });
    await db.demandLine.create({ data: { customerId: ids.apex, fgItemId: ids.fg, qty: 500, dueDate: due("2026-12-20"), customerRef: "CPO-0900", type: "FIRM" } });
    const pp = await receivedLot(ids.pp, "HEAT-PP-1"), mb = await receivedLot(ids.mb, "HEAT-MB-1");
    const mr = await db.materialRequest.create({ data: { requestNumber: "MR-5521", machineId: ids.machine, status: "ISSUED", lines: { create: { itemId: ids.pp, qty: 30, issuedQty: 30 } } }, include: { lines: true } });
    await db.issueLine.create({ data: { requestLineId: mr.lines[0].id, lotId: pp.id, qty: 30, slipNumber: "IS-1", fifoOverrideReason: "Older sack torn" } });
    const r = await produce([{ lotNumber: pp.lotNumber, qty: 30 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    const lot = await db.lot.findUniqueOrThrow({ where: { id: r.fgLotId! } });
    const boxes = await packBoxes({ lotNumber: lot.lotNumber, binCode: "A-01-01", customerId: ids.apex, qtyPerBox: 500, boxCount: 3 }, db);
    const d = await createDispatch({ customerId: ids.apex, vehicleNumber: "MH12", lines: [{ itemId: ids.fg, qty: 1000 }] }, db);
    await scanBox({ dispatchId: d.id, scan: boxes[0].boxCode }, db);
    await scanBox({ dispatchId: d.id, scan: boxes[1].boxCode }, db);
    await completeDispatch({ dispatchId: d.id }, db);
    return { pp, r, lot, boxes, d };
  }
  const chain = async (q: string, opts = {}) => { const t = await trace(q, opts, db); expect(t.kind).toBe("CHAIN"); return t as ChainView; };
  const here = (t: ChainView) => t.stages.find((s) => s.here)?.name;

  it("lands every code on the same run, with its own stage marked", async () => {
    const { r, lot, boxes, d } = await story();
    for (const [code, stage] of [
      ["CPO-0871", "Customer PO"], ["GRN-HEAT-PP-1", "IQC & material receipt"], ["INV-HEAT-PP-1", "IQC & material receipt"], ["MR-5521", "MR slip & issue"], ["IS-1", "MR slip & issue"],
      [r.booking.bookingNumber, "Production run"], [lot.lotNumber, "Final QC & packing"], [boxes[0].boxCode.toLowerCase(), "Final QC & packing"], [d.dcNumber, "Dispatch"],
    ]) {
      const t = await chain(code);
      expect([code, here(t)]).toEqual([code, stage]);
      expect(t.stages[5].doc).toBe(r.booking.bookingNumber);
      expect(t.stages).toHaveLength(12);
    }
  });

  it("gives each QC report, and a lot still waiting for First QC, as an answer to open in its stage", async () => {
    const { lot } = await story();
    const report = await db.qcInspection.create({ data: { lotId: lot.id, stage: "FIRST_QC", decision: "APPROVED", reportNumber: "QR-T-1", passQty: 1500, failQty: 0 } });
    const qa = (t: ChainView) => t.stages.find((x) => x.name === "First QC")!.facts.flatMap((f) => (f.qa ? [f.qa] : []));
    expect(qa(await chain(lot.lotNumber))).toEqual([{ stage: "FIRST_QC", id: report.id }]);
    await db.lot.update({ where: { id: lot.id }, data: { qcStatus: "PENDING_QC" } });
    expect(qa(await chain(lot.lotNumber))).toEqual([{ stage: "FIRST_QC", id: lot.lotNumber, waits: true }]);
  });

  it("lists the bins the material was put in, and what is there now", async () => {
    const { pp } = await story(), item = await db.item.findUniqueOrThrow({ where: { id: pp.itemId } }), wh = await db.warehouse.findFirstOrThrow();
    const mine = async () => (await chain("MR-5521")).stages[3].binned?.filter((b) => b.code === item.code);
    const before = await mine(), other = await db.location.create({ data: { warehouseId: wh.id, code: "Z-09-09", rack: "Z", shelf: "09", bin: "09", type: "STORAGE" } });
    await db.stockTransaction.create({ data: { type: "TRANSFER", lotId: pp.id, locationId: other.id, qty: 25 } });
    await db.stockTransaction.create({ data: { type: "ADJUST", refType: "STOCK_COUNT", lotId: pp.id, locationId: other.id, qty: 3 } }); // found in a count, not put away
    await db.stockBalance.create({ data: { lotId: pp.id, locationId: other.id, qty: 28 } });
    expect(await mine()).toEqual([...(before ?? []), { code: item.code, name: item.name, uom: item.uom, bin: "Z-09-09", putIn: 25, now: 28 }]);
  });

  it("lists what the slip issued and what is still to come back", async () => {
    const { pp } = await story();
    const issued = async () => (await chain("MR-5521")).stages[4].issued;
    expect(await issued()).toMatchObject([{ issued: 30, returned: 0, withProduction: 0, toReturn: 0 }]); // the run used all 30
    const line = await db.issueLine.findFirstOrThrow({ where: { lotId: pp.id } });
    await db.issueLine.update({ where: { id: line.id }, data: { qty: 50 } });
    expect(await issued()).toMatchObject([{ issued: 50, returned: 0, toReturn: 20 }]);
    await db.stockTransaction.create({ data: { type: "RETURN", refType: "MACHINE_RETURN", refId: "IS-1", lotId: pp.id, qty: 15 } });
    expect(await issued()).toMatchObject([{ issued: 50, returned: 15, toReturn: 5 }]);
    // Something on the same slip that the run never recorded is listed too.
    const extra = await receivedLot(ids.mb, "HEAT-MB-9");
    await db.issueLine.create({ data: { requestLineId: line.requestLineId, lotId: extra.id, qty: 4, slipNumber: "IS-1" } });
    expect(await issued()).toMatchObject([{ issued: 50, toReturn: 5 }, { issued: 4, returned: 0, toReturn: 4 }]);
  });

  it("works out the PO by shipping order, and says so", async () => {
    const { lot } = await story();
    const t = await chain(lot.lotNumber);
    expect(t.stages[0]).toMatchObject({ doc: "CPO-0871", state: "done" });
    expect(t.stages[0].notes[0].text).toMatch(/shipping order/);
    expect(t.stages[10]).toMatchObject({ state: "active" });
    expect(t.stages[4].notes.some((n) => n.text.includes("Older sack torn"))).toBe(true);
    expect(t.stages[2].materials.map((m) => m.source)).toEqual(["HEAT-MB-1", "HEAT-PP-1"]);
    expect(t.flow.find((f) => f.key === "shipped")!.qty).toBe(1000);
    expect(t.flow.map((f) => [f.key, f.qty])).toEqual([["shipped", 1000], ["process", 2800], ["rejected", 100]]); // its bin is not in the FG store; a part-shipped run with rejects adds up to the 3,900 made
  });

  it("lists every delivery of the PO, with when it is due and whether it is on time", async () => {
    const { lot } = await story();
    const other = await db.item.create({ data: { code: "FG-B", name: "Bracket", category: "FG", uom: "NOS" } });
    await db.demandLine.create({ data: { customerId: ids.apex, fgItemId: other.id, qty: 200, dueDate: new Date("2099-01-01"), customerRef: "CPO-0871", type: "FIRM" } });
    await db.demandLine.create({ data: { customerId: ids.apex, fgItemId: other.id, qty: 900, dueDate: new Date("2099-02-01"), customerRef: "CPO-0871", type: "FORECAST" } });
    const s = (await chain("CPO-0871", { part: "FG-CLIP" })).stages[0];
    expect(s.facts.map((f) => [f.label, f.value])).toEqual([["Customer", "Apex Motors"], ["Distinct FG ordered", "2"]]);
    expect(s.deliveries!.map((d) => [d.code, d.due, d.qty, d.delivered, d.status, d.on])).toEqual([
      ["FG-B", "2099-01-01", 200, 0, "Not planned", false], ["FG-CLIP", "2026-12-10", 1000, 1000, expect.stringMatching(/Overdue|On time/), true]]);
    expect((await chain(lot.lotNumber)).stages[0].deliveries!.find((d) => d.on)!.code).toBe("FG-CLIP");
  });

  it("says parts came from stock when no run was planned for the PO, and names the job when one was", async () => {
    const { r } = await story();
    const plan = async () => (await chain("CPO-0871")).stages[1];
    expect(await plan()).toMatchObject({ doc: "Picked from available stock", state: "done", notes: [{ text: expect.stringContaining("No production run was planned specifically for CPO-0871") }] });
    const [mine, other] = await Promise.all(["CPO-0871", "CPO-0900"].map((customerRef) => db.demandLine.findFirstOrThrow({ where: { customerRef } })));
    // The job was long before the booking: the booking's own link counts, not the dates.
    const job = await db.planSlot.create({ data: { machineId: ids.machine, fgItemId: ids.fg, kind: "JOB", qty: 3800, startAt: new Date("2026-01-01"), endAt: new Date("2026-01-02"), demandLineId: mine.id } });
    await db.productionBooking.update({ where: { id: r.booking.id }, data: { planSlotId: job.id } });
    expect((await plan()).doc).toMatch(/^IMM-1/);
    expect((await plan()).notes).toEqual([]);
    await db.planSlot.update({ where: { id: job.id }, data: { demandLineId: other.id } });
    expect((await plan()).facts).toContainEqual({ label: "That run was planned for", value: "CPO-0900", q: "CPO-0900" });
    await db.planSlot.update({ where: { id: job.id }, data: { demandLineId: null, forStock: true } });
    expect((await plan()).facts).toContainEqual({ label: "That run was planned for", value: "Stock" });
  });

  it("never claims a delivery it has no proof of", async () => {
    const { lot } = await story();
    const pod = (await chain(lot.lotNumber)).stages[11];
    expect(pod.state).not.toBe("done");
    expect(pod.doc).toBe("No proof of delivery recorded");
  });

  it("shows the proof of delivery on the load it was signed for", async () => {
    const { lot, d } = await story(), [po] = (await podPos(db)).filter((p) => p.poNumber === "CPO-0871");
    await addProof({ poKey: po.key, dispatchIds: [d.id], number: "R-77", receivedOn: new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10), fileRef: `file:${randomUUID()}.pdf` }, db);
    const t = await chain(lot.lotNumber);
    expect(t.stages[11]).toMatchObject({ doc: "R-77", state: "active" }); // the rest of the run is still here
    expect(t.stages[11].facts[0].href).toMatch(/^\/api\/v1\/files\//);
    expect(t.stages[11].notes).toEqual([]);
  });

  it("shows an order nothing was made for, with the stages to come", async () => {
    await db.demandLine.create({ data: { customerId: ids.bright, fgItemId: ids.fg, qty: 50, dueDate: new Date(), customerRef: "NEW 1", type: "FIRM" } });
    const t = await chain("new 1");
    expect(t.stages.map((s) => s.state)).toEqual(["done", "next", ...Array(10).fill("todo")]);
    expect(t.hold).toBeNull();
  });

  it("asks which customer when two use the same PO number", async () => {
    for (const customerId of [ids.apex, ids.bright]) await db.demandLine.create({ data: { customerId, fgItemId: ids.fg, qty: 50, dueDate: new Date(), customerRef: "PO-1", type: "FIRM" } });
    const t = (await trace("PO-1", {}, db)) as ListView;
    expect(t.kind).toBe("LIST");
    expect(t.groups[0].rows).toHaveLength(2);
    expect((await chain("PO-1", { po: `${ids.bright}|PO-1` })).stages[0].who).toBe("Bright Home");
  });

  it("lists where a part or a material is", async () => {
    await story();
    expect((await trace("FG-CLIP", {}, db)) as ListView).toMatchObject({ kind: "LIST", type: "FG part" });
    const rm = (await trace("rm-pp", {}, db)) as ListView;
    expect(rm.groups.find((g) => g.title === "Supplier POs")!.rows[0].code).toBe("PO-HEAT-PP-1");
  });

  it("reads % and _ as typed, not as wildcards", async () => {
    await story();
    expect(await findCode("%", db)).toBeNull();
    expect(await findCode("CPO_0871", db)).toBeNull();
    expect(await suggestCodes("%%", db)).toEqual([]);
    expect((await suggestCodes("heat-pp", db)).map((s) => s.type)).toContain("Heat lot");
  });
});

describe("recall check and QA hold", () => {
  async function twoRuns() {
    const pp = await receivedLot(ids.pp, "HEAT-PP-1"), mb = await receivedLot(ids.mb, "HEAT-MB-1");
    const first = await produce([{ lotNumber: pp.lotNumber, qty: 30 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    const regrind = await db.lot.findUniqueOrThrow({ where: { id: first.regrindLotId! } });
    const pp2 = await receivedLot(ids.pp, "HEAT-PP-2");
    const second = await produce([{ lotNumber: pp2.lotNumber, qty: 20 }, { lotNumber: mb.lotNumber, qty: 2 }, { lotNumber: regrind.lotNumber, qty: 8 }]);
    await db.stockBalance.create({ data: { lotId: pp.id, locationId: ids.bin, qty: 900 } });
    return { pp, first, second, regrind };
  }
  const pdi = async (id: string) => (await db.lot.findUniqueOrThrow({ where: { id } })).pdiStatus;

  it("follows a heat number and its supplier PO to every run, also through regrind", async () => {
    const { first, second } = await twoRuns();
    for (const q of ["heat-pp-1", "PO-HEAT-PP-1", "LOT-HEAT-PP-1"]) {
      const t = (await trace(q, {}, db)) as RecallView;
      expect(t.kind).toBe("RECALL");
      expect(t.lots.map((x) => x.run).sort()).toEqual([first.booking.bookingNumber, second.booking.bookingNumber].sort());
      expect(t.lots.map((x) => [x.run, x.regrind.length > 0])).toEqual(expect.arrayContaining([[first.booking.bookingNumber, false], [second.booking.bookingNumber, true]]));
      expect(t.sources.map((x) => x.left)).toEqual(["900 KG"]);
      expect(t.regrind?.lots).toBe(2);
    }
  });

  it("follows an insert taken out of rejects into the run that used it again, and only for that insert", async () => {
    const ins = await db.item.create({ data: { code: "INS-R", name: "Insert", category: "BOP", uom: "NOS" } });
    const heat = await receivedLot(ins.id, "HEAT-INS"), pp = await receivedLot(ids.pp, "HEAT-PP-7"), mb = await receivedLot(ids.mb, "HEAT-MB-7"), pp2 = await receivedLot(ids.pp, "HEAT-PP-8");
    const first = await produce([{ lotNumber: pp.lotNumber, qty: 30 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    const second = await produce([{ lotNumber: pp2.lotNumber, qty: 30 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    const back = await db.lot.create({ data: { lotNumber: "LOT-BACK", itemId: ins.id, supplierLotNo: first.booking.bookingNumber, receivedQty: 8, qcStatus: "APPROVED", returnSource: "FIRST_QC" } });
    await db.productionLotUse.createMany({ data: [{ bookingId: first.booking.id, lotId: heat.id, qty: 10 }, { bookingId: second.booking.id, lotId: back.id, qty: 8 }] });
    const runs = async (q: string) => ((await trace(q, {}, db)) as RecallView).lots.map((x) => x.run).sort();
    expect(await runs("HEAT-INS")).toEqual([first.booking.bookingNumber, second.booking.bookingNumber].sort());
    expect(((await trace("HEAT-INS", {}, db)) as RecallView).regrind?.what).toContain("bought-out parts taken out of rejects");
    expect(await runs("HEAT-PP-7")).toEqual([first.booking.bookingNumber]);
  });

  it("counts packs split off a lot as that lot", async () => {
    const pp = await receivedLot(ids.pp, "HEAT-PP-9"), mb = await receivedLot(ids.mb, "HEAT-MB-9");
    const pack = await db.lot.create({ data: { lotNumber: "LOT-HEAT-PP-9-P01", itemId: ids.pp, parentLotId: pp.id, grnLineId: pp.grnLineId, supplierLotNo: "HEAT-PP-9", receivedQty: 25, qcStatus: "APPROVED" } });
    const r = await produce([{ lotNumber: pack.lotNumber, qty: 20 }, { lotNumber: mb.lotNumber, qty: 1 }]);
    expect(((await trace("HEAT-PP-9", {}, db)) as RecallView).lots.some((x) => x.run === r.booking.bookingNumber)).toBe(true);
  });

  it("says which material lot each product lot came from, and where it is now", async () => {
    const a = await receivedLot(ids.pp, "HEAT-A"), b = await receivedLot(ids.pp, "HEAT-B"), mb = await receivedLot(ids.mb, "HEAT-MB-1");
    const grn = (await db.grnLine.findUniqueOrThrow({ where: { id: a.grnLineId! } })).grnId;
    await db.grnLine.update({ where: { id: b.grnLineId! }, data: { grnId: grn } }); // both came on one truck
    const onlyA = await produce([{ lotNumber: a.lotNumber, qty: 30 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    const both = await produce([{ lotNumber: a.lotNumber, qty: 10 }, { lotNumber: b.lotNumber, qty: 20 }, { lotNumber: mb.lotNumber, qty: 2 }]);
    const lot = await db.lot.findUniqueOrThrow({ where: { id: onlyA.fgLotId! } });
    const [box] = await packBoxes({ lotNumber: lot.lotNumber, binCode: "A-01-01", customerId: ids.apex, qtyPerBox: 500, boxCount: 1 }, db);
    await packBoxes({ lotNumber: lot.lotNumber, binCode: "A-01-01", customerId: ids.bright, qtyPerBox: 500, boxCount: 1 }, db);
    const d = await createDispatch({ customerId: ids.apex, vehicleNumber: "MH12", lines: [{ itemId: ids.fg, qty: 500 }] }, db);
    await scanBox({ dispatchId: d.id, scan: box.boxCode }, db);
    await completeDispatch({ dispatchId: d.id }, db);

    const t = (await trace("GRN-HEAT-A", { recall: true }, db)) as RecallView;
    const srcOf = (run: string) => t.lots.find((x) => x.run === run)!.src.map((i) => t.sources[i].heat).sort();
    expect([srcOf(onlyA.booking.bookingNumber), srcOf(both.booking.bookingNumber)]).toEqual([["HEAT-A"], ["HEAT-A", "HEAT-B"]]);
    const sent = t.lots.find((x) => x.lot === lot.lotNumber)!;
    expect(sent).toMatchObject({ shipped: 500, here: 3300, chip: "Part shipped", sentTo: ["Apex Motors"], canHold: true });
    expect(sent.customers.sort()).toEqual(["Apex Motors", "Bright Home"]);
    expect(sent.where).toContain(d.dcNumber);
  });

  it("holds product and material that haven't left, with or without what came through regrind", async () => {
    const { pp, first, second } = await twoRuns();
    await expect(holdRecall({ code: "HEAT-PP-1", reason: " ", regrind: true, materials: true }, db)).rejects.toThrow(/Say why/);
    await holdRecall({ code: "HEAT-PP-1", reason: "Wrong MFI", regrind: false, materials: true }, db);
    expect([await pdi(first.fgLotId!), await pdi(second.fgLotId!)]).toEqual(["HOLD", "RELEASED"]);
    expect(await db.lot.findUniqueOrThrow({ where: { id: pp.id } })).toMatchObject({ qcStatus: "PENDING_QC", pdiNote: "Wrong MFI" });
    await holdRecall({ code: "HEAT-PP-1", reason: "Wrong MFI", regrind: true, materials: true }, db);
    expect(await pdi(second.fgLotId!)).toBe("HOLD");
    await expect(holdRecall({ code: "HEAT-PP-1", reason: "Again", regrind: true, materials: true }, db)).rejects.toThrow(/Nothing is left/);
  });

  it("leaves material alone for someone who can't inspect it", async () => {
    const { pp } = await twoRuns();
    await holdRecall({ code: "HEAT-PP-1", reason: "Wrong MFI", regrind: true, materials: false }, db);
    expect((await db.lot.findUniqueOrThrow({ where: { id: pp.id } })).qcStatus).toBe("APPROVED");
  });

  it("refuses to hold a lot that is on a truck being loaded, and a held box can't be loaded", async () => {
    const { first } = await twoRuns();
    const lot = await db.lot.findUniqueOrThrow({ where: { id: first.fgLotId! } });
    const [a, b] = await packBoxes({ lotNumber: lot.lotNumber, binCode: "A-01-01", customerId: ids.apex, qtyPerBox: 500, boxCount: 2 }, db);
    const d = await createDispatch({ customerId: ids.apex, vehicleNumber: "MH12", lines: [{ itemId: ids.fg, qty: 1000 }] }, db);
    await scanBox({ dispatchId: d.id, scan: a.boxCode }, db);
    await expect(holdProduct({ lotNumber: lot.lotNumber, reason: "Complaint" }, db)).rejects.toThrow(/being loaded/);
    expect((await holdRecall({ code: "HEAT-PP-1", reason: "Complaint", regrind: true, materials: true }, db)).loading[0]).toContain(d.dcNumber);
    await db.fgBox.update({ where: { id: a.id }, data: { dispatchId: null } });
    await holdProduct({ lotNumber: lot.lotNumber, reason: "Complaint" }, db);
    await expect(scanBox({ dispatchId: d.id, scan: b.boxCode }, db)).rejects.toThrow(/on hold/);
    expect(((await trace(lot.lotNumber, {}, db)) as ChainView).held).toMatchObject({ reason: "Complaint" });
  });
});
