// Something to look at on Receive goods and every Quality tab of the plant that fresh:start loads. Adds to what is there (nothing is wiped) and goes through the
// same services as the screens; running it again does nothing:
//
//   npm run quality:examples
//
//   Receive goods   a truck at the dock to check, one checked and waiting for its GRN, and rejected goods in the reject area; in staging two lots
//                   to check (a resin to test, a bought part without lab tests) and a rejected one to send back; one accepted on deviation in the reports
//   First QC        a moulded lot waiting, and 12 rejects from the press to decide; decided ones in the log
//   Final QC        a lot back from assembly waiting; one with failed parts in the log
//   PDI             a packed lot to sample, a lot not packed yet, a lot on hold; one sampled and released in the log
//   Before loading  a load with one lot waiting and one passed
//
// The parts are ones nobody has ordered, so the plan and what there is to buy for the real orders stay as they are, but for the little resin
// the runs use. Everything carries "EXAMPLE" (heat numbers, notes, the driver), and failed parts are scrapped, because regrinding them would
// add a regrind item to Materials. Only fresh:start takes it out again.
import { PrismaClient } from "@prisma/client";
import { PDIR_CHECKS } from "../src/lib/pdir";
import { checkAssembly, finishAssembly, leaveAssembly, sendForAssembly } from "../src/server/services/assembly";
import { createDispatch } from "../src/server/services/dispatch";
import { sortForPicking } from "../src/server/services/fifo";
import { packBoxes } from "../src/server/services/fg";
import { createGrn, createMaterialRequest, createPurchaseOrder, issueOnSlip, pickableLots, recordQc } from "../src/server/services/inventory";
import { askForAssembly } from "../src/server/services/job-materials";
import { presetFor } from "../src/server/services/qc-presets";
import { checkAtDock, receiveDelivery, recordArrival } from "../src/server/services/receiving";
import { standardIqc } from "../src/lib/receive";
import { decidePdir, requestPdir } from "../src/server/services/pdir";
import { bookProduction } from "../src/server/services/production";
import { decideFirstQc, decidePdiCheck } from "../src/server/services/quality";
import { splitPressRejects } from "../src/server/services/scrap";
import { countAndStore } from "../src/server/services/stores";

const prisma = new PrismaClient();
const NOTE = "EXAMPLE for the Quality screens";
const RESIN = "ABS-HR120-BLK", COVER = "15053191", HOLDER = "15053780", ECU = "15054409", NACELLE = "15050530"; // NACELLE gets clips at assembly
const WIP = "W1-02-04", FG = "F1-03-04", MACHINE = "IMM-01";

/** Trucks at the dock. Apart from the rest, so a plant that got the older examples gets these too. */
async function atTheDock() {
  if (await prisma.gateEntry.findFirst({ where: { invoiceNumber: { startsWith: "EXAMPLE-DOCK" } } })) return console.log("The deliveries at the dock are there already.");
  const user = async (name: string) => (await prisma.user.findUniqueOrThrow({ where: { email: `${name}@ims.local` } })).id;
  const [store, qa] = [await user("store"), await user("qa")];
  const truck = async (supplier: string, code: string, qty: number, n: number) => {
    const s = await prisma.supplier.findUniqueOrThrow({ where: { code: supplier } }), item = await prisma.item.findUniqueOrThrow({ where: { code } });
    const po = await createPurchaseOrder({ supplierId: s.id, segment: "AUTOMOTIVE", userId: store, lines: [{ itemId: item.id, qty, expectedDate: new Date() }] });
    const gate = await recordArrival({ poId: po.id, vehicleNumber: `MH12EX010${n}`, invoiceNumber: `EXAMPLE-DOCK-${n}`, dcNumber: `DC-EXAMPLE-${n}`, coaUrl: `example-coa-${code}.pdf`, lines: [{ poLineId: po.lines[0].id, dcQty: qty }], userId: store });
    const line = await prisma.gateLine.findFirstOrThrow({ where: { gateEntryId: gate.id } }), preset = await presetFor(item.id, "IQC");
    const checks = (preset?.checks ?? standardIqc(item.category)).map((c) => ({ key: c.key, label: c.label, ok: true, holds: c.holds, holdsPart: c.holdsPart }));
    return { gateId: gate.id, check: (failedQty = 0, remarks?: string) => checkAtDock({ gateLineId: line.id, countedQty: qty, supplierLotNo: `EXAMPLE-DOCK-${n}`, packs: 2, decision: "APPROVED", failedQty, remarks, checks, preset, userId: qa }) };
  };
  await truck("TEGRAL", "ABS-PLATING", 50, 1);
  await (await truck("ITW", "D0103161", 1000, 2)).check();
  const torn = await truck("ADDON", "POM-NAT", 50, 3);
  await torn.check(25, "One bag torn and wet");
  const line = await prisma.gateLine.findFirstOrThrow({ where: { gateEntryId: torn.gateId } });
  await receiveDelivery({ gateId: torn.gateId, holdLines: [line.id], closeShort: true, userId: store });
  console.log("Three deliveries added to Receive goods.");
}

