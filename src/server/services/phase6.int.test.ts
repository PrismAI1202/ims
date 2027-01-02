import { PrismaClient } from "@prisma/client";
import { coverPart, ordersOf } from "@/lib/plan-orders";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createGrn, createMaterialRequest, createPurchaseOrder, issueStock, recordQc } from "./inventory";
import { addGrade, addItemGrades, createGroup, decideGrade, gradeItemsOf, listGroups, moveGrade, moveGradeUp, reopenGrade, updateGroup } from "./equivalents";
import { completePm, logRepair, machinePmRows, machineReliability, mouldRows, PM_CHECKS, recordMachinePm } from "./maintenance";
import { updateMachine } from "./masters";
import { blockMachine, closePlanGaps, importPlan, machineHours, moveJob, parseDay, placeJobs, planBoard, planContext, planJobs, removeJob, setMouldChange, setPlanOee, updateJob } from "./planning";
import { BLANK_ROW, readPlanRows } from "@/lib/plan-sheet";
import { readCells } from "./customer-po-file";
import { planWorkbook } from "./plan-file";
import { dayStart, HOUR } from "@/lib/plant-time";
import { jobsAtRisk } from "./plan-deliveries";
import { productionPlan } from "./job-run";
import { markPoAccepted, markPoSent } from "./purchase";
import { askForJob, askForJobs, cancelRequest, editRequest, findRun, jobLabels, jobMaterials, loadPlan } from "./job-materials";
import { logDowntime } from "./downtime";
import { computeMetrics } from "./metrics";
import { getShiftMinutes, setShiftMinutes } from "./settings";
import { bookProduction, plannedPoWeek, saveBom } from "./production";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;
const NOW = new Date("2026-10-21T10:00:00.000Z"); // a Wednesday

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of [
    "Downtime", "PmRecord", "RepairTicket", "PlanSlot", "EquivalentGrade", "EquivalentGroup", "AppSetting", "DemandLine", "DemandImport",
    "BookingConsumption", "ProductionBooking", "BomLine", "Bom", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder",
    "StockTransaction", "StockBalance", "QcInspection", "Lot", "Mould", "Machine", "Location", "Warehouse", "Item", "Supplier", "Customer",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);

  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const stg = await db.location.create({ data: { code: "STG-01", rack: "STG", shelf: "01", bin: "01", type: "STAGING", warehouseId: wh.id } });
  const bin = await db.location.create({ data: { code: "A-01-01", rack: "A", shelf: "01", bin: "01", type: "STORAGE", warehouseId: wh.id } });
  const sA = await db.supplier.create({ data: { code: "S-A", name: "Vendor A", leadTimeDays: 7 } });
  const sB = await db.supplier.create({ data: { code: "S-B", name: "Vendor B", leadTimeDays: 12 } });
  const pp = await db.item.create({ data: { code: "RM-PP", name: "PP Homo", category: "RM_RESIN", polymerGrade: "PP", minStock: 100, maxRegrindPct: 25 } });
  const mb = await db.item.create({ data: { code: "MB-BLK", name: "Black masterbatch 40%", category: "RM_MASTERBATCH" } });
  const mbGrey = await db.item.create({ data: { code: "MB-GRY", name: "Grey MB RAL 7035", category: "RM_MASTERBATCH" } });
  const rg = await db.item.create({ data: { code: "RG-PP", name: "PP regrind", category: "REGRIND", polymerGrade: "PP" } });
  const fgA = await db.item.create({ data: { code: "FG-A", name: "Part A", category: "FG", uom: "NOS" } });
  const fgB = await db.item.create({ data: { code: "FG-B", name: "Part B", category: "FG", uom: "NOS" } });
  const small = await db.machine.create({ data: { code: "M-01", name: "80T", tonnage: 80 } });
  const big = await db.machine.create({ data: { code: "M-07", name: "180T", tonnage: 180 } });
  const mouldA = await db.mould.create({ data: { code: "MD-A", name: "A", cavities: 4, idealCycleSec: 20, minTonnage: 150, openingShots: 1000, pmIntervalShots: 50000, machineId: big.id } });
  const mouldB = await db.mould.create({ data: { code: "MD-B", name: "B", cavities: 2, idealCycleSec: 30, machineId: big.id } });
  await saveBom({ fgItemId: fgA.id, mouldId: mouldA.id, partWeightG: 6, lines: [
    { itemId: pp.id, kind: "RESIN", pct: 82 }, { itemId: rg.id, kind: "REGRIND", pct: 15 }, { itemId: mb.id, kind: "MASTERBATCH", pct: 3 } ] }, db);
  await saveBom({ fgItemId: fgB.id, mouldId: mouldB.id, partWeightG: 6, lines: [
    { itemId: pp.id, kind: "RESIN", pct: 95 }, { itemId: rg.id, kind: "REGRIND", pct: 3 }, { itemId: mbGrey.id, kind: "MASTERBATCH", pct: 2 } ] }, db);
  ids = { stg: stg.id, bin: bin.id, sA: sA.id, sB: sB.id, pp: pp.id, fgA: fgA.id, fgB: fgB.id, small: small.id, big: big.id, mouldA: mouldA.id, mouldB: mouldB.id };
});

/** Raw material in the stores: a job can't be planned without it. */
const stockUp = async (code: string, qty: number) => {
  const item = await db.item.findUniqueOrThrow({ where: { code } });
  await db.lot.create({ data: { lotNumber: `T-${code}`, itemId: item.id, supplierLotNo: "T", receivedQty: qty, qcStatus: "APPROVED", balances: { create: { locationId: ids.bin, qty } } } });
};
const stockAll = async () => { for (const c of ["RM-PP", "MB-BLK", "MB-GRY"]) await stockUp(c, 1000); };

