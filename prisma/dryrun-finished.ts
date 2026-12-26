// Three more customer orders done from start to finish on the dry-run plant, so BOM variance and the QC log have something to show.
// They go through the same services as the screens. Adds to what is there (nothing is wiped); safe to run again, it skips what is done:
//
//   npm run dryrun:finished
//
// `dryrun:reset` calls this too. What each order shows:
//   CPO-5  Customer 2, Product 4:  First QC fails 20 (scrap: it has an insert). The store gives two whole sacks of resin and only 6 kg comes
//          back, so BOM variance shows resin "Used more". Everything else that went out in whole packs comes back after each run.
//   CPO-6  Customer 3, Product 3:  30 rejected at the press (scrapped), 10 fail at PDI. Material issued as asked: on the BOM.
//   CPO-7  Customer 1, Product 1:  automotive, so QA checks the load (PDIR). First QC fails 40: 30 to regrind, 10 to scrap. The store gives
//          6 kg more regrind than the BOM allows, so BOM variance shows "Over BOM regrind".
// Plus one supplier delivery for IQC: readings entered, one lot accepted on deviation, one rejected and sent back, one with a note in place of tests.
import { PrismaClient } from "@prisma/client";
import { createPurchaseOrder, createGrn, recordQc, issueOnSlip, pickableLots } from "../src/server/services/inventory";
import { sortForPicking } from "../src/server/services/fifo";
import { bookProduction } from "../src/server/services/production";
import { createCustomerOrder } from "../src/server/services/demand";
import { askForJobs } from "../src/server/services/job-materials";
import { decideFirstQc, decidePdiCheck } from "../src/server/services/quality";
import { countAndStore, receiveReturn, sendToFg } from "../src/server/services/stores";
import { returnMaterial } from "../src/server/services/returns";
import { returnToVendor } from "../src/server/services/rtv";
import { splitPressRejects } from "../src/server/services/scrap";
import { packBoxes } from "../src/server/services/fg";
import { createDispatch, scanBox, completeDispatch } from "../src/server/services/dispatch";
import { requestPdir, decidePdir } from "../src/server/services/pdir";
import { PDIR_CHECKS } from "../src/lib/pdir";
import { mouldingMin } from "../src/lib/machine-plan";
import { expectedConsumption } from "../src/server/services/bom-math";

const DAY = 86_400_000, HOUR = 3_600_000, MIN = 60_000;
const day = (n: number) => new Date(Math.floor(Date.now() / DAY) * DAY + n * DAY);
const PER_BOX = 50;

interface Order {
  ref: string; customer: string; fg: string; machine: string; qty: number; startDay: number;
  good: number; pressRejects?: number; firstQc?: { regrind: number; scrap: number; reason: string }; pdiScrap?: { qty: number; reason: string };
  /** More than asked for one material: the extra and why (logged on the slip), and what comes back from the machine after the run. */
  extra?: { item: string; qty: number; reason: string; returned?: number };
}
const ORDERS: Order[] = [
  { ref: "CPO-5", customer: "CUS-2", fg: "FG-4", machine: "M-2", qty: 600, startDay: -5, good: 620, firstQc: { regrind: 0, scrap: 20, reason: "Sink marks near the insert" },
    extra: { item: "RM-4", qty: 0, reason: "Whole sacks", returned: 6 } },
  { ref: "CPO-6", customer: "CUS-3", fg: "FG-3", machine: "M-1", qty: 800, startDay: -6, good: 810, pressRejects: 30, pdiScrap: { qty: 10, reason: "Short shot found at PDI" } },
  { ref: "CPO-7", customer: "CUS-1", fg: "FG-1", machine: "M-1", qty: 1000, startDay: -4, good: 1040, firstQc: { regrind: 30, scrap: 10, reason: "Flow marks" },
    extra: { item: "RG-1", qty: 6, reason: "Used up runner regrind from the last run" } },
];

