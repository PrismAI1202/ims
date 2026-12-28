// The smallest complete plant, with plain names, for walking the whole flow by hand from a new PO to a dispatch.
// Wipes the plant's data first (users, roles and settings stay; see wipe.ts):
//
//   npm run dryrun:reset -- --yes
//
// 3 suppliers, 3 customers, 2 machines, 15 bought items, 5 products with a BOM each (Product 4 and 5 are spares with no orders).
// Two supplier POs and two customer POs are closed: they went through the same services as the screens, so stock, the ledger and
// Traceability agree. Two of each are open, for the dry run to carry on with. Three more sent orders come from dryrun-finished.ts.
import { PrismaClient } from "@prisma/client";
import { createPurchaseOrder, createGrn, recordQc, issueOnSlip, pickableLots } from "../src/server/services/inventory";
import { addBin, createCustomer, createItemWithSupplier, createMachine, createMould, createSupplier } from "../src/server/services/masters";
import { setFirstSellingPrice } from "../src/server/services/prices";
import { saveBom, bookProduction } from "../src/server/services/production";
import { createCustomerOrder } from "../src/server/services/demand";
import { placeJobs } from "../src/server/services/planning";
import { askForAssembly, askForJobs } from "../src/server/services/job-materials";
import { decideFirstQc, decidePdiCheck } from "../src/server/services/quality";
import { countAndStore, receiveReturn, sendToFg } from "../src/server/services/stores";
import { sendForAssembly, checkAssembly, finishAssembly, leaveAssembly } from "../src/server/services/assembly";
import { packBoxes } from "../src/server/services/fg";
import { createDispatch, scanBox, completeDispatch } from "../src/server/services/dispatch";
import { requestPdir, decidePdir } from "../src/server/services/pdir";
import { getRule } from "../src/server/services/settings";
import { PDIR_CHECKS } from "../src/lib/pdir";
import { fillDummyContacts } from "./dummy-contacts";
import { wipePlant } from "./wipe";
import { addFinishedOrders } from "./dryrun-finished";

const prisma = new PrismaClient();
const DAY = 86_400_000, HOUR = 3_600_000;
const day = (n: number) => new Date(Math.floor(Date.now() / DAY) * DAY + n * DAY);

// code, name, category, polymer, pack size, min, reorder, max, starting stock, bin, price per supplier
type Bought = [string, string, "RM_RESIN" | "RM_MASTERBATCH" | "BOP" | "PACKAGING", string | undefined, number, number, number, number, number, string, Partial<Record<"S1" | "S2" | "S3", number>>];
const BOUGHT: Bought[] = [
  ["RM-1", "Resin 1 (PP)", "RM_RESIN", "PP", 25, 100, 200, 1000, 500, "R1-01-01", { S1: 100, S3: 105 }],
  ["RM-2", "Resin 2 (ABS)", "RM_RESIN", "ABS", 25, 100, 200, 1000, 500, "R1-01-02", { S1: 150, S3: 155 }],
  ["RM-3", "Resin 3 (PP)", "RM_RESIN", "PP", 25, 100, 200, 1000, 500, "R1-01-03", { S1: 110 }],
  ["RM-4", "Resin 4 (ABS)", "RM_RESIN", "ABS", 25, 100, 200, 1000, 500, "R1-01-04", { S1: 160 }],
  ["MB-1", "Masterbatch 1", "RM_MASTERBATCH", undefined, 5, 5, 10, 50, 25, "R1-02-01", { S1: 300 }],
  ["MB-2", "Masterbatch 2", "RM_MASTERBATCH", undefined, 5, 5, 10, 50, 25, "R1-02-02", { S1: 300 }],
  ["MB-3", "Masterbatch 3", "RM_MASTERBATCH", undefined, 5, 5, 10, 50, 25, "R1-02-03", { S1: 300 }],
  ["BOP-1", "Bought part 1", "BOP", undefined, 100, 500, 1000, 10000, 5000, "R1-03-01", { S2: 2, S3: 2.2 }],
  ["BOP-2", "Bought part 2", "BOP", undefined, 100, 500, 1000, 10000, 5000, "R1-03-02", { S2: 3 }],
  ["BOP-3", "Bought part 3", "BOP", undefined, 100, 500, 1000, 10000, 5000, "R1-03-03", { S2: 4 }],
  ["BOP-4", "Bought part 4", "BOP", undefined, 100, 500, 1000, 10000, 5000, "R1-03-04", { S2: 5, S3: 5.5 }],
  ["PKG-1", "Box", "PACKAGING", undefined, 10, 50, 100, 1000, 500, "P1-01-01", { S2: 20, S3: 21 }],
  ["PKG-2", "Poly bag", "PACKAGING", undefined, 100, 500, 1000, 10000, 5000, "P1-01-02", { S2: 1 }],
  ["PKG-3", "Label", "PACKAGING", undefined, 10, 50, 100, 1000, 500, "P1-01-03", { S2: 1 }],
  ["PKG-4", "Divider", "PACKAGING", undefined, 10, 50, 100, 1000, 500, "P1-01-04", { S2: 5 }],
];

