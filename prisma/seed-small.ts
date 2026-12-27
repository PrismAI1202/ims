// A small plant for walking through every process by hand: 4 machines, 10 customers (3 automotive, 7 others) each with their own parts,
// 3 resin suppliers, 2 suppliers for bought-out parts and packaging, stock on the shelves that arrived on closed supplier POs (so it has prices), and no open POs and no customer orders.
//
//   npx tsx --env-file=.env prisma/seed-small.ts --yes
//
// It wipes plant data first (users, roles, settings and tokens stay), so only run it on a local database. It also writes a readable list of
// everything it loaded to ../small-dataset-list.md.
import { PrismaClient, type ItemCategory, type Prisma } from "@prisma/client";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { saveBom } from "../src/server/services/production";
import { fillDummyContacts } from "./dummy-contacts";
import { makeRng, round, pad, clamp } from "./seed-large/util";

const prisma = new PrismaClient();
const KEEP = new Set(["User", "AccessRole", "ApiToken", "PushSubscription", "AppSetting", "_prisma_migrations"]);

const TONS = [80, 150, 250, 450];
// customer letter, segment, number of parts
const CUSTOMERS: [string, "AUTOMOTIVE" | "NON_AUTOMOTIVE", number][] = [
  ["A", "AUTOMOTIVE", 15], ["B", "AUTOMOTIVE", 2], ["C", "AUTOMOTIVE", 10],
  ["D", "NON_AUTOMOTIVE", 10], ["E", "NON_AUTOMOTIVE", 7], ["F", "NON_AUTOMOTIVE", 12], ["G", "NON_AUTOMOTIVE", 5],
  ["H", "NON_AUTOMOTIVE", 8], ["I", "NON_AUTOMOTIVE", 4], ["J", "NON_AUTOMOTIVE", 6],
];
const PART_NAMES = {
  AUTOMOTIVE: ["Door Clip", "Dash Bracket", "Cable Holder", "Vent Cover", "Mirror Housing", "Seat Guide", "Wiper Cap", "Fuse Box Lid", "Pillar Trim", "Handle Base"],
  NON_AUTOMOTIVE: ["Bottle Cap", "Storage Lid", "Toy Block", "Switch Plate", "Pen Body", "Soap Dish", "Tool Handle", "Plug Cover", "Chair Foot", "Jar Lid"],
};
type Res = { code: string; name: string; grade: string; coa: boolean; regrind: number; sup: Record<string, number> };
const RESINS: Res[] = [
  { code: "RM-1", name: "PP Homopolymer", grade: "PP", coa: false, regrind: 20, sup: { "SUP-A": 100, "SUP-B": 98, "SUP-C": 103 } },
  { code: "RM-2", name: "PP Copolymer", grade: "PP", coa: false, regrind: 15, sup: { "SUP-A": 108, "SUP-B": 106, "SUP-C": 111 } },
  { code: "RM-3", name: "ABS General Purpose", grade: "ABS", coa: true, regrind: 15, sup: { "SUP-A": 142, "SUP-B": 138, "SUP-C": 146 } },
  { code: "RM-4", name: "PP Talc-filled 20%", grade: "PP", coa: true, regrind: 10, sup: { "SUP-A": 118, "SUP-B": 121, "SUP-C": 116 } },
  { code: "RM-5", name: "HDPE Moulding Grade", grade: "HDPE", coa: false, regrind: 25, sup: { "SUP-A": 96, "SUP-B": 94, "SUP-C": 99 } },
  { code: "RM-6", name: "Nylon PA6 Glass-filled 30%", grade: "PA6", coa: true, regrind: 0, sup: { "SUP-A": 255, "SUP-B": 262, "SUP-C": 249 } },
];
const MBS = [
  { code: "RM-7", name: "Masterbatch Black", price: 210 }, { code: "RM-8", name: "Masterbatch White", price: 240 }, { code: "RM-9", name: "Masterbatch Grey", price: 225 },
];
const BOPS = [
  ["BOP-1", "Brass Insert M4", 1.8], ["BOP-2", "Brass Insert M6", 2.6], ["BOP-3", "Steel Screw M4", 0.9], ["BOP-4", "Steel Screw M5", 1.2], ["BOP-5", "Compression Spring", 2.2],
  ["BOP-6", "Rubber Gasket", 1.5], ["BOP-7", "Metal Pin 3 mm", 1.1], ["BOP-8", "Metal Clip", 1.7], ["BOP-9", "Rubber Grommet", 0.8], ["BOP-10", "Foam Pad", 0.6],
] as const;
const PACK = [["CTN-1", "Carton Small 250x200x150", 14], ["CTN-2", "Carton Medium 400x300x200", 22], ["CTN-3", "Carton Large 600x400x300", 38], ["PB-1", "Polybag 300x200", 1.4]] as const;
const REGRINDS = [["RG-PP", "Regrind PP", "PP"], ["RG-ABS", "Regrind ABS", "ABS"], ["RG-HDPE", "Regrind HDPE", "HDPE"], ["RG-PA6", "Regrind PA6", "PA6"]] as const;

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL is not a local database; refusing to load sample data.");
  if (!process.argv.includes("--yes")) throw new Error("This wipes the plant data first. Re-run with --yes to confirm.");
  const rng = makeRng(20261224);
  const now = new Date();
  const ymd = `${String(now.getFullYear()).slice(2)}${pad(now.getMonth() + 1, 2)}${pad(now.getDate(), 2)}`;
  const userId = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const [admin, qa] = [await userId("admin@ims.local"), await userId("qa@ims.local")];

  const tables = (await prisma.$queryRawUnsafe<{ tablename: string }[]>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((t) => t.tablename).filter((t) => !KEEP.has(t));
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  console.log(`Cleared ${tables.length} tables.`);

  // ── warehouse and bins ──
  const wh = await prisma.warehouse.create({ data: { code: "WH-1", name: "Main Store" } });
  const bins: { code: string; rack: string; shelf: string; bin: string; type: "STAGING" | "STORAGE" }[] = [];
  const rack = (r: string, shelves: number, perShelf: number) => { for (let s = 1; s <= shelves; s++) for (let b = 1; b <= perShelf; b++) bins.push({ code: `${r}-${pad(s, 2)}-${pad(b, 2)}`, rack: r, shelf: pad(s, 2), bin: pad(b, 2), type: "STORAGE" }); };
  bins.push({ code: "STG-01", rack: "STG", shelf: "01", bin: "01", type: "STAGING" }, { code: "STG-02", rack: "STG", shelf: "01", bin: "02", type: "STAGING" });
  rack("R1", 2, 6); // resin and masterbatch
  rack("B1", 2, 6); // bought-out parts
  rack("P1", 1, 6); // packaging
  rack("G1", 1, 4); // regrind
  rack("F1", 3, 6); rack("F2", 3, 6); // finished goods
  await prisma.location.createMany({ data: bins.map((b) => ({ ...b, warehouseId: wh.id })) });
  const locId = new Map((await prisma.location.findMany()).map((l) => [l.code, l.id]));

  // ── suppliers, customers, machines ──
  const suppliers = [
    ["SUP-A", "Supplier A (resin)", 7], ["SUP-B", "Supplier B (resin)", 10], ["SUP-C", "Supplier C (resin)", 5],
    ["SUP-D", "Supplier D (bought-out parts and packaging)", 6], ["SUP-E", "Supplier E (bought-out parts and packaging)", 9],
  ] as const;
  await prisma.supplier.createMany({ data: suppliers.map(([code, name, leadTimeDays]) => ({ code, name, leadTimeDays })) });
  await prisma.customer.createMany({ data: CUSTOMERS.map(([l, segment]) => ({ code: `CUS-${l}`, name: `Customer ${l}`, segment, labelFormat: segment === "AUTOMOTIVE" ? "OEM" : "GENERIC", pdirRequired: segment === "AUTOMOTIVE" })) });
  await prisma.machine.createMany({ data: TONS.map((tonnage, i) => ({ code: `M-${i + 1}`, name: `Machine ${i + 1}`, tonnage })) });
  const machineId = new Map((await prisma.machine.findMany()).map((m) => [m.code, m.id]));
  const supId = new Map((await prisma.supplier.findMany()).map((s) => [s.code, s.id]));

  // ── items ──
  type ItemIn = { code: string; name: string; category: ItemCategory; uom?: string; grade?: string; min: number; rop: number; max: number; coa?: boolean; regrind?: number; pack?: number; price?: number };
  const items: ItemIn[] = [];
  for (const r of RESINS) items.push({ code: r.code, name: r.name, category: "RM_RESIN", grade: r.grade, min: 400, rop: 800, max: 4000, coa: r.coa, regrind: r.regrind, pack: 25 });
  for (const m of MBS) items.push({ code: m.code, name: m.name, category: "RM_MASTERBATCH", min: 40, rop: 80, max: 400, pack: 5 });
  for (const [code, name] of BOPS) items.push({ code, name, category: "BOP", uom: "NOS", min: 1000, rop: 2000, max: 12000 });
  for (const [code, name] of PACK) items.push({ code, name, category: "PACKAGING", uom: "NOS", min: 300, rop: 600, max: 4000 });
  for (const [code, name, grade] of REGRINDS) items.push({ code, name, category: "REGRIND", grade, min: 0, rop: 0, max: 0 });
  items.push({ code: "CRT-1", name: "Plastic Crate 600x400 (returnable)", category: "RETURNABLE", uom: "NOS", min: 0, rop: 0, max: 0 });

  // ── parts, moulds and recipes (worked out first so the FG items can be created with their prices) ──
  type Part = {
    code: string; name: string; cust: string; segment: "AUTOMOTIVE" | "NON_AUTOMOTIVE"; w: number; cav: number; runner: number; cycle: number; minTon: number; machine: string; box: number; price: number;
    resin: string; mb: string | null; rg: number; bop: [string, number][]; pack: string; poly: boolean;
  };
  const parts: Part[] = [];
  for (const [letter, segment, n] of CUSTOMERS) {
    for (let k = 1; k <= n; k++) {
      const w = round(4 + rng.next() ** 1.6 * 110, 1);
      const cav = w < 15 ? rng.pick([2, 4, 8]) : w < 40 ? rng.pick([1, 2, 4]) : rng.pick([1, 2]);
      const shot = w * cav;
      const runner = round(shot * 0.12 + 3, 1);
      const minTon = clamp(Math.round((30 + 0.5 * (shot + runner)) / 10) * 10, 50, 450);
      const machine = `M-${TONS.findIndex((t) => t >= minTon) + 1}`;
      const auto = segment === "AUTOMOTIVE";
      const resin = auto ? rng.pick(["RM-2", "RM-4", "RM-6", "RM-3", "RM-4"]) : rng.pick(["RM-1", "RM-5", "RM-2", "RM-3", "RM-1"]);
      const res = RESINS.find((r) => r.code === resin)!;
      const mb = auto ? "RM-7" : rng.chance(0.15) ? null : rng.pick(["RM-7", "RM-8", "RM-9", "RM-8"]);
      const rg = !auto && res.regrind > 0 && rng.chance(0.5) ? rng.int(5, Math.min(res.regrind, 15)) : 0;
      const nb = auto ? (rng.chance(0.6) ? rng.int(1, 2) : 0) : rng.chance(0.25) ? 1 : 0;
      const pool = [...BOPS.map((b) => b[0])];
      const bop: [string, number][] = [];
      for (let i = 0; i < nb; i++) bop.push([pool.splice(rng.int(0, pool.length - 1), 1)[0], rng.int(1, 4)]);
      const box = w < 15 ? 2000 : w < 40 ? 1000 : w < 80 ? 500 : 250;
      parts.push({
        code: `PRD-${letter}${pad(k, 2)}`, name: `${rng.pick(PART_NAMES[segment])} ${letter}${pad(k, 2)}`, cust: `CUS-${letter}`, segment, w, cav, runner, cycle: round(14 + w * 0.25 + rng.between(0, 6), 1), minTon, machine, box,
        price: round(2 + w * rng.between(0.35, 0.7), 2), resin, mb, rg, bop, pack: box >= 2000 ? "CTN-1" : box >= 1000 ? "CTN-2" : "CTN-3", poly: auto,
      });
    }
  }
  for (const p of parts) items.push({ code: p.code, name: p.name, category: "FG", uom: "NOS", min: p.box, rop: p.box * 2, max: p.box * 8, price: p.price });

  await prisma.item.createMany({
    data: items.map((i) => ({
      code: i.code, name: i.name, category: i.category, uom: i.uom ?? "KG", polymerGrade: i.grade, minStock: i.min, reorderPoint: i.rop, maxStock: i.max,
      requiresCoa: i.coa ?? false, maxRegrindPct: i.regrind, packSize: i.pack, unitPrice: i.price,
    })),
  });
  const itemId = new Map((await prisma.item.findMany()).map((i) => [i.code, i.id]));

  // who can supply what, and at what price: 3 suppliers for every resin and masterbatch, 2 for every bought-out part and packaging item
  const prices: Prisma.PriceMasterCreateManyInput[] = [];
  for (const r of RESINS) for (const [s, price] of Object.entries(r.sup)) prices.push({ itemId: itemId.get(r.code)!, supplierId: supId.get(s)!, price });
  for (const m of MBS) ["SUP-A", "SUP-B", "SUP-C"].forEach((s, i) => prices.push({ itemId: itemId.get(m.code)!, supplierId: supId.get(s)!, price: round(m.price * (1 + (i - 1) * 0.03), 2) }));
  for (const [code, , price] of BOPS) ["SUP-D", "SUP-E"].forEach((s, i) => prices.push({ itemId: itemId.get(code)!, supplierId: supId.get(s)!, price: round(price * (i ? 1.04 : 1), 2) }));
  for (const [code, , price] of PACK) ["SUP-D", "SUP-E"].forEach((s, i) => prices.push({ itemId: itemId.get(code)!, supplierId: supId.get(s)!, price: round(price * (i ? 0.97 : 1), 2) }));
  await prisma.priceMaster.createMany({ data: prices });

  // moulds (one per part) and BOMs
  let n = 0;
  for (const p of parts) {
    n++;
    await prisma.mould.create({ data: {
      code: `MD-${pad(n, 3)}`, name: `Mould ${p.code.slice(4)}`, cavities: p.cav, shotWeightG: round(p.w * p.cav, 2), runnerWeightG: p.runner, machineId: machineId.get(p.machine)!,
      idealCycleSec: p.cycle, minTonnage: p.minTon,
    } });
    const regrind = REGRINDS.find((r) => r[2] === RESINS.find((x) => x.code === p.resin)!.grade)?.[0];
    const mbPct = p.mb ? rng.int(1, 3) : 0;
    const lines: { itemId: string; kind: "RESIN" | "MASTERBATCH" | "REGRIND" | "BOP" | "PACKAGING"; pct?: number; qtyPerPart?: number }[] = [
      { itemId: itemId.get(p.resin)!, kind: "RESIN", pct: 100 - mbPct - p.rg },
    ];
    if (p.mb) lines.push({ itemId: itemId.get(p.mb)!, kind: "MASTERBATCH", pct: mbPct });
    if (p.rg && regrind) lines.push({ itemId: itemId.get(regrind)!, kind: "REGRIND", pct: p.rg });
    for (const [b, q] of p.bop) lines.push({ itemId: itemId.get(b)!, kind: "BOP", qtyPerPart: q });
    lines.push({ itemId: itemId.get(p.pack)!, kind: "PACKAGING", qtyPerPart: round(1 / p.box, 5) });
    if (p.poly) lines.push({ itemId: itemId.get("PB-1")!, kind: "PACKAGING", qtyPerPart: 1 });
    await saveBom({ fgItemId: itemId.get(p.code)!, mouldId: (await prisma.mould.findUniqueOrThrow({ where: { code: `MD-${pad(n, 3)}` } })).id, partWeightG: p.w, lines });
  }

  // ── opening stock: lots already on the shelves, QC-approved ──
  const home = new Map<string, string>(); // item code -> bin
  let r1 = 0, b1 = 0, p1 = 0, g1 = 0;
  const binOf = (r: string, k: number) => `${r}-${pad(Math.floor(k / 6) + 1, 2)}-${pad((k % 6) + 1, 2)}`;
  for (const r of RESINS) home.set(r.code, binOf("R1", r1++));
  for (const m of MBS) home.set(m.code, binOf("R1", r1++));
  for (const [c] of BOPS) home.set(c, binOf("B1", b1++));
  for (const [c] of PACK) home.set(c, binOf("P1", p1++));
  for (const [c] of REGRINDS) home.set(c, binOf("G1", g1++));
  // "some" stock: most lines are comfortably stocked, a few are deliberately low or empty so Planning and MRP have something to say
  const opening: Record<string, number> = {
    "RM-1": 2500, "RM-2": 3000, "RM-3": 1500, "RM-4": 1200, "RM-5": 500, "RM-6": 0, "RM-7": 200, "RM-8": 150, "RM-9": 25,
    "BOP-1": 6000, "BOP-2": 4000, "BOP-3": 9000, "BOP-4": 7000, "BOP-5": 3000, "BOP-6": 5000, "BOP-7": 2500, "BOP-8": 800, "BOP-9": 0, "BOP-10": 0,
    "CTN-1": 1500, "CTN-2": 1200, "CTN-3": 800, "PB-1": 3000, "RG-PP": 120, "RG-ABS": 60,
  };
  let lotN = 0, boxN = 0;
  const lotNo = () => `LOT-${ymd}-${pad(++lotN)}`;
  const at = new Date(now.getTime() - 20 * 3_600_000);
  const lotRows: Prisma.LotCreateManyInput[] = [], balRows: Prisma.StockBalanceCreateManyInput[] = [], txnRows: Prisma.StockTransactionCreateManyInput[] = [];
  const addLot = (code: string, qty: number, bin: string, o: { pdi?: boolean; bags?: number; supplierLotNo: string }) => {
    const id = `open-${lotN + 1}`;
    lotRows.push({
      id, lotNumber: lotNo(), itemId: itemId.get(code)!, supplierLotNo: o.supplierLotNo, bags: o.bags, receivedQty: qty, receivedAt: at, qcStatus: "APPROVED",
      pdiStatus: o.pdi ? "RELEASED" : "NOT_REQUIRED", pdiById: o.pdi ? qa : null, pdiAt: o.pdi ? at : null,
    });
    balRows.push({ lotId: id, locationId: locId.get(bin)!, qty });
    txnRows.push({ type: "ADJUST", lotId: id, locationId: locId.get(bin)!, qty, refType: "OPENING", note: "Opening balance", userId: admin, createdAt: at });
    return id;
  };
  // Everything we buy came in on a supplier PO that is now closed, so every lot carries the price that was paid.
  // Each supplier has two closed POs. Items that are out of stock were received too and used up before go-live.
  const stocked: [string, number][] = [];
  const fallbackQty: Record<string, number> = { "RM-6": 1000, "BOP-9": 8000, "BOP-10": 8000 };
  const priceOf = (code: string, sup: string) => Number(prices.find((x) => x.itemId === itemId.get(code) && x.supplierId === supId.get(sup))!.price);
  const buyers: { code: string; sup: string }[] = [];
  RESINS.forEach((r, i) => buyers.push({ code: r.code, sup: ["SUP-A", "SUP-B", "SUP-C"][i % 3] }));
  MBS.forEach((m, i) => buyers.push({ code: m.code, sup: ["SUP-C", "SUP-A", "SUP-B"][i % 3] }));
  [...BOPS.map((b) => b[0]), ...PACK.map((x) => x[0])].forEach((c, i) => buyers.push({ code: c, sup: i % 2 ? "SUP-E" : "SUP-D" }));
  const poRows: Prisma.PurchaseOrderCreateManyInput[] = [], poLineRows: Prisma.PurchaseOrderLineCreateManyInput[] = [], gateRows: Prisma.GateEntryCreateManyInput[] = [];
  const grnRows: Prisma.GrnCreateManyInput[] = [], grnLineRows: Prisma.GrnLineCreateManyInput[] = [], qcRows: Prisma.QcInspectionCreateManyInput[] = [];
  const supLead = new Map(suppliers.map(([c, , lt]) => [c, lt]));
  const stamp = (d: Date) => `${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1, 2)}${pad(d.getDate(), 2)}`;
  const DAYMS = 86_400_000;
  let seq = 0;
  for (const sup of suppliers.map((x) => x[0])) {
    const mine = buyers.filter((b) => b.sup === sup);
    [0, 1].forEach((half) => {
      const group = mine.filter((_, i) => i % 2 === half);
      if (!group.length) return;
      seq++;
      const recv = new Date(now.getTime() - (10 + ((seq * 7) % 33)) * DAYMS);
      const raised = new Date(recv.getTime() - (supLead.get(sup as "SUP-A")! + 1) * DAYMS);
      const poId = `po-${seq}`, geId = `ge-${seq}`, grnId = `grn-${seq}`;
      poRows.push({
        id: poId, poNumber: `PO-${stamp(raised)}-${pad(seq)}`, supplierId: supId.get(sup)!, segment: "NON_AUTOMOTIVE", status: "CLOSED", createdAt: raised, createdById: admin,
        requestedBy: "Planner", decidedAt: raised, decidedById: admin, decidedBy: "Admin", sentAt: raised, acceptedAt: new Date(raised.getTime() + 3_600_000), supplierAck: `ACK-${seq}`, supplierNote: "Accepted, will deliver on time",
      });
      gateRows.push({ id: geId, entryNumber: `GE-${stamp(recv)}-${pad(seq)}`, poId, vehicleNumber: `MH12AB${1000 + seq}`, invoiceNumber: `INV-${sup.slice(4)}-${100 + seq}`, arrivedAt: recv });
      const needCoa = group.some((g) => items.find((i) => i.code === g.code)!.coa);
      grnRows.push({ id: grnId, grnNumber: `GRN-${stamp(recv)}-${pad(seq)}`, gateEntryId: geId, poId, coaUrl: needCoa ? `coa-${sup}-${seq}.pdf` : null, createdAt: recv, createdById: admin });
      for (const g of group) {
        const it = items.find((i) => i.code === g.code)!;
        const left = opening[g.code] ?? 0, qty = left > 0 ? left : fallbackQty[g.code] ?? 1000, price = priceOf(g.code, sup);
        const plId = `pl-${g.code}`, glId = `gl-${g.code}`;
        poLineRows.push({ id: plId, poId, itemId: itemId.get(g.code)!, qty, receivedQty: qty, price, expectedDate: recv, askedDate: recv });
        grnLineRows.push({ id: glId, grnId, poLineId: plId });
        const lotId = `lot-${g.code}`;
        lotRows.push({ id: lotId, lotNumber: lotNo(), itemId: itemId.get(g.code)!, grnLineId: glId, supplierLotNo: `${sup.slice(4)}${stamp(recv)}-${pad(lotN, 3)}`, bags: it.category === "RM_RESIN" ? Math.round(qty / 25) : undefined, receivedQty: qty, receivedAt: recv, qcStatus: "APPROVED", pdiStatus: "NOT_REQUIRED" });
        const resin = it.category === "RM_RESIN";
        qcRows.push({
          id: `qc-${g.code}`, lotId, decision: "APPROVED", stage: "IQC", reportNumber: `QR-${stamp(recv)}-${pad(lotN)}`, passQty: qty, failQty: 0, countedQty: qty, inspectedAt: new Date(recv.getTime() + 3 * 3_600_000), inspectedById: qa,
          mfi: resin ? round(rng.between(8, 20), 2) : null, moisturePct: resin ? round(rng.between(0.01, 0.06), 3) : null, density: resin ? round(rng.between(0.9, 1.4), 3) : null, coaUrl: it.coa ? `coa-${sup}-${seq}.pdf` : null,
        });
        const bin = home.get(g.code)!, t0 = recv.getTime() + 3_600_000;
        txnRows.push({ type: "GRN_IN", lotId, locationId: locId.get("STG-01")!, qty, refType: "GRN", refId: grnId, userId: admin, createdAt: new Date(t0) });
        txnRows.push({ type: "QC_RELEASE", lotId, locationId: locId.get("STG-01")!, qty: -qty, refType: "QC", userId: qa, createdAt: new Date(t0 + 3 * 3_600_000) });
        txnRows.push({ type: "QC_RELEASE", lotId, locationId: locId.get(bin)!, qty, refType: "QC", userId: qa, createdAt: new Date(t0 + 3 * 3_600_000) });
        if (left > 0) { balRows.push({ lotId, locationId: locId.get(bin)!, qty }); stocked.push([g.code, left]); }
        else txnRows.push({ type: "ADJUST", lotId, locationId: locId.get(bin)!, qty: -qty, refType: "OPENING", note: "Used up before go-live", userId: admin, createdAt: new Date(now.getTime() - 3 * DAYMS) });
      }
    });
  }
  // regrind is made here, so it has no purchase price
  for (const code of ["RG-PP", "RG-ABS"]) { addLot(code, opening[code], home.get(code)!, { supplierLotNo: "OPEN-REGRIND" }); stocked.push([code, opening[code]]); }
  // finished goods: a few boxes of about a third of the parts, released by QA, ready to ship
  const fgStocked: { p: Part; boxes: number }[] = [];
  let fgIdx = 0;
  const fgBoxRows: Prisma.FgBoxCreateManyInput[] = [];
  const custId = new Map((await prisma.customer.findMany()).map((c) => [c.code, c.id]));
  for (const p of parts) {
    if (!rng.chance(0.35)) continue;
    const boxes = rng.int(1, 3), qty = boxes * p.box;
    const bin = `F${fgIdx < 18 ? 1 : 2}-${pad(Math.floor((fgIdx % 18) / 6) + 1, 2)}-${pad((fgIdx % 6) + 1, 2)}`;
    fgIdx++;
    const id = addLot(p.code, qty, bin, { pdi: true, supplierLotNo: "OPEN-FG" });
    for (let i = 0; i < boxes; i++) fgBoxRows.push({ boxCode: `BX-${ymd}-${pad(++boxN)}`, lotId: id, customerId: custId.get(p.cust)!, locationId: locId.get(bin)!, qty: p.box, shift: "A", machineCode: p.machine, producedDate: at });
    fgStocked.push({ p, boxes });
  }
  await prisma.purchaseOrder.createMany({ data: poRows });
  await prisma.purchaseOrderLine.createMany({ data: poLineRows });
  await prisma.gateEntry.createMany({ data: gateRows });
  await prisma.grn.createMany({ data: grnRows });
  await prisma.grnLine.createMany({ data: grnLineRows });
  await prisma.lot.createMany({ data: lotRows });
  await prisma.qcInspection.createMany({ data: qcRows });
  await prisma.stockBalance.createMany({ data: balRows });
  await prisma.stockTransaction.createMany({ data: txnRows });
  await prisma.fgBox.createMany({ data: fgBoxRows });
  await fillDummyContacts(prisma);

  // ── a readable list of everything ──
  const f = (x: number) => x.toLocaleString("en-IN");
  const md: string[] = ["# Small dataset: what is loaded", "", `Loaded ${now.toDateString()}. The stock came in on closed supplier POs (so it carries prices). There are no open POs and no customer orders yet, so every process can be started from the beginning.`, ""];
  md.push("## Machines", "", "| Code | Name | Tonnage |", "|---|---|---|", ...TONS.map((t, i) => `| M-${i + 1} | Machine ${i + 1} | ${t} t |`), "");
  md.push("## Suppliers", "", "| Code | Name | Lead time | Supplies |", "|---|---|---|---|");
  for (const [code, name, lt] of suppliers) {
    const list = code <= "SUP-C" ? [...RESINS.map((r) => r.code), ...MBS.map((m) => m.code)] : [...BOPS.map((b) => b[0]), ...PACK.map((x) => x[0])];
    md.push(`| ${code} | ${name} | ${lt} days | ${list.join(", ")} |`);
  }
  md.push("", "## Raw materials", "", "| Code | Name | Type | Price per KG by supplier |", "|---|---|---|---|");
  for (const r of RESINS) md.push(`| ${r.code} | ${r.name} | Resin (${r.grade}${r.coa ? ", COA required" : ""}) | ${Object.entries(r.sup).map(([s, p]) => `${s.slice(4)} ${p}`).join(" · ")} |`);
  for (const m of MBS) md.push(`| ${m.code} | ${m.name} | Masterbatch | A ${round(m.price * 0.97, 2)} · B ${m.price} · C ${round(m.price * 1.03, 2)} |`);
  md.push("", "## Bought-out parts and packaging", "", "| Code | Name | Price (Supplier D / Supplier E) |", "|---|---|---|");
  for (const [c, nm, pr] of [...BOPS, ...PACK]) md.push(`| ${c} | ${nm} | ${pr} / ${round(pr * (c.startsWith("BOP") ? 1.04 : 0.97), 2)} |`);
  md.push("", "## Stock on the shelves", "", "| Item | Qty | Bin |", "|---|---|---|");
  for (const [c, q] of stocked) md.push(`| ${c} ${items.find((i) => i.code === c)!.name} | ${f(q)} ${items.find((i) => i.code === c)!.uom} | ${home.get(c)} |`);
  const out0 = Object.entries(opening).filter(([, q]) => q === 0).map(([c]) => c);
  md.push("", `No stock on purpose: ${out0.join(", ")} (so MRP and purchasing have something to raise).`, "");
  md.push("## Finished goods in stock", "", "| Part | Customer | Boxes | Pieces per box |", "|---|---|---|---|", ...fgStocked.map(({ p, boxes }) => `| ${p.code} ${p.name} | ${p.cust} | ${boxes} | ${f(p.box)} |`), "");
  md.push("## Customers and their parts", "");
  for (const [letter, segment, count] of CUSTOMERS) {
    md.push(`### Customer ${letter}: ${segment === "AUTOMOTIVE" ? "automotive" : "non-automotive"}, ${count} part${count === 1 ? "" : "s"}`, "", "| Part | Name | Machine | Mould | Part g | Cavities | Cycle s | Material | Bought-out parts | Box |", "|---|---|---|---|---|---|---|---|---|---|");
    for (const p of parts.filter((x) => x.cust === `CUS-${letter}`)) {
      const mo = parts.indexOf(p) + 1;
      md.push(`| ${p.code} | ${p.name} | ${p.machine} | MD-${pad(mo, 3)} | ${p.w} | ${p.cav} | ${p.cycle} | ${p.resin}${p.mb ? " + " + p.mb : ""}${p.rg ? ` + ${p.rg}% regrind` : ""} | ${p.bop.length ? p.bop.map(([b, q]) => `${b} ×${q}`).join(", ") : "none"} | ${f(p.box)} in ${p.pack} |`);
    }
    md.push("");
  }
  writeFileSync(resolve(process.cwd(), "..", "small-dataset-list.md"), md.join("\n"));

  console.log({
    machines: TONS.length, suppliers: suppliers.length, customers: CUSTOMERS.length, parts: parts.length, moulds: n, items: items.length, lots: lotRows.length, fgBoxes: fgBoxRows.length,
    closedPurchaseOrders: await prisma.purchaseOrder.count(), demandLines: await prisma.demandLine.count(), customerPos: await prisma.customerPo.count(),
  });
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