describe("equivalent groups", () => {
  it("creates a group once per item and enforces the grade workflow", async () => {
    const g = await createGroup({ name: "PP Homopolymer MFI 12", itemId: ids.pp, spec: "MFI 11–13, H2O ≤ 0.05%" }, db);
    expect(g.code).toBe("EQ-RM-001");
    await expect(createGroup({ name: "again", itemId: ids.pp }, db)).rejects.toThrow(/already has the group/);

    await expect(addGrade({ groupId: g.id, gradeName: "H110", supplierId: ids.sA }, db)).rejects.toThrow(/datasheet/i);
    const a = await addGrade({ groupId: g.id, gradeName: "H110", supplierId: ids.sA, datasheetRef: "file:ds-a" }, db);
    const b = await addGrade({ groupId: g.id, gradeName: "PH-12N", supplierId: ids.sB, datasheetRef: "file:ds-b", trialRef: "file:t-b" }, db);
    await expect(addGrade({ groupId: g.id, gradeName: "H110", supplierId: ids.sA, datasheetRef: "x" }, db)).rejects.toThrow(/already in this group/);
    expect(a.status).toBe("PENDING_QA");

    await decideGrade({ gradeId: a.id, decision: "APPROVE_ALL" }, db);
    await decideGrade({ gradeId: b.id, decision: "APPROVE_NON_AUTO" }, db);
    await expect(decideGrade({ gradeId: a.id, decision: "REJECT" }, db)).rejects.toThrow(/already approved/);

    let [view] = await listGroups(db);
    expect(view.grades.map((x) => [x.gradeName, x.rank, x.autoApproved])).toEqual([["H110", 1, true], ["PH-12N", 2, false]]);
    expect(view.warning).toBe("");
    await moveGradeUp(b.id, db);
    [view] = await listGroups(db);
    expect(view.grades.map((x) => x.gradeName)).toEqual(["PH-12N", "H110"]);
  });

  it("moves a grade up and down, and stops at both ends", async () => {
    const g = await createGroup({ name: "PP", itemId: ids.pp }, db), made: string[] = [];
    for (const gradeName of ["One", "Two", "Three"]) {
      const x = await addGrade({ groupId: g.id, gradeName, supplierId: ids.sA, datasheetRef: "f" }, db);
      await decideGrade({ gradeId: x.id, decision: "APPROVE_ALL" }, db); made.push(x.id);
    }
    const order = async () => (await listGroups(db))[0].grades.map((x) => x.gradeName).join();
    await moveGrade({ gradeId: made[0], dir: "up" }, db); expect(await order()).toBe("One,Two,Three");
    await moveGrade({ gradeId: made[2], dir: "down" }, db); expect(await order()).toBe("One,Two,Three");
    await moveGrade({ gradeId: made[0], dir: "down" }, db); expect(await order()).toBe("Two,One,Three");
    await moveGrade({ gradeId: made[2], dir: "up" }, db); expect(await order()).toBe("Two,Three,One");
  });

  it("needs a reason to reject, and keeps it", async () => {
    const g = await createGroup({ name: "PP", itemId: ids.pp }, db);
    const x = await addGrade({ groupId: g.id, gradeName: "H110", supplierId: ids.sA, datasheetRef: "typed reference" }, db);
    await expect(decideGrade({ gradeId: x.id, decision: "REJECT", reason: " " }, db)).rejects.toMatchObject({ message: "Say why the grade is rejected.", fields: ["reason"] });
    await expect(decideGrade({ gradeId: x.id, decision: "" as "REJECT" }, db)).rejects.toThrow("Choose a decision.");
    await decideGrade({ gradeId: x.id, decision: "REJECT", reason: " Too brittle " }, db);
    expect((await listGroups(db))[0].grades[0]).toMatchObject({ status: "REJECTED", decisionNote: "Too brittle", datasheetUrl: null, inBoms: [] });
    await expect(moveGrade({ gradeId: x.id, dir: "up" }, db)).rejects.toThrow(/Only an approved grade/);
  });

  it("lets QA reopen a decision with a reason, and decide again", async () => {
    const g = await createGroup({ name: "PP", itemId: ids.pp }, db), one = async () => (await listGroups(db))[0].grades[0];
    const x = await addGrade({ groupId: g.id, gradeName: "H110", supplierId: ids.sA, datasheetRef: "f" }, db);
    await expect(reopenGrade({ gradeId: x.id, reason: "New datasheet" }, db)).rejects.toThrow(/already waiting/);
    await decideGrade({ gradeId: x.id, decision: "APPROVE_ALL" }, db);
    await expect(reopenGrade({ gradeId: x.id, reason: "" }, db)).rejects.toMatchObject({ fields: ["reason"] });
    await reopenGrade({ gradeId: x.id, reason: "Failed on the line" }, db);
    expect(await one()).toMatchObject({ status: "PENDING_QA", autoApproved: false, decisionNote: "Failed on the line" });
    await decideGrade({ gradeId: x.id, decision: "REJECT", reason: "Too brittle" }, db);
    await reopenGrade({ gradeId: x.id, reason: "New trial report" }, db);
    expect(await one()).toMatchObject({ status: "PENDING_QA", decisionNote: "New trial report" });
    await decideGrade({ gradeId: x.id, decision: "APPROVE_NON_AUTO" }, db);
    expect(await one()).toMatchObject({ status: "APPROVED", autoApproved: false, decisionNote: null });
  });

  it("renames a group and its values, and says which BOMs use the material and how much they let a stand-in take", async () => {
    const g = await createGroup({ name: "PP", itemId: ids.pp, spec: "MFI 10" }, db), x = await addGrade({ groupId: g.id, gradeName: "H110", supplierId: ids.sA, datasheetRef: "f" }, db);
    await decideGrade({ gradeId: x.id, decision: "APPROVE_ALL" }, db);
    const bom = await db.bom.findUniqueOrThrow({ where: { fgItemId: ids.fgA } });
    await db.bomAlternate.create({ data: { bomId: bom.id, kind: "GRADE", forItemId: ids.pp, gradeId: x.id, maxPct: 25 } });
    await expect(updateGroup({ groupId: g.id, name: " ", spec: "" }, db)).rejects.toThrow(/name/);
    await updateGroup({ groupId: g.id, name: "PP homo", spec: "MFI 10, , UL94 V0,MFI 10" }, db);
    const [view] = await listGroups(db);
    expect(view).toMatchObject({ name: "PP homo", spec: ["MFI 10", "UL94 V0"] });
    expect(view.uses.map((u) => [u.code, u.allowed, u.maxPct])).toEqual([["FG-A", true, 25], ["FG-B", false, null]]);
  });

  it("derives each grade's stock from lots received from that vendor", async () => {
    const g = await createGroup({ name: "PP", itemId: ids.pp }, db);
    for (const [supplierId, gradeName] of [[ids.sA, "H110"], [ids.sB, "PH-12N"]] as const) {
      const grade = await addGrade({ groupId: g.id, gradeName, supplierId, datasheetRef: "f" }, db);
      await decideGrade({ gradeId: grade.id, decision: "APPROVE_ALL" }, db);
    }
    for (const [supplierId, qty, heat] of [[ids.sA, 880, "H1"], [ids.sB, 550, "P1"]] as const) {
      await db.priceMaster.create({ data: { itemId: ids.pp, supplierId, price: 100 } });
      const po = await createPurchaseOrder({ supplierId, segment: "NON_AUTOMOTIVE", lines: [{ itemId: ids.pp, qty }] }, db);
      const grn = await createGrn({ poId: po.id, vehicleNumber: "V", invoiceNumber: "I", lines: [{ poLineId: po.lines[0].id, qty, supplierLotNo: heat }] }, db);
      const lot = await db.lot.findFirstOrThrow({ where: { grnLine: { grnId: grn.id } } });
      await recordQc({ lotId: lot.id, decision: "APPROVED", putawayLocationCode: "A-01-01" }, db);
    }
    const [view] = await listGroups(db);
    expect(view.onHand).toBe(1430);
    expect(Object.fromEntries(view.grades.map((x) => [x.gradeName, x.stock]))).toEqual({ H110: 880, "PH-12N": 550 });
  });
});