// Product n: part weight (g), machine, selling price, and its BOM. Percentages for what is melted, pieces per part for the rest.
const PRODUCTS: [string, number, "M-1" | "M-2", number, Record<string, number>][] = [
  ["FG-1", 50, "M-1", 20, { "RM-1": 90, "MB-1": 2, "RG-1": 8, "PKG-1": 0.02, "PKG-2": 1, "PKG-3": 0.02 }],
  ["FG-2", 40, "M-2", 30, { "RM-2": 98, "MB-2": 2, "BOP-1": 1, "BOP-2": 1, "PKG-1": 0.02, "PKG-2": 1 }],
  ["FG-3", 80, "M-1", 45, { "RM-1": 70, "RM-3": 28, "MB-3": 2, "BOP-3": 1, "BOP-4": 2, "PKG-1": 0.02, "PKG-3": 0.02 }],
  ["FG-4", 60, "M-2", 35, { "RM-4": 98, "MB-1": 2, "BOP-1": 1, "PKG-1": 0.02, "PKG-4": 0.02 }],
  ["FG-5", 100, "M-2", 60, { "RM-2": 60, "RM-4": 38, "MB-2": 2, "BOP-1": 1, "BOP-2": 1, "BOP-3": 1, "BOP-4": 1, "PKG-1": 0.02, "PKG-2": 1, "PKG-4": 0.02 }],
];
const KIND = { RM: "RESIN", MB: "MASTERBATCH", RG: "REGRIND", BOP: "BOP", PKG: "PACKAGING" } as const;

