// The plant as it really starts: nothing produced yet, a BOM for every part, materials in stock with a year of purchases behind them, and TATA AutoComp's PO
// 1303810595 as the only running order. Wipes the plant's data first; users, their roles and sign-ins stay, plant settings go back to their defaults:
//
//   npm run fresh:start -- --yes
//
// What comes from where:
//  - po-1303810595.json: the PO as signed on 26 Nov 2026 (Amendment 7), all 196 lines, line number, part, name, unit, price, HSN.
//  - SCHEDULE: the week-wise schedule in the customer's email. It covers 19 of the parts; the rest are on the PO with a price only,
//    except DEMO_PARTS, which has a quantity of our own.
//  - The PO, its amendments and its first delivery week are dated from the day this runs. The amendments are made up (the customer's own
//    history isn't in the PDF), and lead to exactly the prices and parts of the signed PO.
//  - Moulds and BOMs of the PO's parts are estimates (estimate.ts), like the prices and suppliers of their materials and the year of orders
//    behind them (materials.ts). Two screws on the PO are bought, not moulded: they stay drafts.
import { PrismaClient } from "@prisma/client";
import { addBin, createCustomer, createItemIn, createMachine } from "../../src/server/services/masters";
import { saveBomDraftIn } from "../../src/server/services/bom-drafts";
import { saveMasterBomIn } from "../../src/server/services/master-bom";
import { saveBomIn } from "../../src/server/services/production";
import { decidePrice, proposePrice } from "../../src/server/services/prices";
import { demandFromGrid, emptyRow, MAX_WEEKS, type PoGrid } from "../../src/lib/customer-po";
import { dayStart, plantDay } from "../../src/lib/plant-time";
import { loadBomsDec26 } from "../bom-dec26";
import { wipePlant } from "../wipe";
import { estimate, MATERIALS, type Guess, type Mat } from "./estimate";
import { setUpMaterials } from "./materials";
import poRows from "./po-1303810595.json";

const prisma = new PrismaClient();
const PO_NUMBER = "1303810595";
const LINES = (poRows as [number, string, string, string, number, string][]).map(([line, code, name, uom, price, hsn]) => ({ line, code, name, uom, price, hsn }));

/** Parts a week for four weeks; the customer's tentative figure for the month after is the same as the four weeks together. */
const SCHEDULE: [string, number][] = [
  ["15011010", 3000], ["15040250", 8000], ["15051271", 1500], ["15051272", 1500], ["15051282", 1500], ["15051440", 125], ["15051580", 50], ["15051600", 50], ["15051761", 1500], ["15051810", 3000],
  ["15051860", 7500], ["15051870", 7500], ["15051890", 1500], ["15051950", 3000], ["15051960", 1500], ["15051970", 1500], ["15051990", 1500], ["15052050", 3000], ["15052060", 3000],
];
const WEEKS = 4;
/** Not in the customer's schedule: the part to walk the flow with, 10,000 in the coming month. It takes bought parts at moulding and at
 * assembly, and its resin, inserts and screws are short (LOW in materials.ts), so supplier POs have to be raised. No forecast. */
const DEMO_PARTS: [string, number][] = [["15053990", 2500]];

/** Sample amendments. `was`: the price before it; `added` and `removed` as they say. Whatever is left at the end is the signed PO. */
const AMENDMENTS: { reason: string; was?: Record<string, number>; added?: string[]; removed?: { code: string; name: string; price: number }[] }[] = [
  { reason: "ABS price increase passed on to the switch and centre bezels", was: { "15051271": 76.9, "15051890": 67.7, "15051970": 37.85 } },
  { reason: "Volume discount on the window winding parts and the air extractor cover", was: { "15040250": 6.45, "15051860": 10.3, "15051870": 5.05 } },
  { reason: "Two parts dropped from the PO: the model is no longer built", removed: [{ code: "15052720", name: "ALNGICV FLOOR CONSOLE REAR LE/LX DG LHD", price: 134.4 }, { code: "15053030", name: "ALNGICV CLUSTER BEZEL HB GREY", price: 61.75 }] },
  { reason: "Shroud price revised after the drawing change", was: { "15052680": 221.7, "15052990": 221.7 } },
  { reason: "RH head lamp bezel added to go with the LH one", added: ["15054493"] },
  { reason: "Chrome plating cost revised", was: { "15051640": 11.8, "15051650": 11.8, "15050200": 23.6 } },
  { reason: "Price revision for the CNH consoles and the switch bezel LH", was: { "15054428": 153.5, "15054429": 270.6, "15051271": 78.2 } },
];

