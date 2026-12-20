// A small, easy-to-read dataset: Supplier A and B, Customer A and B, Product A, B and C, RM-1 to RM-3 and so on.
// It goes through the same services as the real screens (like seed-demo.ts), so lots, the ledger, traceability and every screen stay consistent.
//
//   npx tsx prisma/seed-simple.ts
//
// Adds data only to an empty plant (no items, no lots) on a local database. Users and roles are never touched.
import { PrismaClient, type ItemCategory } from "@prisma/client";
import {
  createPurchaseOrder, createGrn, recordQc, createMaterialRequest, issueStock, DomainError,
} from "../src/server/services/inventory";
import { saveBom, bookProduction } from "../src/server/services/production";
import { packBoxes } from "../src/server/services/fg";
import { createDispatch, scanBox, completeDispatch, recordReturnable } from "../src/server/services/dispatch";
import { importDemand } from "../src/server/services/demand";
import { addGrade, createGroup, decideGrade } from "../src/server/services/equivalents";
import { blockMachine, mondayOf, placeJobs } from "../src/server/services/planning";
import { dayStart, HOUR } from "../src/lib/plant-time";
import { returnToVendor } from "../src/server/services/rtv";
import { decidePdi } from "../src/server/services/pdi";
import { approveScrap } from "../src/server/services/scrap";
import { getRule, setRule } from "../src/server/services/settings";
import { requestFirstOff, decideFirstOff } from "../src/server/services/firstoff";
import { startCount, saveCount, submitCount } from "../src/server/services/stockcount";
import { fillDummyContacts } from "./dummy-contacts";