async function main() {
  await atTheDock();
  if (await prisma.lot.findFirst({ where: { AND: [{ supplierLotNo: { startsWith: "EXAMPLE" } }, { NOT: { supplierLotNo: { startsWith: "EXAMPLE-DOCK" } } }] } })) return console.log("The Quality examples are there already. Nothing more was added.");

  // Everything it needs is looked up first, so it stops before it has written anything.
  const user = async (name: string) => (await prisma.user.findUniqueOrThrow({ where: { email: `${name}@ims.local` } })).id;
  const [store, qa, prod, disp] = [await user("store"), await user("qa"), await user("production"), await user("dispatch")];
  const itemId = async (code: string) => (await prisma.item.findUniqueOrThrow({ where: { code } })).id;
  const resinId = await itemId(RESIN), machine = await prisma.machine.findFirstOrThrow({ where: { code: MACHINE, active: true } });
  const customer = await prisma.customer.findFirstOrThrow({ where: { code: "TATA-IPD-1", active: true } });
  for (const code of [WIP, FG]) await prisma.location.findFirstOrThrow({ where: { code, active: true } });
  const boms = new Map((await prisma.bom.findMany({ where: { fgItem: { code: { in: [COVER, HOLDER, ECU, NACELLE] } } }, include: { mould: true, fgItem: true } })).map((b) => [b.fgItem.code, b]));
  if (boms.size !== 4) throw new Error("This adds to the plant that npm run fresh:start loads; its parts aren't here.");

  // ── IQC of lots already in staging ──
  const receive = async (supplier: string, code: string, qty: number, pack: number) => {
    const s = await prisma.supplier.findUniqueOrThrow({ where: { code: supplier } });
    const po = await createPurchaseOrder({ supplierId: s.id, segment: "AUTOMOTIVE", userId: store, lines: [{ itemId: await itemId(code), qty, expectedDate: new Date() }] });
    await createGrn({ poId: po.id, vehicleNumber: "MH12EX0001", invoiceNumber: `EXAMPLE-${code}`, coaUrl: `example-coa-${code}.pdf`, userId: store, lines: [{ poLineId: po.lines[0].id, qty, supplierLotNo: `EXAMPLE-${code}`, bags: qty / pack }] });
    return prisma.lot.findFirstOrThrow({ where: { parentLotId: null, grnLine: { grn: { poId: po.id } } } });
  };
  await receive("TEGRAL", "ABS-PLATING", 50, 25);
  await receive("ITW", "D0103161", 1000, 1000);
  const wet = await receive("ADDON", "POM-NAT", 50, 25);
  await recordQc({ lotId: wet.id, userId: qa, decision: "REJECTED", rejectAction: "RETURN", mfi: 9.1, moisturePct: 0.42, density: 1.41, tensile: 61, remarks: "Moisture 0.42%, limit 0.20%" });
  const grey = await receive("ADDON", "MB-GREY", 25, 25);
  await recordQc({ lotId: grey.id, userId: qa, decision: "DEVIATED", mfi: 14.5, moisturePct: 0.08, density: 1.32, tensile: 27, remarks: "Shade slightly light against the master plaque. Accepted for hidden parts" });
  const greyBin = await prisma.stockBalance.findFirstOrThrow({ where: { qty: { gt: 0 }, lot: { itemId: grey.itemId }, location: { type: "STORAGE", active: true } }, include: { location: true } });
  await countAndStore({ lotNumber: grey.lotNumber, countedQty: 25, toCode: greyBin.location.code, userId: store });

  // ── Parts moulded outside the plan, each run with its own resin from the store ──
  /** Gives all that is still open on a request, oldest lots first. */
  const issueAll = async (requestId: string) => {
    const lines: Parameters<typeof issueOnSlip>[0] = [];
    for (const l of await prisma.materialRequestLine.findMany({ where: { requestId } })) {
      let left = Number(l.qty);
      for (const lot of sortForPicking(await pickableLots(l.itemId))) for (const at of lot.locations) {
        const qty = Math.round(Math.min(left, at.qty) * 1000) / 1000;
        if (qty > 0) { lines.push({ requestLineId: l.id, lotNumber: lot.lotNumber, locationCode: at.code, qty, userId: store }); left -= qty; }
      }
      if (left > 1e-6) throw new Error("The store has too little material for the example runs.");
    }
    await issueOnSlip(lines);
    return lines.map((l) => ({ lotNumber: l.lotNumber, qty: l.qty }));
  };
  const run = async (code: string, good: number, rejects = 0) => {
    const bom = boms.get(code)!, { cavities, runnerWeightG } = bom.mould, shots = Math.ceil((good + rejects) / cavities);
    const kg = Math.ceil(shots * (cavities * Number(bom.partWeightG) + Number(runnerWeightG ?? 0))) / 1000;
    const mr = await createMaterialRequest({ machineId: machine.id, lines: [{ itemId: resinId, qty: kg }], userId: prod });
    const { booking, fgLotId } = await bookProduction({ bomId: bom.id, machineId: machine.id, shift: "A", shots, goodParts: good, rejectParts: rejects, materialLots: await issueAll(mr.id), requireMaterialLots: true, note: NOTE, userId: prod });
    return { bookingId: booking.id, lotNumber: (await prisma.lot.findUniqueOrThrow({ where: { id: fgLotId! } })).lotNumber };
  };
  /** First QC passes the lot, and the store puts it away. */
  const pass = async (lotNumber: string, toCode: string, made: number, scrap = 0, reason?: string) => {
    await decideFirstQc({ lotNumber, scrap, reason, userId: qa });
    await countAndStore({ lotNumber, countedQty: made - scrap, toCode, userId: store });
  };
  const pack = (lotNumber: string, boxCount: number) => packBoxes({ lotNumber, binCode: FG, customerId: customer.id, qtyPerBox: 50, boxCount, userId: disp });

  // First QC: a lot and its press rejects wait
  await run(COVER, 200, 12);

  // Final QC: one lot decided (and so in the FG store, not packed: PDI), one waiting
  const done = await run(NACELLE, 60), waits = await run(NACELLE, 120);
  await pass(done.lotNumber, WIP, 60);
  await pass(waits.lotNumber, WIP, 120);
  await sendForAssembly({ lotNumber: done.lotNumber, fromCode: WIP, qty: 60, note: NOTE, userId: store });
  await sendForAssembly({ lotNumber: waits.lotNumber, fromCode: WIP, qty: 120, note: NOTE, userId: store });
  await issueAll((await askForAssembly({ lotNumbers: [done.lotNumber, waits.lotNumber], userId: prod })).id);
  await finishAssembly({ lotNumbers: [done.lotNumber], userId: prod });
  await finishAssembly({ lotNumbers: [waits.lotNumber], userId: prod });
  const checked = await checkAssembly({ lotNumber: done.lotNumber, good: 55, bad: 5, reason: "Clip seat cracked", finalQc: true, userId: qa });
  await leaveAssembly({ lotNumbers: [checked.lotNumber], toCode: FG, userId: store });

  // PDI: a packed lot to sample, and one on hold
  const sample = await run(COVER, 300);
  await pass(sample.lotNumber, FG, 300, 12, "Short shots on cavity 2");
  await pack(sample.lotNumber, 5);
  const held = await run(COVER, 200);
  await pass(held.lotNumber, FG, 200);
  await pack(held.lotNumber, 4);
  await decidePdiCheck({ lotNumber: held.lotNumber, hold: true, reason: "Box labels show the RH part number", userId: qa });

  // Before loading: two released lots on one load, one of them checked
  const holder = await run(HOLDER, 200, 6);
  await splitPressRejects({ bookingId: holder.bookingId, regrind: 0, scrap: 6, note: "Start-up short shots", userId: qa });
  await pass(holder.lotNumber, FG, 200);
  const boxes = (await pack(holder.lotNumber, 4)).map((b) => b.boxCode);
  await decidePdiCheck({ lotNumber: holder.lotNumber, sample: boxes.slice(0, 3), boxes: [{ boxCode: boxes[1], to: "OPEN" }], scrap: 2, reason: "Scratches on the front face", userId: qa });
  const ecu = await run(ECU, 100);
  await pass(ecu.lotNumber, FG, 100);
  await decidePdiCheck({ lotNumber: ecu.lotNumber, sample: (await pack(ecu.lotNumber, 2)).map((b) => b.boxCode), userId: qa });
  const load = await createDispatch({ customerId: customer.id, vehicleNumber: "MH12EX0002", driverName: "EXAMPLE driver", userId: disp, lines: [{ itemId: boms.get(HOLDER)!.fgItemId, qty: 150 }, { itemId: boms.get(ECU)!.fgItemId, qty: 100 }] });
  await requestPdir({ dispatchId: load.id, userId: disp });
  const row = await prisma.pdirLot.findFirstOrThrow({ where: { pdir: { dispatchId: load.id }, lot: { lotNumber: ecu.lotNumber } } });
  await decidePdir({ id: row.id, sampleQty: 10, checks: { answers: Object.fromEntries(PDIR_CHECKS.map((c) => [c.key, true])), sizes: "Length 84.1, 84.0, 84.2 mm; clip gap 3.0, 3.1 mm" }, remarks: "All within drawing", userId: qa });
  console.log("Done. Every Quality tab has an example waiting, and decided ones in its QC log.");
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