/** Sub-assemblies whose child parts the PO doesn't name: two assumed mouldings each, with their share of the weight. */
const SUB_ASSEMBLIES: Record<string, { suffix: string; name: string; share: number }[]> = {
  "15050720": [{ suffix: "A", name: "MBUS CENTER FINISHER BODY BLACK", share: 0.75 }, { suffix: "B", name: "MBUS CENTER FINISHER VENT INSERT BLACK", share: 0.25 }],
  "15050731": [{ suffix: "A", name: "MBUS SIDE AIR VENT HOUSING LH BLACK", share: 0.65 }, { suffix: "B", name: "MBUS SIDE AIR VENT BARREL LH BLACK", share: 0.35 }],
  "15050732": [{ suffix: "A", name: "MBUS SIDE AIR VENT HOUSING RH BLACK", share: 0.65 }, { suffix: "B", name: "MBUS SIDE AIR VENT BARREL RH BLACK", share: 0.35 }],
};

const MACHINES: [string, number][] = [["IMM-01", 100], ["IMM-02", 150], ["IMM-03", 200], ["IMM-04", 250], ["IMM-05", 350], ["IMM-06", 450]];
const BINS: [string, number, number, string][] = [["R1", 3, 4, "RM"], ["P1", 1, 4, "PKG"], ["C1", 1, 2, "CONSUMABLES"], ["G1", 1, 2, "REGRIND"], ["W1", 2, 4, "WIP"], ["F1", 3, 4, "FG"]]; // rack, shelves, bins a shelf, store
const two = (n: number) => String(n).padStart(2, "0");