const prisma = new PrismaClient();
const DAY = 86_400_000;
const now = new Date();
const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
const day = (n: number) => new Date(midnight + n * DAY);

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL is not a local database; refusing to add sample data.");
  if ((await prisma.item.count()) > 0 || (await prisma.lot.count()) > 0) throw new Error("The plant already has items or lots; refusing to add sample data on top.");

  const user = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const [admin, store, qa, prod, disp] = await Promise.all([user("admin@ims.local"), user("store@ims.local"), user("qa@ims.local"), user("production@ims.local"), user("dispatch@ims.local")]);

  // ── Warehouse and bins ──
  const wh = await prisma.warehouse.create({ data: { code: "WH-1", name: "Main Store" } });
  await prisma.location.create({ data: { code: "STG-01", rack: "STG", shelf: "01", bin: "01", type: "STAGING", warehouseId: wh.id } });
  for (const code of ["A-01-01", "A-01-02", "A-01-03", "F-01-01"]) {
    const [rack, shelf, bin] = code.split("-");
    await prisma.location.create({ data: { code, rack, shelf, bin, type: "STORAGE", warehouseId: wh.id } });
  }

  // ── Suppliers, customers, machines, moulds ──
  await prisma.supplier.createMany({ data: [{ code: "SUP-A", name: "Supplier A", leadTimeDays: 7 }, { code: "SUP-B", name: "Supplier B", leadTimeDays: 10 }] });
  await prisma.customer.createMany({ data: [
    { code: "CUS-A", name: "Customer A", segment: "AUTOMOTIVE", labelFormat: "OEM" },
    { code: "CUS-B", name: "Customer B", segment: "NON_AUTOMOTIVE", labelFormat: "GENERIC" },
  ] });
  await prisma.machine.createMany({ data: [{ code: "M-1", name: "Machine 1", tonnage: 100 }, { code: "M-2", name: "Machine 2", tonnage: 200 }] });
  const m1 = await prisma.machine.findUniqueOrThrow({ where: { code: "M-1" } });
  const m2 = await prisma.machine.findUniqueOrThrow({ where: { code: "M-2" } });
  // code, name, cavities, part g, runner g, machine, cycle s, min tonnage
  const moulds: [string, string, number, number, number, string, number, number][] = [
    ["MD-A", "Mould A", 2, 25, 8, m1.id, 20, 80], ["MD-B", "Mould B", 4, 40, 10, m2.id, 28, 150], ["MD-C", "Mould C", 1, 12, 5, m2.id, 15, 100],
  ];
  for (const [code, name, cavities, partG, runG, machineId, cycle, minT] of moulds) {
    await prisma.mould.create({ data: { code, name, cavities, shotWeightG: partG * cavities, runnerWeightG: runG, machineId, idealCycleSec: cycle, minTonnage: minT } });
  }

  // ── Items ──
  type I = { code: string; name: string; category: ItemCategory; uom?: string; grade?: string; min: number; rop: number; max: number; coa?: boolean; regrind?: number; price?: number };
  const items: I[] = [
    { code: "RM-1", name: "RM-1", category: "RM_RESIN", grade: "PP", min: 500, rop: 800, max: 3000, coa: true, regrind: 20 },
    { code: "RM-2", name: "RM-2", category: "RM_MASTERBATCH", min: 50, rop: 80, max: 300 },
    { code: "RM-3", name: "RM-3", category: "RM_RESIN", grade: "ABS", min: 300, rop: 500, max: 2000 },
    { code: "RG-A", name: "Regrind A", category: "REGRIND", grade: "PP", min: 0, rop: 0, max: 0 },
    { code: "CTN-A", name: "Carton A", category: "PACKAGING", uom: "NOS", min: 500, rop: 800, max: 6000 },
    { code: "CRT-A", name: "Crate A", category: "RETURNABLE", uom: "NOS", min: 0, rop: 0, max: 0 },
    { code: "PROD-A", name: "Product A", category: "FG", uom: "NOS", min: 500, rop: 1000, max: 5000, price: 45 },
    { code: "PROD-B", name: "Product B", category: "FG", uom: "NOS", min: 300, rop: 600, max: 3000, price: 80 },
    { code: "PROD-C", name: "Product C", category: "FG", uom: "NOS", min: 200, rop: 400, max: 2000, price: 20 },
  ];
  for (const i of items) {
    await prisma.item.create({ data: {
      code: i.code, name: i.name, category: i.category, uom: i.uom ?? "KG", polymerGrade: i.grade, minStock: i.min, reorderPoint: i.rop, maxStock: i.max,
      requiresCoa: i.coa ?? false, maxRegrindPct: i.regrind, unitPrice: i.price,
    } });
  }
  const item = async (code: string) => (await prisma.item.findUniqueOrThrow({ where: { code } })).id;
  const sup = async (code: string) => (await prisma.supplier.findUniqueOrThrow({ where: { code } })).id;
  const cust = async (code: string) => (await prisma.customer.findUniqueOrThrow({ where: { code } })).id;
  for (const [code, s, price] of [["RM-1", "SUP-A", 100], ["RM-1", "SUP-B", 96], ["RM-2", "SUP-A", 220], ["RM-3", "SUP-A", 135], ["RM-3", "SUP-B", 130], ["CTN-A", "SUP-B", 12]] as const) {
    await prisma.priceMaster.create({ data: { itemId: await item(code), supplierId: await sup(s), price } });
  }

  // ── Product recipes (BOMs) ──
  const L = async (code: string, kind: "RESIN" | "MASTERBATCH" | "REGRIND", pct: number) => ({ itemId: await item(code), kind, pct });
  const Q = async (code: string, qtyPerPart: number) => ({ itemId: await item(code), kind: "PACKAGING" as const, qtyPerPart });
  const mould = async (code: string) => (await prisma.mould.findUniqueOrThrow({ where: { code } })).id;
  await saveBom({ fgItemId: await item("PROD-A"), mouldId: await mould("MD-A"), partWeightG: 25, lines: [await L("RM-1", "RESIN", 95), await L("RM-2", "MASTERBATCH", 2), await L("RG-A", "REGRIND", 3), await Q("CTN-A", 0.02)] });
  await saveBom({ fgItemId: await item("PROD-B"), mouldId: await mould("MD-B"), partWeightG: 40, lines: [await L("RM-1", "RESIN", 90), await L("RM-2", "MASTERBATCH", 2), await L("RG-A", "REGRIND", 8), await Q("CTN-A", 0.02)] });
  await saveBom({ fgItemId: await item("PROD-C"), mouldId: await mould("MD-C"), partWeightG: 12, lines: [await L("RM-3", "RESIN", 98), await L("RM-2", "MASTERBATCH", 2), await Q("CTN-A", 0.01)] });
  const bomId = async (fg: string) => (await prisma.bom.findUniqueOrThrow({ where: { fgItemId: await item(fg) } })).id;

  // ── Customer orders ──
  const orders: [string, string, number, number, "FIRM" | "SPOT" | "FORECAST"][] = [
    ["CUS-A", "PROD-A", 7, 1000, "FIRM"], ["CUS-A", "PROD-B", 14, 500, "FIRM"], ["CUS-B", "PROD-C", 5, 300, "SPOT"],
    ["CUS-A", "PROD-B", 30, 800, "FORECAST"], ["CUS-B", "PROD-C", 45, 600, "FORECAST"],
  ];
  await importDemand({
    fileName: "demand-simple.csv", rowErrors: [], replaceForecast: false, userId: admin,
    rows: orders.map(([c, p, due, qty, type], i) => ({ row: i + 2, customerCode: c, partCode: p, dueDate: day(due), qty, type })),
  });

  // ── Buying and receiving ──
  const receive = async (s: string, code: string, qty: number, heat: string, coa?: string) => {
    const po = await createPurchaseOrder({ supplierId: await sup(s), segment: "NON_AUTOMOTIVE", userId: store, lines: [{ itemId: await item(code), qty, expectedDate: day(0) }] });
    const grn = await createGrn({ poId: po.id, vehicleNumber: "MH12AB1234", invoiceNumber: `INV-${heat}`, userId: store, coaUrl: coa, lines: [{ poLineId: po.lines[0].id, qty, supplierLotNo: heat }] });
    return prisma.lot.findFirstOrThrow({ where: { grnLine: { grnId: grn.id } } });
  };
  // RM-1 from Supplier A: 1,200 ordered, 1,000 passes QC, 200 fails and goes back
  const poResin = await createPurchaseOrder({ supplierId: await sup("SUP-A"), segment: "NON_AUTOMOTIVE", userId: store, lines: [{ itemId: await item("RM-1"), qty: 1200, expectedDate: day(0) }] });
  const grnResin = await createGrn({
    poId: poResin.id, vehicleNumber: "MH12AB1234", invoiceNumber: "INV-A-77", coaUrl: "coa-resin-a.pdf", userId: store,
    lines: [{ poLineId: poResin.lines[0].id, qty: 1000, supplierLotNo: "HEAT-5521", bags: 40 }, { poLineId: poResin.lines[0].id, qty: 200, supplierLotNo: "HEAT-5522", bags: 8 }],
  });
  const resinLots = await prisma.lot.findMany({ where: { grnLine: { grnId: grnResin.id } }, orderBy: { supplierLotNo: "asc" } });
  const [resinGood, resinBad] = resinLots;
  await recordQc({ lotId: resinGood.id, userId: qa, decision: "APPROVED", mfi: 12.4, moisturePct: 0.02, density: 0.905, countedQty: 1000, putawayLocationCode: "A-01-01" });
  await recordQc({ lotId: resinBad.id, userId: qa, decision: "REJECTED", remarks: "Moisture too high", mfi: 12.1, moisturePct: 0.45, countedQty: 200 });
  await returnToVendor({ lotNumber: resinBad.lotNumber, qty: 200, reason: "Moisture too high. Sent back to Supplier A with the test report.", userId: store });

  const mbLot = await receive("SUP-A", "RM-2", 200, "MB-1001");
  await recordQc({ lotId: mbLot.id, userId: qa, decision: "APPROVED", mfi: 11.9, countedQty: 200, putawayLocationCode: "A-01-02" });
  const ctnLot = await receive("SUP-B", "CTN-A", 5000, "CTN-2001");
  await recordQc({ lotId: ctnLot.id, userId: qa, decision: "APPROVED", countedQty: 5000, putawayLocationCode: "A-01-03" });
  await receive("SUP-A", "RM-2", 100, "MB-1002"); // arrived today, still waiting for QC
  await createPurchaseOrder({ supplierId: await sup("SUP-B"), segment: "NON_AUTOMOTIVE", userId: store, lines: [{ itemId: await item("RM-1"), qty: 2000, expectedDate: day(5) }] }); // on its way

  // ── Material to the floor, then a production run ──
  const req = await createMaterialRequest({ machineId: m1.id, userId: prod, lines: [{ itemId: await item("RM-1"), qty: 30 }, { itemId: await item("RM-2"), qty: 1 }] });
  const reqLines = await prisma.materialRequestLine.findMany({ where: { requestId: req.id } });
  const lineFor = async (code: string) => reqLines.find((l) => l.itemId === item_ids[code])!;
  const item_ids: Record<string, string> = { "RM-1": await item("RM-1"), "RM-2": await item("RM-2") };
  await issueStock({ requestLineId: (await lineFor("RM-1")).id, lotNumber: resinGood.lotNumber, locationCode: "A-01-01", qty: 30, userId: store });
  await issueStock({ requestLineId: (await lineFor("RM-2")).id, lotNumber: mbLot.lotNumber, locationCode: "A-01-02", qty: 1, userId: store });

  const firstQc = await getRule("requireFirstQc"); // this run is already through First QC: book it straight into its bin
  await setRule("requireFirstQc", false);
  const run = await bookProduction({
    bomId: await bomId("PROD-A"), machineId: m1.id, shift: "A", shots: 500, goodParts: 950, rejectParts: 50,
    fgLocationCode: "F-01-01", regrindLocationCode: "A-01-02",
    materialLots: [{ lotNumber: resinGood.lotNumber, qty: 28 }, { lotNumber: mbLot.lotNumber, qty: 0.6 }], requireMaterialLots: true, userId: prod,
  });
  await setRule("requireFirstQc", firstQc);
  await approveScrap({ bookingId: run.booking.id, parts: 50, kind: "REGRIND", regrindLocationCode: "A-01-02", userId: qa });
  const fgLot = await prisma.lot.findUniqueOrThrow({ where: { id: run.fgLotId! } });
  await decidePdi({ lotNumber: fgLot.lotNumber, release: true, userId: qa });
  const fo = await requestFirstOff({ machineId: m1.id, bomId: await bomId("PROD-A"), shift: "A", note: "New set-up on Mould A", userId: prod });
  await decideFirstOff({ id: fo.id, approve: true, note: "First parts within tolerance", userId: qa });

  // ── Pack, ship, crates ──
  const customerA = await cust("CUS-A");
  const toShip = await packBoxes({ lotNumber: fgLot.lotNumber, binCode: "F-01-01", customerId: customerA, qtyPerBox: 250, boxCount: 2, userId: prod });
  await packBoxes({ lotNumber: fgLot.lotNumber, binCode: "F-01-01", customerId: customerA, qtyPerBox: 225, boxCount: 2, userId: prod });
  const dc = await createDispatch({ customerId: customerA, lines: [{ itemId: await item("PROD-A"), qty: 500 }], userId: disp });
  for (const b of toShip) await scanBox({ dispatchId: dc.id, scan: b.boxCode });
  await completeDispatch({ dispatchId: dc.id, crates: [{ itemId: await item("CRT-A"), qty: 20 }], userId: disp });
  await recordReturnable({ customerId: customerA, itemId: await item("CRT-A"), move: "RETURNED", qty: 5, note: "Returned by Customer A", userId: disp });

  // ── Equivalent grades, a count waiting for approval, the machine plan ──
  const group = await createGroup({ name: "RM-1 equivalents", itemId: await item("RM-1"), spec: "Same specification from either supplier" });
  const a1 = await addGrade({ groupId: group.id, gradeName: "Grade A1", supplierId: await sup("SUP-A"), datasheetRef: "datasheet-a1", trialRef: "trial-a1", userId: prod });
  await decideGrade({ gradeId: a1.id, decision: "APPROVE_ALL", userId: qa });
  await addGrade({ groupId: group.id, gradeName: "Grade B1", supplierId: await sup("SUP-B"), datasheetRef: "datasheet-b1", userId: prod }); // waiting for QA

  const count = await startCount({ locationCode: "A-01-01", userId: store });
  const sheet = await prisma.stockCountLine.findMany({ where: { countId: count.id }, include: { lot: true } });
  await saveCount(count.id, sheet.map((l) => ({ lotNumber: l.lot.lotNumber, countedQty: l.lotId === resinGood.id ? 968 : Number(l.systemQty) })), store);
  await submitCount(count.id, store);

  const monday = mondayOf(new Date());
  const dayOf = (i: number) => new Date(monday.getTime() + i * DAY).toISOString().slice(0, 10);
  for (const [m, d, fg] of [[m1.id, 7, "PROD-A"], [m1.id, 8, "PROD-A"], [m2.id, 7, "PROD-B"], [m2.id, 8, "PROD-B"], [m2.id, 9, "PROD-C"]] as const) {
    await placeJobs([{ machineId: m, start: dayStart(dayOf(d)) + 6 * HOUR, fgItemId: await item(fg), qty: 5000 }], { userId: admin });
  }
  await blockMachine({ machineId: m1.id, start: dayStart(dayOf(9)) + 9 * HOUR, hours: 8, kind: "PM", note: "Machine 1 service", userId: admin });

  // ── Maintenance history ──
  const mouldA = await prisma.mould.findUniqueOrThrow({ where: { code: "MD-A" } });
  await prisma.downtime.create({ data: { machineId: m1.id, mouldId: mouldA.id, day: day(0), shift: "A", reason: "MOULD_CHANGE", minutes: 45, userId: prod } });
  await prisma.pmRecord.create({ data: { mouldId: mouldA.id, shotsAtPm: 50000, checks: "Clean vents\nGrease slides", photoRef: "pm-mould-a.jpg", note: "PM at 50,000 shots", userId: prod, createdAt: new Date(Date.now() - 20 * DAY) } });
  await prisma.repairTicket.create({ data: { mouldId: mouldA.id, kind: "REPAIR", summary: "Cooling line leak fixed", downtimeMin: 90, photoRef: "repair-mould-a.jpg", userId: prod, createdAt: new Date(Date.now() - 10 * DAY) } });

  await prisma.customer.updateMany({ where: { segment: "AUTOMOTIVE" }, data: { pdirRequired: true } }); // QA checks their loads from now on
  await fillDummyContacts(prisma);
  console.log("Simple sample data loaded: Supplier A/B, Customer A/B, Product A/B/C, RM-1, POs, lots, a production run, a dispatch and more.");
}

main()
  .catch((e) => { console.error(e instanceof DomainError ? `Rule violation: ${e.message}` : e); process.exit(1); })
  .finally(() => prisma.$disconnect());