export async function addFinishedOrders(prisma: PrismaClient) {
  const user = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const [store, qa, prod, disp, planner] = await Promise.all(["store", "qa", "production", "dispatch", "planner"].map((u) => user(`${u}@ims.local`)));
  const byCode = async <T extends { id: string; code: string }>(rows: T[]) => Object.fromEntries(rows.map((r) => [r.code, r.id]));
  const I = await byCode(await prisma.item.findMany({ select: { id: true, code: true } }));
  const S = await byCode(await prisma.supplier.findMany({ select: { id: true, code: true } }));
  const C = await byCode(await prisma.customer.findMany({ select: { id: true, code: true } }));
  const M = await byCode(await prisma.machine.findMany({ select: { id: true, code: true } }));
  for (const [what, map, codes] of [["item", I, ["FG-1", "FG-3", "FG-4", "RM-1", "RM-3", "MB-3", "BOP-4", "PKG-1", "RG-1"]], ["supplier", S, ["SUP-1", "SUP-3"]], ["customer", C, ["CUS-1", "CUS-2", "CUS-3"]], ["machine", M, ["M-1", "M-2"]]] as const) {
    for (const c of codes) if (!map[c]) throw new Error(`No ${what} ${c}: this adds to the dry-run plant. Run npm run dryrun:reset -- --yes first.`);
  }

  // ── A supplier delivery for IQC ──
  const delivery = async (supplier: string, lines: [string, number, number][]) => {
    const po = await createPurchaseOrder({ supplierId: S[supplier], segment: "NON_AUTOMOTIVE", userId: store, lines: lines.map(([code, qty]) => ({ itemId: I[code], qty, expectedDate: day(-1) })) });
    await createGrn({ poId: po.id, vehicleNumber: "MH12EF0101", invoiceNumber: `INV-${supplier}-QA`, coaUrl: `coa-${supplier}-qa.pdf`, userId: store,
      lines: po.lines.map((l) => { const [code, qty, bag] = lines.find(([c]) => I[c] === l.itemId)!; return { poLineId: l.id, qty, supplierLotNo: `HEAT-${code}-B`, bags: qty / bag }; }) });
    return new Map((await prisma.lot.findMany({ where: { grnLine: { grn: { poId: po.id } } } })).map((l) => [Object.keys(I).find((c) => I[c] === l.itemId)!, l]));
  };
  // Safe to run again: what is already done is skipped, and an order that stopped before anything was issued carries on.
  const done = async (heat: string) => !!(await prisma.lot.findFirst({ where: { supplierLotNo: heat } }));
  if (!(await done("HEAT-RM-3-B"))) {
    const s1 = await delivery("SUP-1", [["RM-3", 100, 25], ["MB-3", 10, 5]]);
    await recordQc({ lotId: s1.get("RM-3")!.id, userId: qa, decision: "APPROVED", mfi: 11.8, moisturePct: 0.02, density: 0.903, tensile: 31.5 });
    await recordQc({ lotId: s1.get("MB-3")!.id, userId: qa, decision: "APPROVED", mfi: 14.2, moisturePct: 0.05, density: 1.12, tensile: 28, remarks: "Colour matched to the master plaque" });
    const s3 = await delivery("SUP-3", [["RM-1", 100, 25], ["BOP-4", 1000, 100], ["PKG-1", 100, 10]]);
    await recordQc({ lotId: s3.get("RM-1")!.id, userId: qa, decision: "REJECTED", rejectAction: "RETURN", mfi: 12.1, moisturePct: 0.31, density: 0.904, remarks: "Moisture 0.31%, limit 0.10%" });
    await returnToVendor({ lotNumber: s3.get("RM-1")!.lotNumber, qty: 100, reason: "Moisture 0.31%, above the 0.10% limit", userId: store });
    await recordQc({ lotId: s3.get("BOP-4")!.id, userId: qa, decision: "DEVIATED", remarks: "Bought part, no lab tests. Light flash on about 2%: accepted on deviation, trimmed at the press" });
    await recordQc({ lotId: s3.get("PKG-1")!.id, userId: qa, decision: "APPROVED", remarks: "Packaging, no lab tests. Size and print checked" });
    for (const [code, bin] of [["RM-3", "R1-01-03"], ["MB-3", "R1-02-03"], ["BOP-4", "R1-03-04"], ["PKG-1", "P1-01-01"]] as const) {
      const lot = (s1.get(code) ?? s3.get(code))!;
      await countAndStore({ lotNumber: lot.lotNumber, countedQty: Number(lot.receivedQty), toCode: bin, userId: store });
    }
  }

  /** The store buys what a run needs and isn't in stock (a dry run may have used it), and IQC passes it: cheapest supplier, whole packs. */
  const topUp = async (itemId: string, short: number) => {
    const item = await prisma.item.findUniqueOrThrow({ where: { id: itemId } });
    const price = await prisma.priceMaster.findFirst({ where: { itemId, supplier: { active: true } }, orderBy: { price: "asc" } });
    if (!price) throw new Error(`${item.code} is short by ${short} and no supplier has a price for it.`);
    const pack = Number(item.packSize ?? 1) || 1, qty = Math.ceil(short / pack) * pack;
    const bin = await prisma.stockBalance.findFirst({ where: { lot: { itemId }, location: { type: "STORAGE", active: true } }, orderBy: { qty: "desc" }, select: { location: { select: { code: true } } } });
    if (!bin) throw new Error(`${item.code} has no storage bin to put a new delivery in.`);
    const po = await createPurchaseOrder({ supplierId: price.supplierId, segment: "NON_AUTOMOTIVE", userId: store, lines: [{ itemId, qty, expectedDate: day(-1) }] });
    await createGrn({ poId: po.id, vehicleNumber: "MH12EF0202", invoiceNumber: `INV-${item.code}-TOPUP`, coaUrl: "coa-topup.pdf", userId: store, lines: [{ poLineId: po.lines[0].id, qty, supplierLotNo: `HEAT-${item.code}-C`, bags: qty / pack }] });
    const lot = await prisma.lot.findFirstOrThrow({ where: { grnLine: { grn: { poId: po.id } }, parentLotId: null } });
    await recordQc({ lotId: lot.id, userId: qa, decision: "APPROVED", ...(item.category.startsWith("RM_") ? { mfi: 12, moisturePct: 0.03, density: 0.905, tensile: 30 } : { remarks: "Bought part, no lab tests. Count and look checked" }) });
    await countAndStore({ lotNumber: lot.lotNumber, countedQty: qty, toCode: bin.location.code, userId: store });
  };

  // ── The three orders ──
  for (const o of ORDERS) {
    const n = o.fg.slice(-1), wip = `W1-01-0${n}`, fgBin = `F1-01-0${n}`;
    let order = await prisma.demandLine.findFirst({ where: { customerRef: o.ref, customerId: C[o.customer] } });
    if (order && Number(order.shippedQty) >= o.qty) continue; // sent on an earlier run
    const fresh = !order;
    if (!order) {
      await createCustomerOrder({ customerId: C[o.customer], type: "FIRM", ref: o.ref, userId: planner, lines: [{ fgItemId: I[o.fg], qty: o.qty, dueDate: day(o.startDay + 2) }] });
      order = await prisma.demandLine.findFirstOrThrow({ where: { customerRef: o.ref, customerId: C[o.customer] } });
    }
    const bom = await prisma.bom.findUniqueOrThrow({ where: { fgItemId: I[o.fg] }, include: { mould: true } });
    if (fresh && o.fg === "FG-1") { // regrind from the last run's runners, so the store has enough to give too much
      const rg = await receiveReturn({ itemId: I["RG-1"], qty: 15, source: "RUNNER", reason: "Runners from the last run", returnForId: order.id, userId: store });
      await countAndStore({ lotNumber: rg.lotNumber, countedQty: 15, toCode: "G1-01-01", userId: store });
    }

    // A past job, written straight into the plan so the jobs already on it are left where they are. Its length is the plan's own rule.
    const setupMin = bom.mould.changeMin ?? 60, start = day(o.startDay).getTime() + 6 * HOUR;
    const minutes = setupMin + mouldingMin(o.qty, (bom.mould.idealCycleSec ? Number(bom.mould.idealCycleSec) : 30) / bom.mould.cavities);
    const job = await prisma.planSlot.findFirst({ where: { demandLineId: order.id } }) ?? await prisma.planSlot.create({ data: { machineId: M[o.machine], startAt: new Date(start), endAt: new Date(start + minutes * MIN), setupMin, qty: o.qty, kind: "JOB", mouldId: bom.mouldId, fgItemId: I[o.fg], demandLineId: order.id, userId: planner } });

    const before = await prisma.materialRequest.findFirst({ where: { planSlotId: job.id, status: { not: "CANCELLED" } } });
    if (before && before.status !== "OPEN") throw new Error(`${o.ref} stopped after material was issued on ${before.requestNumber}. Finish it on the screens, or reset the dry run.`);
    const asked = before ?? (await askForJobs({ jobs: [{ planSlotId: job.id, seen: { requests: 0, jobQty: o.qty } }], userId: prod }, undefined, new Date(start + MIN)))[0];
    const wanted = await prisma.materialRequestLine.findMany({ where: { requestId: asked.id }, include: { item: true } });
    const rejects = o.pressRejects ?? 0, shots = Math.ceil((o.good + rejects) / bom.mould.cavities);
    const lines = await prisma.bomLine.findMany({ where: { bomId: bom.id } });
    const uses = new Map(expectedConsumption({
      lines: lines.map((l) => ({ itemId: l.itemId, kind: l.kind, pct: l.pct === null ? undefined : Number(l.pct), qtyPerPart: l.qtyPerPart === null ? undefined : Number(l.qtyPerPart) })),
      cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG: Number(bom.mould.runnerWeightG ?? 0), shots, goodParts: o.good, rejectParts: rejects,
    }).map((e) => [e.itemId, e.expectedQty]));
    const given: { requestLineId: string; lotNumber: string; locationCode: string; qty: number; userId: string; varianceReason?: string }[] = [];
    for (const l of wanted) {
      const extra = o.extra?.item === l.item.code ? o.extra : undefined;
      const packs = extra && extra.qty === 0 && l.item.packSize ? Math.ceil(Number(l.qty) / Number(l.item.packSize)) * Number(l.item.packSize) : null;
      // A run that made more parts than planned took an insert and its packing for each: the store gives them, with the reason on the slip.
      const more = !extra && l.item.uom === "NOS" && (uses.get(l.itemId) ?? 0) > Number(l.qty) ? Math.ceil(uses.get(l.itemId)!) : null;
      let left = packs ?? more ?? Number(l.qty) + (extra?.qty ?? 0);
      const have = (await pickableLots(l.itemId)).reduce((a, x) => a + x.available, 0);
      if (have < left - 1e-6) await topUp(l.itemId, left - have);
      for (const lot of sortForPicking(await pickableLots(l.itemId))) for (const loc of lot.locations) {
        if (left <= 1e-9) break;
        const qty = Math.round(Math.min(left, loc.qty) * 1000) / 1000;
        given.push({ requestLineId: l.id, lotNumber: lot.lotNumber, locationCode: loc.code, qty, userId: store, varianceReason: extra && extra.qty > 0 ? extra.reason : more ? "More parts made than planned" : undefined });
        left -= qty;
      }
      if (left > 1e-6) throw new Error(`${l.item.code}: ${left} more was asked for than is in stock.`);
    }
    await issueOnSlip(given);

    // The rest of each whole pack comes back from the machine on the same slip, before the run is booked; the run used what stayed.
    // Only the planned extra stays out: more regrind than asked for, or part of the last resin sack (`returned` says how much of it came back).
    const slipOf = async (lineId: string) => (await prisma.issueLine.findFirstOrThrow({ where: { requestLineId: lineId }, orderBy: { issuedAt: "desc" } })).slipNumber!;
    const returned = new Map<(typeof given)[number], number>();
    for (const l of wanted) {
      const picks = given.filter((g) => g.requestLineId === l.id), extra = o.extra?.item === l.item.code ? o.extra : undefined;
      const unit = l.item.uom === "NOS" ? 1 : 1000; // pieces come back whole, kilos to the gram
      let rest = extra ? extra.returned ?? 0 : Math.floor((picks.reduce((a, g) => a + g.qty, 0) - (uses.get(l.itemId) ?? 0)) * unit) / unit;
      for (const g of [...picks].reverse()) {
        if (rest <= 1e-9) break;
        const qty = Math.min(rest, g.qty);
        await returnMaterial({ lotNumber: g.lotNumber, locationCode: g.locationCode, qty, note: "Rest of the pack", slip: await slipOf(l.id), userId: store });
        returned.set(g, qty); rest -= qty;
      }
    }

    const fed = given.filter((g) => wanted.find((l) => l.id === g.requestLineId)!.item.category.startsWith("RM_"))
      .map((g) => ({ lotNumber: g.lotNumber, qty: Math.round((g.qty - (returned.get(g) ?? 0)) * 1000) / 1000 })).filter((g) => g.qty > 0);
    const run = await bookProduction({ bomId: bom.id, machineId: M[o.machine], shift: "A", shots, goodParts: o.good, rejectParts: rejects, materialLots: fed, requireMaterialLots: true, regrindLocationCode: "G1-01-02", userId: prod, planSlotId: job.id });
    if (rejects > 0) await splitPressRejects({ bookingId: run.booking.id, regrind: 0, scrap: rejects, note: "Short shots at start-up", userId: qa });

    const { lotNumber } = await prisma.lot.findUniqueOrThrow({ where: { id: run.fgLotId! } });
    await decideFirstQc({ lotNumber, ...(o.firstQc ?? {}), userId: qa });
    const passed = o.good - (o.firstQc ? o.firstQc.regrind + o.firstQc.scrap : 0);
    await countAndStore({ lotNumber, countedQty: passed, toCode: wip, userId: store });
    await sendToFg({ lotNumber, fromCode: wip, toCode: fgBin, qty: passed, userId: store });
    if ((await prisma.lot.findUniqueOrThrow({ where: { lotNumber } })).pdiStatus === "PENDING") {
      await decidePdiCheck({ lotNumber, ...(o.pdiScrap ? { scrap: o.pdiScrap.qty, reason: o.pdiScrap.reason } : {}), userId: qa });
    }
    const boxes = await packBoxes({ lotNumber, binCode: fgBin, demandLineId: order.id, qtyPerBox: PER_BOX, boxCount: o.qty / PER_BOX, userId: disp });

    const load = await createDispatch({ customerId: C[o.customer], vehicleNumber: `MH12GH0${n}0${n}`, driverName: `Driver ${o.ref.slice(-1)}`, userId: disp, lines: [{ itemId: I[o.fg], qty: o.qty }] });
    if (load.pdirRequired) {
      await requestPdir({ dispatchId: load.id, userId: disp });
      for (const row of await prisma.pdirLot.findMany({ where: { pdir: { dispatchId: load.id } } })) {
        await decidePdir({ id: row.id, sampleQty: 20, checks: { answers: Object.fromEntries(PDIR_CHECKS.map((k) => [k.key, true])), sizes: "Length 42.1, 42.0, 42.2 mm; width 18.0, 18.1 mm" }, remarks: "All within drawing", userId: qa });
      }
    }
    for (const b of boxes) await scanBox({ dispatchId: load.id, scan: b.boxCode });
    await completeDispatch({ dispatchId: load.id, userId: disp });
  }
}

if (process.argv[1]?.endsWith("dryrun-finished.ts")) {
  const prisma = new PrismaClient();
  addFinishedOrders(prisma)
    .then(() => console.log("Done. CPO-5, CPO-6 and CPO-7 are made, checked, packed and sent; one supplier delivery went through IQC."))
    .catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
}