async function load() {
  const now = Date.now(), today = plantDay(now), opened = dayStart(today);
  /** Moments spread over the part of today that has passed, so nothing is dated ahead of the clock. */
  const at = (share: number) => new Date(opened + (now - opened) * share);
  const withRole = async (role: string) => prisma.user.findFirstOrThrow({ where: { role, active: true }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
  const [admin, planner, store, qa] = await Promise.all([withRole("ADMIN"), withRole("PLANNER"), withRole("STORE_INCHARGE"), withRole("QA_INSPECTOR")]);

  // ── The place: empty bins and presses ──
  const wh = await prisma.warehouse.create({ data: { code: "WH-1", name: "Main store" } });
  await prisma.location.create({ data: { code: "STG-01", rack: "STG", shelf: "01", bin: "01", type: "STAGING", warehouseId: wh.id } });
  for (const [rack, shelves, bins, store] of BINS) for (let s = 1; s <= shelves; s++) for (let b = 1; b <= bins; b++) await addBin({ rack, shelf: two(s), bin: two(b), store });
  const machines: { id: string; tonnage: number }[] = [];
  for (const [code, tonnage] of MACHINES) machines.push({ id: (await createMachine({ code, name: `Press ${tonnage} T (to confirm)`, tonnage })).id, tonnage });

  // ── The four BOMs of the sheet ──
  await loadBomsDec26(prisma);

  // ── The customer, and the parts on the PO ──
  const customer = await createCustomer({
    code: "TACO-PNR", name: "TATA AutoComp Systems Ltd (Composites Division)", segment: "AUTOMOTIVE", labelFormat: "OEM", pdirRequired: "YES",
    gstin: "05AAACT1848E1ZN", phone: "020-66085000", address: "Plot No. 66, Sector-11, IIE Sidcul, Pantnagar 263153, Uttarakhand",
  });
  const parts = [...new Map(LINES.map((l) => [l.code, l])).values()]; // two parts are on the PO twice, at the same price
  const itemOf: Record<string, string> = {};
  for (const p of parts) itemOf[p.code] = (await prisma.item.create({ data: { code: p.code, name: p.name, category: "FG", uom: "NOS", hsnCode: p.hsn } })).id;

  // ── Materials the BOMs use, with a year of prices ──
  const matId = {} as Record<Mat, string>;
  await prisma.$transaction(async (tx) => {
    for (const [key, m] of Object.entries(MATERIALS) as [Mat, (typeof MATERIALS)[Mat]][]) {
      const have = await tx.item.findUnique({ where: { code: m.code } });
      const melted = m.category === "RM_RESIN" || m.category === "RM_MASTERBATCH";
      matId[key] = (have ?? await createItemIn(tx, {
        code: m.code, name: m.name, category: m.category, uom: melted || m.code.startsWith("PKG-POLYBAG") ? "KG" : "NOS", polymerGrade: "polymer" in m ? m.polymer : undefined,
        requiresCoa: m.category === "RM_RESIN", minStock: 0, reorderPoint: 0, maxStock: 0,
      }, null, `Assumed for the BOMs of PO ${PO_NUMBER}`)).id;
    }
  });
  const perMonth = new Map([...SCHEDULE, ...DEMO_PARTS].map(([code, week]) => [code, week * WEEKS]));
  const monthly = new Map<string, number>(), addUse = (code: string, qty: number) => monthly.set(code, (monthly.get(code) ?? 0) + qty);
  for (const p of parts) {
    const g = estimate(p.name, p.price), n = perMonth.get(p.code) ?? 0;
    for (const l of g.lines) addUse(MATERIALS[l.mat].code, n * (l.stage === "MOULDING" && l.mat !== "insert" ? (g.shotWeightG / g.cavities / 1000) * (l.value / 100) : l.value));
  }
  const ordered = new Map(monthly); // so far only the PO's own parts
  for (const b of await prisma.bom.findMany({ include: { mould: true, lines: { include: { item: true } } } })) { // the sheet's four, at their monthly quantity
    for (const l of b.lines) addUse(l.item.code, (b.defaultQty ?? 0) * (l.pct !== null ? (Number(b.mould.shotWeightG) / b.mould.cavities / 1000) * (Number(l.pct) / 100) : Number(l.qtyPerPart)));
  }
  const bought = await setUpMaterials(prisma, monthly, ordered, { store, admin, qa });
  console.log(`Materials: ${bought.materials} with supplier, price and stock levels; ${bought.changes} prices and ${bought.orders} closed orders (${bought.lots} lots) over the last year.`);
  const supplierOf = new Map((await prisma.priceMaster.findMany({ select: { itemId: true, supplierId: true } })).map((p) => [p.itemId, p.supplierId]));

  // ── A mould and a BOM for each part ──
  const makeBom = async (p: { code: string; name: string }, fgItemId: string, g: Guess, lines = g.lines) => {
    const mould = await prisma.mould.create({
      data: {
        code: `M-${p.code}`, name: p.name, cavities: g.cavities, shotWeightG: g.shotWeightG, runnerWeightG: g.runnerWeightG, idealCycleSec: g.cycleSec, minTonnage: g.tonnage,
        machineId: machines.find((m) => m.tonnage >= g.tonnage)!.id,
      },
    });
    await prisma.$transaction((tx) => saveBomIn(tx, {
      fgItemId, mouldId: mould.id, partWeightG: g.partWeightG, model: g.model, defaultQty: perMonth.get(p.code) ?? null, customerIds: [customer.id],
      lines: lines.map((l) => {
        const base = { itemId: matId[l.mat], supplierId: supplierOf.get(matId[l.mat]) ?? null, stage: l.stage }, kind = MATERIALS[l.mat].category;
        return kind === "RM_RESIN" || kind === "RM_MASTERBATCH" ? { ...base, kind: kind === "RM_RESIN" ? "RESIN" as const : "MASTERBATCH" as const, pct: l.value }
          : { ...base, kind: kind === "BOP" ? "BOP" as const : "PACKAGING" as const, qtyPerPart: l.value };
      }),
    }));
  };
  const VENT = "15054292", assemblies: { code: string; model: string; parts: string[]; lines: Guess["lines"] }[] = [];
  for (const p of parts) {
    const g = estimate(p.name, p.price), own = g.lines.filter((l) => l.stage !== "MOULDING");
    if (g.kind === "bought") {
      await saveBomDraftIn(prisma, { kind: "PART", fgItemId: itemOf[p.code], code: p.code, name: p.name, note: g.note, createdBy: admin.name, data: { fgItemId: itemOf[p.code], customerIds: [customer.id], model: g.model, defaultQty: null, alternates: [], lines: [] } });
    } else if (p.code === VENT) { // the PO also buys what goes into this one, and their prices add up to just under its own
      assemblies.push({ code: p.code, model: g.model, parts: ["15051910", "15051920", "15051901", "15051902", "15051903", "15052030", "15051930"], lines: own });
    } else if (SUB_ASSEMBLIES[p.code]) {
      const children = SUB_ASSEMBLIES[p.code].map((c) => ({ ...c, code: `${p.code}-${c.suffix}` }));
      for (const c of children) {
        itemOf[c.code] = (await prisma.item.create({ data: { code: c.code, name: c.name, category: "FG", uom: "NOS", hsnCode: p.hsn } })).id;
        const child = estimate(c.name, p.price * c.share * 0.5); // half the price is the sub-assembly's own work and hardware
        await makeBom(c, itemOf[c.code], { ...child, model: g.model }, child.lines.filter((l) => l.stage === "MOULDING")); // it goes straight to assembly, so no packing
      }
      assemblies.push({ code: p.code, model: g.model, parts: children.map((c) => c.code), lines: own });
    } else await makeBom(p, itemOf[p.code], g);
  }
  for (const a of assemblies) {
    await prisma.$transaction((tx) => saveMasterBomIn(tx, {
      fgItemId: itemOf[a.code], model: a.model, customerIds: [customer.id], userName: admin.name,
      lines: [...a.parts.map((c) => ({ itemId: itemOf[c], qty: 1 })), ...a.lines.map((l) => ({ itemId: matId[l.mat], qty: l.value, supplierId: supplierOf.get(matId[l.mat]) ?? null }))],
    }));
  }

  // ── What the customer pays: the first PO, then each amendment, through the same request and approval as on screen ──
  const setPrice = async (code: string, price: number, when: Date, reason: string) => {
    const asked = await proposePrice({ side: "SELL", itemId: itemOf[code], customerId: customer.id, price, effectiveFrom: when, reason, by: planner }, prisma, when);
    await decidePrice({ id: asked.id, approve: true, by: admin }, prisma, when);
  };
  const final = new Map(parts.map((p) => [p.code, p.price])), nameOf = new Map(parts.map((p) => [p.code, p.name]));
  const added = new Set(AMENDMENTS.flatMap((a) => a.added ?? []));
  const priceNow = new Map(parts.filter((p) => !added.has(p.code)).map((p) => [p.code, AMENDMENTS.find((a) => a.was?.[p.code])?.was![p.code] ?? p.price]));
  for (const [code, price] of priceNow) await setPrice(code, price, at(0.4), `PO ${PO_NUMBER}`);
  const changes: { code: string; name: string; was: number | null; now: number | null }[][] = [];
  for (const [i, a] of AMENDMENTS.entries()) {
    const rows: (typeof changes)[number] = [];
    for (const code of Object.keys(a.was ?? {})) {
      const next = AMENDMENTS.slice(i + 1).find((x) => x.was?.[code])?.was![code] ?? final.get(code)!;
      rows.push({ code, name: nameOf.get(code)!, was: priceNow.get(code)!, now: next });
      priceNow.set(code, next);
      await setPrice(code, next, at(0.47 + i * 0.07), `PO ${PO_NUMBER}, amendment ${i + 1}: ${a.reason}`);
    }
    for (const code of a.added ?? []) {
      rows.push({ code, name: nameOf.get(code)!, was: null, now: final.get(code)! });
      priceNow.set(code, final.get(code)!);
      await setPrice(code, final.get(code)!, at(0.47 + i * 0.07), `PO ${PO_NUMBER}, amendment ${i + 1}: ${a.reason}`);
    }
    for (const r of a.removed ?? []) rows.push({ code: r.code, name: r.name, was: r.price, now: null });
    changes.push(rows);
  }
  for (const [code, price] of final) if (priceNow.get(code) !== price) throw new Error(`${code} ends at ₹${priceNow.get(code)}, the signed PO says ₹${price}.`);

  // ── The PO, running. Confirming on screen refuses parts without a BOM; this order is already placed, so its lines are written here ──
  const day = (n: number) => new Date(Date.parse(`${today}T00:00:00.000Z`) + n * 86_400_000), closeDate = day(7 * WEEKS).toISOString().slice(0, 10);
  const grid: PoGrid = {
    weeks: WEEKS,
    rows: [...SCHEDULE, ...DEMO_PARTS].map(([code, week], row) => ({ ...emptyRow(), code, description: nameOf.get(code)!, weeks: Array.from({ length: MAX_WEEKS }, (_, i) => (i < WEEKS ? week : null)), total: week * WEEKS, tentative: row < SCHEDULE.length ? week * WEEKS : null })),
  };
  await prisma.customerPo.create({
    data: {
      customerId: customer.id, poNumber: PO_NUMBER, poDate: day(0), closeDate: new Date(`${closeDate}T00:00:00.000Z`), status: "CONFIRMED", confirmedAt: at(0.4), createdAt: at(0.4), createdById: planner.id,
      notes: `Rate PO for ${parts.length} parts, valid to 15 Mar 2027. Quantities come from the week-wise schedule, which names ${SCHEDULE.length} of them so far; ${DEMO_PARTS.map(([code]) => code).join(", ")} was added for the demo, 10,000 in the coming month. Payment 45 days, 1.34% discount through BMS. Delivery to the door, freight paid by us. `
        + "BOMs, moulds and material prices are estimates until they are checked. Every consignment needs part identification with the date of manufacturing, a certificate and an inspection report.",
      amendments: { create: AMENDMENTS.map((a, i) => ({ number: i + 1, reason: a.reason, changes: changes[i], createdAt: at(0.47 + i * 0.07), createdBy: planner.name })) },
      lines: { create: demandFromGrid(grid, closeDate).map((l) => ({ customerId: customer.id, fgItemId: itemOf[l.code], dueDate: new Date(`${l.dueDate}T00:00:00.000Z`), qty: l.qty, type: l.type, customerRef: PO_NUMBER })) },
    },
  });
}

async function main() {
  await wipePlant(prisma);
  await prisma.appSetting.deleteMany();
  console.log("Loading the BOMs and the PO…");
  await load();
  const [boms, masters, drafts, lines, held, users] = await Promise.all([
    prisma.bom.count(), prisma.masterBom.count(), prisma.bomDraft.count(), prisma.demandLine.count(), prisma.stockBalance.count({ where: { qty: { gt: 0 } } }), prisma.user.count(),
  ]);
  console.log(`Done: ${boms} BOMs, ${masters} master BOMs, ${drafts} drafts (bought screws), PO ${PO_NUMBER} with ${lines} delivery lines, ${held} material lots in stock, ${users} users kept.`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