describe("alternate grades picked from Materials", () => {
  it("makes each item a grade from its cheapest supplier, and lets it stand in for the material once QA approves it", async () => {
    const alt = await db.item.create({ data: { code: "RM-PP2", name: "PP Homo H-200", category: "RM_RESIN", polymerGrade: "PP" } });
    const bare = await db.item.create({ data: { code: "RM-PP3", name: "PP with no supplier", category: "RM_RESIN" } });
    const mb = await db.item.findUniqueOrThrow({ where: { code: "MB-BLK" } });
    await db.priceMaster.createMany({ data: [{ itemId: alt.id, supplierId: ids.sA, price: 120 }, { itemId: alt.id, supplierId: ids.sB, price: 110 }] });
    await expect(createGroup({ name: "PP", itemId: ids.pp, gradeItemIds: [bare.id] }, db)).rejects.toThrow(/no supplier on file/);
    await expect(createGroup({ name: "PP", itemId: ids.pp, gradeItemIds: [mb.id] }, db)).rejects.toThrow(/same kind of material/);
    expect(await db.equivalentGroup.count()).toBe(0); // all or nothing

    const g = await createGroup({ name: "PP", itemId: ids.pp, gradeItemIds: [alt.id] }, db);
    const grade = await db.equivalentGrade.findFirstOrThrow({ where: { groupId: g.id } });
    expect(grade).toMatchObject({ itemId: alt.id, supplierId: ids.sB, status: "PENDING_QA", gradeName: "PP Homo H-200" });
    await expect(addItemGrades({ groupId: g.id, itemIds: [alt.id] }, db)).rejects.toThrow(/already a grade/);
    await expect(addItemGrades({ groupId: g.id, itemIds: [ids.pp] }, db)).rejects.toThrow(/own material/);

    // Its stock is the item's own.
    await db.lot.create({ data: { lotNumber: "T-ALT", itemId: alt.id, supplierLotNo: "T", receivedQty: 40, qcStatus: "APPROVED", balances: { create: { locationId: ids.bin, qty: 40 } } } });
    expect((await listGroups(db))[0].grades[0]).toMatchObject({ itemCode: "RM-PP2", stock: 40, price: 110 });

    // Issued on a PP line only once QA approved it.
    const req = await createMaterialRequest({ lines: [{ itemId: ids.pp, qty: 30 }] }, db);
    const line = await db.materialRequestLine.findFirstOrThrow({ where: { requestId: req.id } });
    const issue = { requestLineId: line.id, lotNumber: "T-ALT", locationCode: "A-01-01", qty: 10 };
    await expect(issueStock(issue, db)).rejects.toThrow(/hasn't approved/);
    await decideGrade({ gradeId: grade.id, decision: "APPROVE_ALL" }, db);
    await issueStock(issue, db);
    expect(Number((await db.stockBalance.findFirstOrThrow({ where: { lot: { lotNumber: "T-ALT" } } })).qty)).toBe(30);

    // Reopened, it can't be issued or booked until QA decides again.
    expect((await gradeItemsOf(db, [grade.id])).get(alt.id)?.forItemId).toBe(ids.pp);
    await reopenGrade({ gradeId: grade.id, reason: "Failed on the line" }, db);
    expect((await gradeItemsOf(db, [grade.id])).size).toBe(0);
    await expect(issueStock(issue, db)).rejects.toThrow(/hasn't approved/);
    await decideGrade({ gradeId: grade.id, decision: "APPROVE_ALL" }, db);

    // A run fed with it counts it as the BOM's PP once the BOM lists the grade.
    await stockUp("MB-BLK", 100);
    const bom = await db.bom.findUniqueOrThrow({ where: { fgItemId: ids.fgA } });
    const fed = { bomId: bom.id, machineId: ids.big, shift: "A" as const, shots: 10, goodParts: 40, rejectParts: 0, requireMaterialLots: true,
      materialLots: [{ lotNumber: "T-ALT", qty: 0.2 }, { lotNumber: "T-MB-BLK", qty: 0.01 }] };
    await expect(bookProduction(fed, db)).rejects.toThrow(/not part of this part's BOM/);
    await saveBom({ fgItemId: ids.fgA, mouldId: ids.mouldA, partWeightG: 6, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 97 }, { itemId: mb.id, kind: "MASTERBATCH", pct: 3 }],
      alternates: [{ kind: "GRADE", forItemId: ids.pp, gradeId: grade.id }] }, db);
    await expect(bookProduction(fed, db)).resolves.toBeTruthy();
  });
});

describe("maintenance", () => {
  it("counts shots from the opening counter plus production bookings", async () => {
    const bom = await db.bom.findFirstOrThrow({ where: { mouldId: ids.mouldA } });
    await db.productionBooking.create({ data: { bookingNumber: "PB-1", bomId: bom.id, machineId: ids.big, shift: "A", shots: 49000, goodParts: 1, rejectParts: 0 } });
    const row = (await mouldRows(db)).find((m) => m.code === "MD-A")!;
    expect(row.shots).toBe(50000);
    expect(row.state).toBe("OVERDUE");
  });

  it("keeps a press's PM plan by days and running hours, and records a PM only with every check", async () => {
    const T = Date.now(), H = 3_600_000;
    await updateMachine(ids.big, { code: "M-BIG", name: "Big press", tonnage: 200, pmEveryDays: 30, pmEveryHours: 10, pmChecks: "Oil\nFilters" }, db);
    // 12 hours of jobs on the plan since: over the 10 running hours.
    await db.planSlot.create({ data: { machineId: ids.big, kind: "JOB", startAt: new Date(T - 13 * H), endAt: new Date(T - H), setupMin: 0, qty: 10, fgItemId: ids.fgA } });
    await db.machine.update({ where: { id: ids.big }, data: { pmSince: new Date(T - 2 * 86_400_000) } });
    let row = (await machinePmRows(db)).get(ids.big)!;
    expect([row.status.state, row.hoursRun, row.checks]).toEqual(["OVERDUE", 12, ["Oil", "Filters"]]);
    await expect(recordMachinePm({ machineId: ids.big, checks: ["Oil"] }, db)).rejects.toThrow(/1 of 2 checks/);
    const pm = await recordMachinePm({ machineId: ids.big, checks: ["Oil", "Filters"], note: "Seal changed" }, db);
    expect(Number(pm.runHours)).toBe(12);
    row = (await machinePmRows(db)).get(ids.big)!;
    expect([row.status.state, row.hoursRun]).toEqual(["OK", 0]);
    // Clearing the plan: no PM state.
    await updateMachine(ids.big, { code: "M-BIG", name: "Big press", tonnage: 200 }, db);
    expect((await machinePmRows(db)).get(ids.big)!.status.state).toBe("NONE");
  });

  it("completes a PM only with all checks and a photo, then resets the counter", async () => {
    await expect(completePm({ mouldId: ids.mouldA, checks: [...PM_CHECKS].slice(0, 2), photoRef: "p" }, db)).rejects.toThrow(/2 of 5/);
    await expect(completePm({ mouldId: ids.mouldA, checks: [...PM_CHECKS], photoRef: undefined }, db)).rejects.toThrow(/photo/);
    await completePm({ mouldId: ids.mouldA, checks: [...PM_CHECKS], photoRef: "file:pm" }, db);
    const row = (await mouldRows(db)).find((m) => m.code === "MD-A")!;
    expect(row.lastPm).toBe(1000);
    expect(row.left).toBe(50000);
    expect(await db.pmRecord.count()).toBe(1);
  });

  it("logs repairs and rejects an empty description", async () => {
    await expect(logRepair({ mouldId: ids.mouldA, kind: "REPAIR", summary: " " }, db)).rejects.toThrow(/Describe/);
    await logRepair({ mouldId: ids.mouldA, kind: "REPAIR", summary: "Cavity 3 flash", downtimeMin: 25 }, db);
    expect(await db.repairTicket.count()).toBe(1);
  });

  it("works out MTBF and MTTR from breakdowns", async () => {
    const bom = await db.bom.findFirstOrThrow({ where: { mouldId: ids.mouldA } });
    for (const day of ["2026-10-14", "2026-10-15", "2026-10-16", "2026-10-17"]) {
      await db.productionBooking.create({ data: { bookingNumber: `PB-${day}`, bomId: bom.id, machineId: ids.big, shift: "A", shots: 100, goodParts: 400, rejectParts: 0, producedAt: new Date(`${day}T08:00:00Z`) } });
    }
    await logDowntime({ machineId: ids.big, day: "2026-10-15", shift: "A", reason: "MACHINE_BREAKDOWN", minutes: 60 }, db);
    await logDowntime({ machineId: ids.big, day: "2026-10-16", shift: "A", reason: "MACHINE_BREAKDOWN", minutes: 100 }, db);
    const m7 = (await machineReliability(30, db, NOW)).find((m) => m.code === "M-07")!;
    // 4 shifts x 480 = 1920 planned - 160 down = 1760 run min = 29.3 h over 2 breakdowns => 15 h; repair 160 / 2 = 80 min
    expect(m7).toMatchObject({ breakdowns: 2, mtbfHours: 15, mttrMin: 80 });
  });
});

describe("planning", () => {
  // FG-A: 4 cavities at 20 s = 5 s a part, so 6,120 parts take 10 h at 85%. FG-B: 2 cavities at 30 s = 15 s, so 2,040 take 10 h.
  const T = NOW.getTime();
  const at = (h: number) => T + h * HOUR;
  const place = (o: Partial<Parameters<typeof placeJobs>[0][number]> = {}) => placeJobs([{ machineId: ids.big, fgItemId: ids.fgA, qty: 6120, start: at(1), ...o }], {}, db, NOW);
  const runs = async () => (await db.planSlot.findMany({ orderBy: { startAt: "asc" } })).map((s) => ({ ...s, from: (s.startAt.getTime() - T) / HOUR, to: (s.endAt.getTime() - T) / HOUR }));
  const customer = () => db.customer.create({ data: { code: "C1", name: "Cust", segment: "AUTOMOTIVE" } });
  beforeEach(stockAll);

  it("plans nothing without the raw material for it, counting what other jobs need; regrind doesn't stop it", async () => {
    // 6 g a part, 97% resin: 1,000 parts take 5.82 kg. No regrind is in the stores at all.
    const resin = (qty: number) => db.stockBalance.updateMany({ where: { lot: { lotNumber: "T-RM-PP" } }, data: { qty } });
    await resin(12);
    await place({ qty: 1000 });
    await expect(place({ qty: 2000, start: at(20) })).rejects.toThrow(/Not enough material for 2,000 FG-A\. RM-PP PP Homo: needs 11\.64 KG, 6\.18 free\. There is enough for 1,06\d/);
    const [r] = await runs();
    await expect(updateJob({ id: r.id, qty: 3000, demandLineId: null }, db, NOW)).rejects.toThrow(/Not enough material/);
    await updateJob({ id: r.id, qty: 2000, demandLineId: null }, db, NOW); // its own material is free for it
    const row = { ...BLANK_ROW, machine: "M-07", part: "FG-A", qty: "1000" };
    await expect(importPlan({ rows: [row], replace: false }, db, NOW)).rejects.toThrow(/Row 1: Not enough material/);
    await importPlan({ rows: [row], replace: true }, db, NOW); // the job it replaces gives its material back
    await resin(0);
    await updateJob({ id: (await runs())[0].id, qty: 500, demandLineId: null }, db, NOW); // less is always fine
    await db.lot.updateMany({ where: { lotNumber: "T-RM-PP" }, data: { qcStatus: "PENDING_QC" } });
    await resin(1000); // here, but not passed by QC yet: counted from tomorrow
    await expect(place({ qty: 1000, start: at(5) })).rejects.toThrow(/isn't in by then.*It can start from Thu 22 Oct/);
    await place({ qty: 1000, start: at(20) });
    expect(await runs()).toHaveLength(2);
  });

  it("plans on an order only once the supplier has accepted it, from the day after the promised date, and says so when it is late", async () => {
    await db.stockBalance.deleteMany({ where: { lot: { lotNumber: "T-RM-PP" } } });
    const day = (d: string) => new Date(`${d}T00:00:00.000Z`), midnight = (d: string) => (dayStart(d) - T) / HOUR;
    await db.priceMaster.create({ data: { supplierId: ids.sA, itemId: ids.pp, price: 100 } });
    const po = await createPurchaseOrder({ supplierId: ids.sA, segment: "AUTOMOTIVE", lines: [{ itemId: ids.pp, qty: 500, price: 100, expectedDate: day("2026-10-23") }] }, db);
    await db.purchaseOrder.update({ where: { id: po.id }, data: { status: "PENDING_APPROVAL" } });
    await expect(place({ start: at(200) })).rejects.toThrow(/waiting for approval.*counts once the supplier has accepted/);
    await db.purchaseOrder.update({ where: { id: po.id }, data: { status: "APPROVED" } });
    await markPoSent(po.id, db, NOW);
    await expect(place({ start: at(200) })).rejects.toThrow(/not accepted by the supplier yet/);
    await markPoAccepted(po.id, { date: day("2026-10-24"), note: "confirmed by phone" }, db, NOW);

    await expect(place({ start: at(20) })).rejects.toThrow(/It can start from Sun 25 Oct/);
    await place({ start: dayStart("2026-10-25") });
    const [r] = await runs();
    expect(r.from).toBe(midnight("2026-10-25"));
    await closePlanGaps(null, db, NOW); // it can't be moved up to before the delivery
    expect((await runs())[0].from).toBe(midnight("2026-10-25"));
    await expect(moveJob({ id: r.id, machineId: ids.big, start: at(2) }, db, NOW)).rejects.toThrow(/isn't in by then/);
    await moveJob({ id: r.id, machineId: ids.big, start: dayStart("2026-10-26") }, db, NOW);

    expect(await jobsAtRisk(db, NOW)).toMatchObject([{ part: "FG-A", short: [], waits: [{ code: "RM-PP", po: { number: po.poNumber, supplier: "Vendor A", due: "2026-10-24" } }] }]);
    const during = new Date(dayStart("2026-10-24") + 12 * HOUR), after = new Date(dayStart("2026-10-25") + HOUR);
    expect((await jobsAtRisk(db, during))[0].short).toEqual([]);
    expect(await jobsAtRisk(db, after)).toMatchObject([{ waits: [], short: [{ code: "RM-PP", have: 0, orders: [{ po: po.poNumber, why: "late" }] }] }]);
    expect((await productionPlan("week", db, after)).jobs[0].needs?.short[0]).toMatchObject({ code: "RM-PP", stops: true });
    await db.stockBalance.create({ data: { lotId: (await db.lot.findUniqueOrThrow({ where: { lotNumber: "T-RM-PP" } })).id, locationId: ids.bin, qty: 500 } }); // it has come in
    expect(await jobsAtRisk(db, after)).toEqual([]);
  });

  it("plans mould change + quantity x time per part, and refuses a machine that is too small or a mould with no cycle time", async () => {
    await expect(place({ machineId: ids.small })).rejects.toThrow(/needs at least 150 T/);
    await expect(place({ qty: 0 })).rejects.toThrow(/whole number above 0/);
    await place();
    expect(await runs()).toMatchObject([{ from: 1, to: 12, setupMin: 60, qty: 6120 }]);
    await db.mould.update({ where: { id: ids.mouldB }, data: { idealCycleSec: null } });
    await expect(place({ fgItemId: ids.fgB })).rejects.toThrow(/MD-B has no cycle time/);
  });

  it("times a job at its own OEE, else the plant's, and keeps no figure of its own when it is the plant's", async () => {
    await place(); // 6,120 x 5 s / 85% = 10 h, after the hour's mould change
    const [job] = await runs();
    try {
      await updateJob({ id: job.id, qty: 6120, demandLineId: null, oeePct: 100 }, db, NOW); // 8.5 h at full speed
      expect(await runs()).toMatchObject([{ from: 1, to: 10.5, oeePct: 100 }]);
      await setPlanOee(50, db, NOW); // the job keeps its own
      expect(await runs()).toMatchObject([{ to: 10.5 }]);
      await updateJob({ id: job.id, qty: 6120, demandLineId: null, oeePct: 50 }, db, NOW); // the plant's: none of its own
      expect(await runs()).toMatchObject([{ from: 1, to: 19, oeePct: null }]); // 17 h
      await expect(updateJob({ id: job.id, qty: 6120, demandLineId: null, oeePct: 120 }, db, NOW)).rejects.toThrow(/OEE must be/);
    } finally {
      await setPlanOee(85, db, NOW);
    }
    expect(await runs()).toMatchObject([{ to: 12 }]);
  });

  it("queues, moves, changes and removes jobs, saving every knock-on time", async () => {
    await place(); // 1-12
    await place({ fgItemId: ids.fgB, qty: 2040, start: at(5) }); // busy: after it, 12-23
    await place({ qty: 6120, start: at(30) }); // 30-41
    let r = await runs();
    expect(r.map((x) => [x.from, x.to, x.setupMin])).toEqual([[1, 12, 60], [12, 23, 60], [30, 41, 60]]);
    await updateJob({ id: r[0].id, qty: 3060, demandLineId: null }, db, NOW);
    expect((await runs()).map((x) => [x.from, x.to])).toEqual([[1, 7], [7, 18], [30, 41]]);
    await removeJob(r[1].id, db, NOW);
    r = await runs();
    expect(r.map((x) => [x.from, x.to, x.setupMin])).toEqual([[1, 7, 60], [30, 40, 0]]); // same mould now: no change
    await closePlanGaps(null, db, NOW);
    expect((await runs()).map((x) => [x.from, x.to])).toEqual([[0, 6], [6, 16]]);
    await expect(moveJob({ id: r[0].id, machineId: ids.small, start: at(1) }, db, NOW)).rejects.toThrow(/needs at least 150 T/);
    await moveJob({ id: r[0].id, machineId: ids.big, start: at(50) }, db, NOW);
    expect((await runs()).map((x) => x.id)).toEqual([r[1].id, r[0].id]);
    await expect(removeJob("gone", db, NOW)).rejects.toThrow(/no longer on the plan/);
  });

  it("uses the mould change setting, or a mould's own time, and works waiting jobs out again", async () => {
    await place();
    await expect(setMouldChange(-1, db, NOW)).rejects.toThrow(/between 0 and 1,440/);
    await setMouldChange(90, db, NOW);
    expect((await runs())[0]).toMatchObject({ setupMin: 90, from: 1, to: 12.5 });
    await db.mould.update({ where: { id: ids.mouldA }, data: { changeMin: 30 } });
    await place({ start: at(100) });
    expect((await planContext(db, NOW)).changeMin).toBe(90);
    expect((await runs())[0].setupMin).toBe(30);
  });

  it("keeps a machine free for maintenance and moves jobs after it", async () => {
    await place();
    await blockMachine({ machineId: ids.big, start: at(2), hours: 4, kind: "PM" }, db, NOW);
    const r = await runs();
    expect(r.map((x) => [x.kind, x.from, x.to])).toEqual([["PM", 2, 6], ["JOB", 6, 17]]);
    await expect(blockMachine({ machineId: ids.big, start: at(3), hours: 1, kind: "TRIAL" }, db, NOW)).rejects.toThrow(/already on that machine/);
    await expect(updateJob({ id: r[0].id, qty: 5, demandLineId: null }, db, NOW)).rejects.toThrow(/Only a job/);
    const load = (await machineHours(db, NOW)).find((m) => m.code === "M-07")!;
    expect(load).toEqual({ code: "M-07", jobHours: 11, blockedHours: 4 });
  });

  it("lists what is left to plan by due date, overdue first, less stock and planned parts", async () => {
    const c = await customer();
    const line = (fgItemId: string, due: string, qty: number, type: "FIRM" | "FORECAST" = "FIRM") => db.demandLine.create({ data: { customerId: c.id, fgItemId, dueDate: parseDay(due), qty, type, customerRef: "PO-1" } });
    const late = await line(ids.fgB, "2026-10-10", 1000), a1 = await line(ids.fgA, "2026-10-30", 4000), a2 = await line(ids.fgA, "2026-11-06", 4000);
    await line(ids.fgA, "2026-12-30", 9999, "FORECAST");
    expect((await planJobs(db, NOW)).jobs).toMatchObject([
      { fgItemId: ids.fgB, qty: 1000, overdue: true, demandLineId: late.id }, { fgItemId: ids.fgA, qty: 8000, due: "2026-10-30", demandLineId: a1.id, orders: 2, overdue: false },
    ]);
    await place({ qty: 4000, demandLineId: a1.id });
    expect((await planJobs(db, NOW)).jobs[1]).toMatchObject({ qty: 4000, planned: 4000, demandLineId: a2.id });
    await place({ qty: 4000, demandLineId: a2.id });
    const board = await planBoard("2026-10-21", 3, db, NOW);
    expect(board.jobs.map((j) => j.fgItemId)).toEqual([ids.fgB]);
    expect(board.ctx.runs).toHaveLength(2);
    expect(board.poWeeks[ids.fgA].map((w) => [w.open, w.left])).toEqual([[4000, 4000], [4000, 4000]]); // waiting jobs could still be replaced
  });

  it("says which delivery of which PO a job is for, with the PO's totals for the part", async () => {
    const c = await customer();
    const line = (due: string, qty: number, shippedQty: number, customerRef: string) => db.demandLine.create({ data: { customerId: c.id, fgItemId: ids.fgA, dueDate: parseDay(due), qty, shippedQty, type: "FIRM", customerRef } });
    await line("2026-10-10", 1000, 1000, "PO-9/W1"); // sent: not open, but still delivery 1
    const w2 = await line("2026-10-17", 1000, 400, "PO-9/W2"), w3 = await line("2026-10-24", 1000, 0, "PO-9/W3");
    await line("2026-10-20", 500, 0, "PO-8");
    await place({ qty: 900 }); // no PO picked
    const board = await planBoard("2026-10-21", 3, db, NOW), weeks = board.poWeeks[ids.fgA];
    expect(weeks.map((w) => [w.poNo, w.nth, w.of, w.ordered, w.sent, w.open, w.poOrdered, w.poSent])).toEqual([
      ["PO-9", 2, 3, 1000, 400, 600, 3000, 1400], ["PO-8", 1, 1, 500, 0, 500, 500, 0], ["PO-9", 3, 3, 1000, 0, 1000, 3000, 1400],
    ]);
    const orders = ordersOf(coverPart(board.ctx, ids.fgA, weeks, board.stock[ids.fgA]), board.ctx.runs[0].id);
    expect(orders.map((o) => [o.shares.map((s) => [s.delivery.due, s.mine, s.left]), o.left])).toEqual([[[["2026-10-17", 600, 0]], 1000], [[["2026-10-20", 300, 200]], 200]]);
    expect(board.jobs[0]).toMatchObject({ qty: 1200, planned: 900, due: "2026-10-20", po: "PO-8", orders: 2 }); // the same rule as the list to plan
    await updateJob({ id: board.ctx.runs[0].id, qty: 900, demandLineId: w3.id }, db, NOW);
    expect((await planJobs(db, NOW)).jobs[0]).toMatchObject({ qty: 1200, demandLineId: w2.id, orders: 3 });
  });

  it("links jobs only to open PO weeks of the same part", async () => {
    const c = await customer();
    const mk = (fgItemId: string, o = {}) => db.demandLine.create({ data: { customerId: c.id, fgItemId, dueDate: parseDay("2026-10-30"), qty: 10000, type: "FIRM" as const, ...o } });
    const ok = await mk(ids.fgA), other = await mk(ids.fgB), fc = await mk(ids.fgA, { type: "FORECAST" }), done = await mk(ids.fgA, { shippedQty: 10000 });
    await expect(place({ demandLineId: other.id })).rejects.toThrow(/different part/);
    await expect(place({ demandLineId: fc.id })).rejects.toThrow(/no longer exists/);
    await expect(place({ demandLineId: done.id })).rejects.toThrow(/already delivered/);
    await place({ demandLineId: ok.id });
    const [r] = await runs();
    await updateJob({ id: r.id, qty: r.qty!, demandLineId: null }, db, NOW);
    expect((await runs())[0].demandLineId).toBeNull();
  });

  it("a production booking takes the PO week of the running job, or the one just finished", async () => {
    const c = await customer();
    const w = await db.demandLine.create({ data: { customerId: c.id, fgItemId: ids.fgA, dueDate: parseDay("2026-10-30"), qty: 10000, type: "FIRM" } });
    await place({ demandLineId: w.id }); // runs 1-12 h from now
    const after = (h: number) => plannedPoWeek(ids.big, ids.fgA, db, new Date(at(h)));
    expect([await after(0), await after(5), await after(20), await after(40)]).toEqual([null, w.id, w.id, null]);
  });

  it("saves a plan from Excel, replacing what it covers, and saves nothing when a row is wrong", async () => {
    await place({ fgItemId: ids.fgB, qty: 2040 });
    const row = { ...BLANK_ROW, machine: "M-07", part: "FG-A", qty: "6120" };
    await expect(importPlan({ rows: [row, { ...row, machine: "M-01" }], replace: true }, db, NOW)).rejects.toThrow(/Row 2: M-01 is 80 T/);
    expect(await runs()).toHaveLength(1);
    expect(await importPlan({ rows: [row, { ...row, part: "FG-B", qty: "2040" }], replace: true }, db, NOW)).toEqual({ added: 2, removed: 1 });
    expect((await runs()).map((x) => [x.fgItemId, x.from, x.to])).toEqual([[ids.fgA, 0, 11], [ids.fgB, 11, 22]]);
    expect(await importPlan({ rows: [row], replace: false }, db, NOW)).toEqual({ added: 1, removed: 0 });
    expect((await runs())[2]).toMatchObject({ from: 22, to: 33 });
  });

  it("downloads the waiting jobs as a file that uploads again to the same plan", async () => {
    await place();
    await place({ fgItemId: ids.fgB, qty: 2040, start: at(40) });
    await blockMachine({ machineId: ids.small, start: at(5), hours: 2.5, kind: "PM", note: "Oil" }, db, NOW);
    const before = await runs();
    const { file, name } = await planWorkbook(db, NOW);
    expect(name).toBe("machine-plan-2026-10-21.xlsx");
    const { rows, error } = readPlanRows(await readCells(file, name, true));
    expect(error).toBeUndefined();
    expect(rows).toMatchObject([{ machine: "M-01", part: "PM", hours: "2.5", note: "Oil" }, { machine: "M-07", part: "FG-A", qty: "6120", start: "21/10/2026 16:30" }, { part: "FG-B" }]);
    expect(await importPlan({ rows, replace: true }, db, NOW)).toEqual({ added: 3, removed: 3 });
    const key = (r: (typeof before)[number]) => [r.machineId, r.kind, r.qty, r.from, r.to, r.setupMin];
    expect((await runs()).map(key)).toEqual(before.map(key));
  });

  it("starting over clears waiting jobs but keeps the running one and maintenance", async () => {
    await db.planSlot.create({ data: { machineId: ids.big, startAt: new Date(at(-2)), endAt: new Date(at(3)), kind: "JOB", qty: 100, fgItemId: ids.fgA, mouldId: ids.mouldA } });
    await place({ fgItemId: ids.fgB, qty: 2040 });
    await blockMachine({ machineId: ids.big, start: at(60), hours: 2, kind: "PM" }, db, NOW);
    await placeJobs([{ machineId: ids.big, fgItemId: ids.fgA, qty: 6120, start: at(3) }], { clear: true }, db, NOW);
    expect((await runs()).map((x) => [x.kind, x.fgItemId, x.from, x.to])).toEqual([["JOB", ids.fgA, -2, 3], ["JOB", ids.fgA, 3, 13], ["PM", null, 60, 62]]);
  });
});

describe("downtime and metrics", () => {
  it("stores a stop and applies the shift-length setting", async () => {
    await expect(logDowntime({ machineId: ids.big, day: "2026-10-20", shift: "B", reason: "POWER_CUT", minutes: 600 }, db)).rejects.toThrow(/480-minute/);
    await setShiftMinutes(720, db);
    expect(await getShiftMinutes(db)).toBe(720);
    await logDowntime({ machineId: ids.big, day: "2026-10-20", shift: "B", reason: "POWER_CUT", minutes: 600 }, db);
    expect(await db.downtime.count()).toBe(1);
    await expect(setShiftMinutes(10, db)).rejects.toThrow(/between 60 and 720/);
  });

  it("computes OEE for a day from bookings and downtime", async () => {
    const bom = await db.bom.findFirstOrThrow({ where: { mouldId: ids.mouldA } });
    // 1000 shots x 20 s = 333.3 min ideal; 48 min down of 480 => A 0.9, P 333.3/432, Q 3900/4000
    await db.productionBooking.create({ data: { bookingNumber: "PB-1", bomId: bom.id, machineId: ids.big, shift: "A", shots: 1000, goodParts: 3900, rejectParts: 100, producedAt: new Date("2026-10-20T09:00:00Z") } });
    await logDowntime({ machineId: ids.big, day: "2026-10-20", shift: "A", reason: "MOULD_CHANGE", minutes: 48 }, db);
    const m = await computeMetrics(db, NOW);
    const daily = m.periods[0];
    const i = daily.labels.indexOf("Tue 20");
    expect(daily.A[i]).toBeCloseTo(0.9, 5);
    expect(daily.Q[i]).toBeCloseTo(0.975, 5);
    expect(daily.P[i]).toBeCloseTo(333.333 / 432, 3);
    expect(daily.pareto).toEqual([["Mould change", 48]]);
    expect(daily.machines.map((x) => x[0])).toEqual(["M-07"]);
    expect(m.hasData).toBe(true);
    expect(m.missingCycle).toEqual([]);
  });

  it("flags a mould with no standard cycle time instead of inventing performance", async () => {
    await db.mould.update({ where: { id: ids.mouldA }, data: { idealCycleSec: null } });
    const bom = await db.bom.findFirstOrThrow({ where: { mouldId: ids.mouldA } });
    await db.productionBooking.create({ data: { bookingNumber: "PB-2", bomId: bom.id, machineId: ids.big, shift: "A", shots: 1000, goodParts: 3900, rejectParts: 100, producedAt: new Date("2026-10-20T09:00:00Z") } });
    const m = await computeMetrics(db, NOW);
    const i = m.periods[0].labels.indexOf("Tue 20");
    expect(m.periods[0].P[i]).toBeNull();
    expect(m.missingCycle).toEqual(["MD-A"]);
  });
});

describe("material for planned jobs", () => {
  const at = (h: number) => NOW.getTime() + h * HOUR;
  const list = async (now = NOW) => (await jobMaterials(await loadPlan(db, now), db)).jobs;
  const job = async (qty = 4000) => {
    await placeJobs([{ machineId: ids.big, fgItemId: ids.fgA, qty, start: at(2) }], {}, db, NOW);
    return (await list())[0];
  };
  const send = (j: Awaited<ReturnType<typeof job>>, over: object = {}) =>
    askForJob({ planSlotId: j.id, seen: { requests: j.requests.length, jobQty: j.qty }, lines: j.lines.map((l) => ({ itemId: l.line.itemId, qty: l.ask })), ...over }, db, NOW);
  beforeEach(async () => { await db.materialRequest.deleteMany(); await stockAll(); });

  it("comes from the plan and the BOM, with the PO it is for", async () => {
    const cust = await db.customer.create({ data: { code: "C1", name: "Acme", segment: "NON_AUTOMOTIVE" } });
    await db.demandLine.create({ data: { customerId: cust.id, fgItemId: ids.fgA, dueDate: new Date(at(100)), qty: 4000, type: "FIRM", customerRef: "PO-77" } });
    await job();
    await db.stockBalance.deleteMany(); // used up since
    const [j] = await list();
    // 4,000 parts x 6 g = 24 kg: 82% resin, 15% regrind, 3% masterbatch; none in the stores
    expect(j).toMatchObject({ machine: "M-07", state: "ask", parts: 4000, po: "PO-77" });
    expect(Object.fromEntries(j.lines.map((l) => [l.line.code, l.ask]))).toEqual({ "RM-PP": 23.28, "MB-BLK": 0.72 }); // regrind is allowed in place of resin, never asked for
    expect(j.short).toHaveLength(2);
    const r = await send(j);
    expect(r).toMatchObject({ planSlotId: j.id, machineId: ids.big, fgItemId: ids.fgA, parts: 4000, jobQty: 4000 });
    expect((await list())[0]).toMatchObject({ state: "waiting" });
    expect((await jobLabels(await loadPlan(db, NOW), [r], db)).get(j.id)).toMatchObject({ machine: "M-07", part: "Part A", po: "PO-77", moved: false });
  });

  it("isn't sent twice, for an old quantity, or for more than the job needs without a reason", async () => {
    const j = await job();
    const more = { lines: [{ itemId: ids.pp, qty: 50 }] };
    await expect(send(j, more)).rejects.toThrow(/Say why/);
    await expect(send(j, { lines: [{ itemId: ids.fgB, qty: 1 }] })).rejects.toThrow(/isn't kept in the stores/);
    await expect(send(j, { seen: { requests: 0, jobQty: 3000 } })).rejects.toThrow(/changed this job to 4,000/);
    await send(j, { ...more, reason: "start-up scrap" });
    await expect(send(j)).rejects.toThrow(/have changed/);
  });

  it("keeps what is beyond the job's need as extra on its line, with the reason and the PO, without counting it as the job's own", async () => {
    const cust = await db.customer.create({ data: { code: "C1", name: "Acme", segment: "NON_AUTOMOTIVE" } });
    await db.demandLine.create({ data: { customerId: cust.id, customerRef: "PO-77", fgItemId: ids.fgA, type: "FIRM", qty: 4000, dueDate: new Date("2026-11-30T00:00:00Z") } });
    await send(await job());
    let [j] = await list();
    const extra = { lines: [{ itemId: ids.pp, qty: 5 }], reason: "A sack split open" };
    await expect(send(j, { ...extra, planSlotId: "" })).rejects.toThrow(/Choose the run/);
    await expect(send(j, { ...extra, lines: [{ itemId: ids.fgB, qty: 1 }] })).rejects.toThrow(/isn't kept in the stores/);
    const r = await send(j, extra), line = await db.materialRequestLine.findFirstOrThrow({ where: { requestId: r.id } });
    expect(r).toMatchObject({ planSlotId: j.id, fgItemId: ids.fgA, poNumbers: ["PO-77"], parts: null });
    expect([Number(line.qty), Number(line.extraQty), line.stage]).toEqual([5, 5, "MOULDING"]);
    [j] = await list();
    expect(j).toMatchObject({ state: "waiting", run: expect.stringMatching(/^RUN-\d+$/) });
    expect(j.requests).toHaveLength(2);
    expect(j.lines.find((l) => l.line.itemId === ids.pp)!.asked).toBe(23.28); // the extra 5 isn't part of the need
    await cancelRequest(j.requests[0].id, db); // though the extra came later
    // long after the job has ended, the request still says which PO it was for
    const later = new Date(at(24 * 60)), labels = await jobLabels(await loadPlan(db, later), [{ planSlotId: j.id, machineId: null, poNumbers: r.poNumbers }], db);
    expect(labels.get(j.id)!.po).toBe("PO-77");
  });

  it("takes an extra request for a run made for stock, with no PO", async () => {
    const j = await job();
    expect(j).toMatchObject({ po: "stock", pos: [] });
    expect(await send(j, { lines: [{ itemId: ids.pp, qty: 50 }], reason: "Start-up scrap" })).toMatchObject({ planSlotId: j.id, fgItemId: ids.fgA, poNumbers: [], parts: 4000 });
  });

  it("asks for assembly and packing on slips of their own, later or after the run, and never as extra", async () => {
    const [clip, box] = [await db.item.create({ data: { code: "BOP-CLIP", name: "Clip", category: "BOP", uom: "NOS" } }), await db.item.create({ data: { code: "PKG-BOX", name: "Box", category: "PACKAGING", uom: "NOS" } })];
    const bom = await db.bom.findFirstOrThrow({ where: { fgItemId: ids.fgA } });
    await db.bomLine.createMany({ data: [{ bomId: bom.id, itemId: clip.id, kind: "BOP", qtyPerPart: 1, stage: "ASSEMBLY" }, { bomId: bom.id, itemId: box.id, kind: "PACKAGING", qtyPerPart: 0.01, stage: "PACKING" }] });
    await job();
    let [j] = await list();
    expect(j.lines.map((l) => l.line.code)).not.toContain("BOP-CLIP");
    expect(j.later.map((l) => [l.line.code, l.line.stage, l.ask])).toEqual([["BOP-CLIP", "ASSEMBLY", 4000], ["PKG-BOX", "PACKING", 40]]);
    // Packing first: the run still has its moulding material to ask for.
    const pack = await send(j, { lines: [{ itemId: box.id, stage: "PACKING", qty: 40 }] });
    [j] = await list();
    expect(j).toMatchObject({ state: "ask" });
    await send(j);
    [j] = await list();
    expect([j.state, j.requests.length, j.later.map((l) => l.ask)]).toEqual(["waiting", 2, [4000, 0]]);
    await cancelRequest(pack.id, db); // the later moulding slip doesn't stand in its way
    // The run is over: its parts still go to assembly.
    const after = new Date(at(24 * 10)), done = (await findRun(await loadPlan(db, after), [], j.id, db))!;
    expect(done).toMatchObject({ ended: true, qty: 4000 });
    const r = await askForJob({ planSlotId: j.id, seen: { requests: 1, jobQty: 4000 }, lines: [{ itemId: clip.id, stage: "ASSEMBLY", qty: 4000 }] }, db, after);
    expect(Number((await db.materialRequestLine.findFirstOrThrow({ where: { requestId: r.id } })).extraQty)).toBe(0);
  });

  it("lets a slip be changed until the store has given it all, never below what was given", async () => {
    const r = await send(await job()), pp = await db.materialRequestLine.findFirstOrThrow({ where: { requestId: r.id, itemId: ids.pp } }), mb = await db.materialRequestLine.findFirstOrThrow({ where: { requestId: r.id, NOT: { itemId: ids.pp } } });
    const edit = (lines: { itemId: string; qty: number }[], reason?: string) => editRequest({ id: r.id, lines, reason }, db, NOW);
    await expect(edit([{ itemId: ids.pp, qty: 60 }])).rejects.toThrow(/Say why/);
    await edit([{ itemId: ids.pp, qty: 20 }]); // less resin, masterbatch taken off
    expect((await db.materialRequestLine.findMany({ where: { requestId: r.id } })).map((l) => [l.itemId, Number(l.qty), Number(l.extraQty)])).toEqual([[ids.pp, 20, 0]]);
    await edit([{ itemId: ids.pp, qty: Number(pp.qty) }, { itemId: mb.itemId, qty: Number(mb.qty) }]);
    await db.materialRequestLine.updateMany({ where: { requestId: r.id, itemId: ids.pp }, data: { issuedQty: 10 } });
    await expect(edit([{ itemId: ids.pp, qty: 5 }])).rejects.toThrow(/given 10/);
    await expect(edit([{ itemId: mb.itemId, qty: 0.5 }])).rejects.toThrow(/given 10/);
    expect(await edit([{ itemId: ids.pp, qty: 10 }])).toMatchObject({ status: "ISSUED" });
    await expect(edit([{ itemId: ids.pp, qty: 12 }])).rejects.toThrow(/has given all/);
  });

  it("takes what the screen suggested for a running job, though it needs less by the minute", async () => {
    const j = await job();
    await db.planSlot.update({ where: { id: j.id }, data: { startedAt: new Date(j.start) } });
    const [open] = await list(new Date(at(4))), later = new Date(at(4) + 30 * 60_000);
    const lines = open.lines.map((l) => ({ itemId: l.line.itemId, qty: l.ask })), seen = { requests: 0, jobQty: j.qty };
    expect(lines.length).toBeGreaterThan(0);
    await expect(askForJob({ planSlotId: j.id, seen, lines }, db, new Date(at(6)))).rejects.toThrow(/Say why/);
    await askForJob({ planSlotId: j.id, seen, lines }, db, later);
  });

  it("asks for several jobs at once, one request each, all or none", async () => {
    await placeJobs([{ machineId: ids.big, fgItemId: ids.fgA, qty: 4000, start: at(2) }, { machineId: ids.big, fgItemId: ids.fgA, qty: 2000, start: at(60) }], {}, db, NOW);
    const jobs = await list(), all = jobs.map((j) => ({ planSlotId: j.id, seen: { requests: 0, jobQty: j.qty } }));
    expect(jobs).toHaveLength(2);
    await expect(askForJobs({ jobs: [] }, db, NOW)).rejects.toThrow(/at least one/);
    await expect(askForJobs({ jobs: [all[0], all[0]] }, db, NOW)).rejects.toThrow(/picked once/);
    await expect(askForJobs({ jobs: [all[0], { ...all[1], seen: { requests: 0, jobQty: 1 } }] }, db, NOW)).rejects.toThrow(/changed this job/);
    expect(await db.materialRequest.count()).toBe(0);
    const sent = await askForJobs({ jobs: all }, db, NOW);
    expect(new Set(sent.map((r) => r.requestNumber)).size).toBe(2);
    expect(await list()).toMatchObject(jobs.map((j) => ({ state: "waiting", requests: [{ jobQty: j.qty, lines: j.lines.filter((l) => l.ask > 0).map((l) => ({ itemId: l.line.itemId, qty: l.ask })) }] })));
    await expect(askForJobs({ jobs: all }, db, NOW)).rejects.toThrow(/have changed/);
  });

  it("shows what the planner's changes add, and follows a moved job", async () => {
    const j = await job();
    await send(j);
    await updateJob({ id: j.id, qty: 5000, demandLineId: null }, db, NOW);
    await db.mould.update({ where: { id: ids.mouldA }, data: { minTonnage: null } });
    await moveJob({ id: j.id, machineId: ids.small, start: at(3) }, db, NOW);
    const [now] = await list();
    expect(now).toMatchObject({ id: j.id, machine: "M-01", sentTo: "M-07", state: "more", change: 1000 });
    expect(now.lines.find((l) => l.line.code === "RM-PP")!.ask).toBe(5.82);
  });

  it("carries a request over when the plan is made again, and keeps it when the job goes", async () => {
    const j = await job();
    const r = await send(j);
    await placeJobs([{ machineId: ids.big, fgItemId: ids.fgA, qty: 4000, start: at(6) }], { clear: true }, db, NOW);
    const [again] = await list();
    expect(again.id).not.toBe(j.id);
    expect(again).toMatchObject({ state: "waiting", requests: [{ id: r.id }] });
    await removeJob(again.id, db, NOW);
    expect(await db.materialRequest.findUnique({ where: { id: r.id } })).toMatchObject({ planSlotId: null, fgItemId: ids.fgA, status: "OPEN" });
  });

  it("can be cancelled until the store gives something", async () => {
    const j = await job(), r = await send(j);
    await cancelRequest(r.id, db);
    expect((await list())[0].state).toBe("ask");
    const second = await send((await list())[0]);
    await db.materialRequest.update({ where: { id: second.id }, data: { status: "PARTIAL" } });
    await expect(cancelRequest(second.id, db)).rejects.toThrow(/already given/);
  });
});