async function load() {
  for (const rule of ["requireFirstQc", "requirePdi"] as const) if (!(await getRule(rule))) throw new Error(`The plant rule ${rule} is off. Switch it on under Settings first: the closed orders go through that check.`);
  const user = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const [store, qa, prod, disp, planner] = await Promise.all(["store", "qa", "production", "dispatch", "planner"].map((u) => user(`${u}@ims.local`)));

  // ── Bins: one per item ──
  const wh = await prisma.warehouse.create({ data: { code: "WH-1", name: "Main store" } });
  await prisma.location.create({ data: { code: "STG-01", rack: "STG", shelf: "01", bin: "01", type: "STAGING", warehouseId: wh.id } });
  const bins: [string, string][] = [
    ...BOUGHT.map((b): [string, string] => [b[9], b[2] === "PACKAGING" ? "PKG" : "RM"]),
    ...[1, 2].map((n): [string, string] => [`G1-01-0${n}`, "REGRIND"]),
    ...PRODUCTS.flatMap((_, i): [string, string][] => [[`W1-01-0${i + 1}`, "WIP"], [`F1-01-0${i + 1}`, "FG"]]),
    ["C1-01-01", "CONSUMABLES"],
  ];
  for (const [code, kind] of bins.sort()) { const [rack, shelf, bin] = code.split("-"); await addBin({ rack, shelf, bin, store: kind }); }

  // ── Suppliers, customers, machines, moulds ──
  const S: Record<string, string> = {}, C: Record<string, string> = {}, M: Record<string, string> = {}, I: Record<string, string> = {};
  for (const [n, leadTimeDays] of [[1, 7], [2, 5], [3, 10]]) S[`S${n}`] = (await createSupplier({ code: `SUP-${n}`, name: `Supplier ${n}`, leadTimeDays })).id;
  for (const n of [1, 2, 3]) C[`C${n}`] = (await createCustomer({ code: `CUS-${n}`, name: `Customer ${n}`, segment: n === 1 ? "AUTOMOTIVE" : "NON_AUTOMOTIVE", labelFormat: "GENERIC" })).id;
  for (const n of [1, 2]) M[`M-${n}`] = (await createMachine({ code: `M-${n}`, name: `Machine ${n}`, tonnage: n * 100 })).id;

  // ── Items and BOMs ──
  for (const [code, name, category, polymerGrade, packSize, minStock, reorderPoint, maxStock, , , prices] of BOUGHT) {
    I[code] = (await createItemWithSupplier(
      { code, name, category, uom: category.startsWith("RM_") ? "KG" : "NOS", polymerGrade, packSize, minStock, reorderPoint, maxStock, requiresCoa: code === "RM-1", maxRegrindPct: category === "RM_RESIN" ? 20 : undefined },
      Object.entries(prices).map(([s, price]) => ({ supplierId: S[s], price })),
    )).id;
  }
  for (const [n, polymerGrade] of [[1, "PP"], [2, "ABS"]]) I[`RG-${n}`] = (await createItemWithSupplier({ code: `RG-${n}`, name: `Regrind ${n} (${polymerGrade})`, category: "REGRIND", uom: "KG", polymerGrade, minStock: 0, reorderPoint: 0, maxStock: 0 }, null)).id;
  const bomOf: Record<string, string> = {};
  for (const [i, [code, partWeightG, machine, price, bom]] of PRODUCTS.entries()) {
    I[code] = (await createItemWithSupplier({ code, name: `Product ${i + 1}`, category: "FG", uom: "NOS", packSize: 50, minStock: 0, reorderPoint: 0, maxStock: 0 }, null)).id;
    await prisma.$transaction((tx) => setFirstSellingPrice(tx, I[code], price));
    const mould = await createMould({ code: `MD-${i + 1}`, name: `Mould ${i + 1}`, cavities: 2, shotWeightG: partWeightG * 2 + 10, runnerWeightG: 10, machineId: M[machine] });
    await prisma.mould.update({ where: { id: mould.id }, data: { idealCycleSec: 30, minTonnage: 80 } }); // every mould fits both machines
    const lines = Object.entries(bom).map(([item, v]) => {
      const kind = KIND[item.split("-")[0] as keyof typeof KIND];
      return { itemId: I[item], kind, ...(item === "BOP-2" && { stage: "ASSEMBLY" as const }), ...(kind === "BOP" || kind === "PACKAGING" ? { qtyPerPart: v } : { pct: v }) };
    });
    bomOf[code] = (await saveBom({ fgItemId: I[code], mouldId: mould.id, partWeightG, lines })).id;
  }

  // ── The two closed supplier POs: everything in stock came in on these, raised a lead time ago ──
  for (const [n, s, days] of [[1, "S1", 7], [2, "S2", 5]] as const) {
    const items = BOUGHT.filter((b) => s in b[10]);
    const po = await createPurchaseOrder({ supplierId: S[s], segment: "NON_AUTOMOTIVE", userId: store, lines: items.map((b) => ({ itemId: I[b[0]], qty: b[8], expectedDate: day(0) })) });
    const raised = new Date(Date.now() - days * DAY);
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { createdAt: raised, poNumber: `PO-${raised.toISOString().slice(2, 10).replace(/-/g, "")}-001` } });
    const codeOf = new Map(items.map((b) => [I[b[0]], b]));
    await createGrn({
      poId: po.id, vehicleNumber: `MH12AB000${n}`, invoiceNumber: `INV-${n}`, coaUrl: `coa-${n}.pdf`, userId: store,
      lines: po.lines.map((l) => ({ poLineId: l.id, qty: Number(l.qty), supplierLotNo: `HEAT-${codeOf.get(l.itemId)![0]}`, bags: Number(l.qty) / codeOf.get(l.itemId)![4] })),
    });
    for (const lot of await prisma.lot.findMany({ where: { itemId: { in: items.map((b) => I[b[0]]) } }, orderBy: { lotNumber: "asc" } })) {
      const melted = codeOf.get(lot.itemId)![2].startsWith("RM_");
      await recordQc({ lotId: lot.id, userId: qa, decision: "APPROVED", ...(melted ? { mfi: 12, moisturePct: 0.03, density: 0.905, tensile: 30 } : { remarks: "Bought part, no lab tests. Count and look checked" }) });
      await countAndStore({ lotNumber: lot.lotNumber, countedQty: Number(lot.receivedQty), toCode: codeOf.get(lot.itemId)![9], userId: store });
    }
  }

  // ── The two closed customer POs: made, checked, packed and sent. Product 2 goes through assembly ──
  const QTY = 1000, PER_BOX = 50;
  for (const [ref, c, fg, machine] of [["CPO-1", "C1", "FG-1", "M-1"], ["CPO-2", "C2", "FG-2", "M-2"]] as const) {
    const n = fg.slice(-1), wip = `W1-01-0${n}`, fgBin = `F1-01-0${n}`;
    await createCustomerOrder({ customerId: C[c], type: "FIRM", ref, userId: planner, lines: [{ fgItemId: I[fg], qty: QTY, dueDate: day(1) }] });
    const order = await prisma.demandLine.findFirstOrThrow({ where: { customerRef: ref } });
    if (fg === "FG-1") { // its BOM blends in regrind, and a new plant has none yet
      const rg = await receiveReturn({ itemId: I["RG-1"], qty: 20, source: "RUNNER", reason: "Opening stock of runners", returnForId: order.id, userId: store });
      await countAndStore({ lotNumber: rg.lotNumber, countedQty: 20, toCode: "G1-01-01", userId: store });
    }

    const start = Date.now() - 8 * HOUR, then = new Date(start); // planned for this morning's shift
    await placeJobs([{ machineId: M[machine], fgItemId: I[fg], qty: QTY, start, demandLineId: order.id }], { userId: planner }, undefined, then);
    const job = await prisma.planSlot.findFirstOrThrow({ where: { demandLineId: order.id } });
    const [asked] = await askForJobs({ jobs: [{ planSlotId: job.id, seen: { requests: 0, jobQty: QTY } }], userId: prod }, undefined, new Date(start + 60_000));
    const wanted = await prisma.materialRequestLine.findMany({ where: { requestId: asked.id }, include: { item: true } });
    const given: { requestLineId: string; lotNumber: string; locationCode: string; qty: number; userId: string }[] = [];
    for (const l of wanted) {
      const lot = (await pickableLots(l.itemId))[0];
      if (!lot) throw new Error(`${l.item.code} was asked for but isn't in stock.`);
      given.push({ requestLineId: l.id, lotNumber: lot.lotNumber, locationCode: lot.locations[0].code, qty: Number(l.qty), userId: store });
    }
    await issueOnSlip(given);
    const fed = wanted.flatMap((l, i) => (l.item.category.startsWith("RM_") ? [{ lotNumber: given[i].lotNumber, qty: given[i].qty }] : []));
    const run = await bookProduction({ bomId: bomOf[fg], machineId: M[machine], shift: "A", shots: QTY / 2, goodParts: QTY, rejectParts: 0, materialLots: fed, requireMaterialLots: true, regrindLocationCode: `G1-01-0${n}`, userId: prod, planSlotId: job.id });

    const { lotNumber } = await prisma.lot.findUniqueOrThrow({ where: { id: run.fgLotId } });
    await decideFirstQc({ lotNumber, userId: qa });
    await countAndStore({ lotNumber, countedQty: QTY, toCode: wip, userId: store });
    if (fg === "FG-2") {
      await sendForAssembly({ lotNumber, fromCode: wip, qty: QTY, userId: store });
      const parts = await askForAssembly({ lotNumbers: [lotNumber], userId: prod }), pick = [];
      for (const l of await prisma.materialRequestLine.findMany({ where: { requestId: parts.id } })) {
        const from = (await pickableLots(l.itemId))[0];
        pick.push({ requestLineId: l.id, lotNumber: from.lotNumber, locationCode: from.locations[0].code, qty: Number(l.qty), userId: store });
      }
      await issueOnSlip(pick);
      await finishAssembly({ lotNumbers: [lotNumber], userId: prod });
      await checkAssembly({ lotNumber, good: QTY, bad: 0, finalQc: true, userId: qa });
      await leaveAssembly({ lotNumbers: [lotNumber], toCode: fgBin, userId: store });
    } else await sendToFg({ lotNumber, fromCode: wip, toCode: fgBin, qty: QTY, userId: store });
    if ((await prisma.lot.findUniqueOrThrow({ where: { lotNumber } })).pdiStatus === "PENDING") await decidePdiCheck({ lotNumber, userId: qa });
    const boxes = await packBoxes({ lotNumber, binCode: fgBin, demandLineId: order.id, qtyPerBox: PER_BOX, boxCount: QTY / PER_BOX, userId: disp });

    const load = await createDispatch({ customerId: C[c], vehicleNumber: `MH12CD000${n}`, driverName: `Driver ${n}`, userId: disp, lines: [{ itemId: I[fg], qty: QTY }] });
    if (load.pdirRequired) {
      await requestPdir({ dispatchId: load.id, userId: disp });
      for (const row of await prisma.pdirLot.findMany({ where: { pdir: { dispatchId: load.id } } })) {
        await decidePdir({ id: row.id, sampleQty: 10, checks: { answers: Object.fromEntries(PDIR_CHECKS.map((k) => [k.key, true])), sizes: "As per drawing" }, userId: qa });
      }
    }
    for (const b of boxes) await scanBox({ dispatchId: load.id, scan: b.boxCode });
    await completeDispatch({ dispatchId: load.id, userId: disp });
  }

  // ── Open: two supplier POs on their way, and two customer POs to make ──
  const buy = (s: string, due: number, lines: Record<string, number>) => createPurchaseOrder({ supplierId: S[s], segment: "NON_AUTOMOTIVE", userId: store, lines: Object.entries(lines).map(([code, qty]) => ({ itemId: I[code], qty, expectedDate: day(due) })) });
  await buy("S1", 5, { "RM-2": 500, "MB-1": 25 });
  await buy("S3", 7, { "BOP-1": 2000, "PKG-1": 200 });
  await createCustomerOrder({ customerId: C.C3, type: "FIRM", ref: "CPO-3", userId: planner, lines: [{ fgItemId: I["FG-3"], qty: 3000, dueDate: day(14) }] });
  await createCustomerOrder({ customerId: C.C1, type: "FIRM", ref: "CPO-4", userId: planner, lines: [{ fgItemId: I["FG-1"], qty: 2000, dueDate: day(21) }] });

  await addFinishedOrders(prisma); // CPO-5 to CPO-7, sent; and one supplier delivery through IQC

  await fillDummyContacts(prisma);
}

async function main() {
  await wipePlant(prisma);
  console.log("Loading the dry-run plant…");
  await load();
  const pos = await prisma.purchaseOrder.findMany({ orderBy: { poNumber: "asc" }, include: { supplier: true } });
  console.log(`Done. Supplier POs: ${pos.map((p) => `${p.poNumber} ${p.supplier.name} ${p.status}`).join("; ")}. Customer POs: CPO-1, CPO-2 and CPO-5 to CPO-7 sent, CPO-3 and CPO-4 open.`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
