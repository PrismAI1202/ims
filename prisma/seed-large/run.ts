// A large, realistic sample plant: 6 months of history, 1,100 finished products, 100 bought-out parts (BOPs), 12 suppliers, 12 customers,
// 24 machines and 295 moulds. Built by simulating the plant day by day (see sim.ts), then loaded in bulk.
//
//   npx tsx prisma/seed-large/run.ts --dry     run the simulation and print what it would create; touches nothing
//   npx tsx prisma/seed-large/run.ts --yes     wipe the plant data (users, roles and settings stay) and load the large dataset
//
// Local databases only. Dates are relative to the day you run it, so run it again to bring everything up to date.
import { PrismaClient } from "@prisma/client";
import { buildMasters, planDemand, planStockPolicy, type ItemDef } from "./catalog";
import { simulate, type Row } from "./sim";
import { makeRng, round } from "./util";
import { fillDummyContacts } from "../dummy-contacts";
import { linkLoadedBoxes } from "../../src/server/services/fg";
import { moveRegrindToAlternates } from "../bom-alternates";

const prisma = new PrismaClient();
const KEEP = new Set(["User", "AccessRole", "ApiToken", "PushSubscription", "AppSetting", "_prisma_migrations"]);
const ORDER = [
  "warehouse", "location", "supplier", "customer", "machine", "item", "priceMaster", "mould", "bom", "bomLine", "equivalentGroup", "equivalentGrade",
  "demandImport", "customerPo", "demandLine", "purchaseOrder", "purchaseOrderLine", "gateEntry", "grn", "grnLine", "lot", "qcInspection", "stockBalance", "stockTransaction",
  "materialRequest", "materialRequestLine", "issueLine", "productionBooking", "bookingConsumption", "productionLotUse", "scrapDisposition", "dispatch", "fgBox",
  "dispatchLine", "returnableLedger", "downtime", "pmRecord", "repairTicket", "planSlot", "stockCount", "stockCountLine", "returnToVendor", "firstOff",
] as const;

async function main() {
  const dry = process.argv.includes("--dry");
  if (!dry) {
    if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL is not a local database; refusing to load sample data.");
    if (!process.argv.includes("--yes")) throw new Error("This wipes the plant data first. Re-run with --yes to confirm (or --dry to only simulate).");
  }
  const t0 = Date.now();
  const rng = makeRng(20261217);
  const m = buildMasters(rng);
  planDemand(m, rng);
  planStockPolicy(m, rng);

  const userId = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const users = dry
    ? { admin: "u1", store: "u2", qa: "u3", prod: "u4", disp: "u5", planner: "u6" }
    : { admin: await userId("admin@ims.local"), store: await userId("store@ims.local"), qa: await userId("qa@ims.local"), prod: await userId("production@ims.local"), disp: await userId("dispatch@ims.local"), planner: await userId("planner@ims.local") };

  console.log("Simulating six months of plant operation…");
  const sim = simulate(m, rng, users, new Date());
  console.log(`Simulated in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(sim.stats);
  const counts = Object.fromEntries(Object.entries(sim.rows).map(([k, v]) => [k, v.length]));
  console.log(counts);
  if (dry) return;

  // ── masters ──
  const T = new Date(sim.startDay.getTime() - 40 * 86_400_000);
  const rows: Record<string, Row[]> = { ...sim.rows };
  const whId = "wh000001";
  rows.warehouse = [{ id: whId, code: "WH-1", name: "Main Store" }];
  rows.location = m.locations.map((l) => ({ id: l.id, warehouseId: whId, code: l.code, rack: l.rack, shelf: l.shelf, bin: l.bin, type: l.type, active: true }));
  rows.supplier = m.suppliers.map((s) => ({ id: s.id, code: s.code, name: s.name, leadTimeDays: s.leadTimeDays, active: true }));
  rows.customer = m.customers.map((c) => ({ id: c.id, code: c.code, name: c.name, segment: c.segment, labelFormat: c.labelFormat, gstin: c.gstin, address: c.address, active: true }));
  rows.machine = m.machines.map((x) => ({ id: x.id, code: x.code, name: x.name, tonnage: x.tonnage, active: true }));
  const itemRow = (it: ItemDef): Row => ({
    id: it.id, code: it.code, name: it.name, category: it.category, uom: it.uom, polymerGrade: it.polymerGrade ?? null, minStock: it.minStock, maxStock: it.maxStock,
    reorderPoint: it.reorderPoint, safetyStock: it.safetyStock, shelfLifeDays: it.shelfLifeDays ?? null, requiresCoa: it.requiresCoa, maxRegrindPct: it.maxRegrindPct ?? null,
    hsnCode: it.hsnCode ?? null, unitPrice: it.unitPrice ?? null, active: true, stockTracked: it.stockTracked,
  });
  rows.item = m.items.map(itemRow);
  rows.priceMaster = m.items.flatMap((it) => it.suppliers.map((s) => ({ id: `pm-${it.id}-${s.supplier.id}`, itemId: it.id, supplierId: s.supplier.id, price: s.price, validFrom: T })));
  rows.mould = m.moulds.map((md) => ({
    id: md.id, code: md.code, name: md.name, cavities: md.cavities, shotWeightG: round(md.partG * md.cavities, 2), runnerWeightG: md.runnerG, machineId: md.machine.id, active: true,
    idealCycleSec: md.cycle, minTonnage: md.minTon, openingShots: md.openingShots, lifeShots: md.lifeShots, pmIntervalShots: md.pmInterval, lastPmShots: sim.mouldLastPm.get(md.id) ?? 0,
  }));
  rows.bom = m.products.map((p) => ({ id: sim.bomIds.get(p.item.id)!, fgItemId: p.item.id, mouldId: p.mould.id, partWeightG: p.partG }));
  rows.bomLine = m.products.flatMap((p) => p.bom.map((l, i) => ({ id: `bl-${p.idx}-${i}`, bomId: sim.bomIds.get(p.item.id)!, itemId: l.item.id, kind: l.kind, pct: l.pct ?? null, qtyPerPart: l.qtyPerPart ?? null })));

  // equivalent grades: one spec, several vendors' versions
  const groups: Row[] = [], grades: Row[] = [];
  const eqItems = [1, 2, 3, 5, 6, 11, 13, 15, 16, 18, 19].map((n) => m.rm[n - 1]);
  eqItems.forEach((it, i) => {
    const gid = `eqg-${i + 1}`;
    groups.push({ id: gid, code: `EQ-${i + 1}`, name: `${it.code} equivalents`, itemId: it.id, spec: `${it.name}; same MFI and density band as the approved grade`, createdAt: T });
    it.suppliers.forEach((s, k) => grades.push({
      id: `eqd-${i + 1}-${k}`, groupId: gid, gradeName: `${it.polymerGrade} grade ${String.fromCharCode(65 + k)}`, supplierId: s.supplier.id, status: "APPROVED", autoApproved: it.requiresCoa, priority: 100 + k * 100,
      leadTimeDays: s.supplier.leadTimeDays, datasheetRef: `datasheet-${it.code}-${k + 1}.pdf`, trialRef: k > 0 ? `trial-${it.code}-${k + 1}.pdf` : null, note: null, requestedById: users.qa, approvedById: users.admin, approvedAt: new Date(T.getTime() + (k + 1) * 86_400_000 * 20), createdAt: T,
    }));
    if (i < 5) {
      const other = m.suppliers.find((s) => !it.suppliers.some((x) => x.supplier.id === s.id) && /^SUP-[CDE]$/.test(s.code))!;
      grades.push({ id: `eqd-${i + 1}-x`, groupId: gid, gradeName: `${it.polymerGrade} trial grade`, supplierId: other.id, status: i === 4 ? "REJECTED" : "PENDING_QA", autoApproved: false, priority: 300, leadTimeDays: other.leadTimeDays, datasheetRef: `datasheet-${it.code}-trial.pdf`, trialRef: null, note: i === 4 ? "Failed the trial: colour streaks" : "Waiting for the trial run", requestedById: users.planner, approvedById: i === 4 ? users.qa : null, approvedAt: i === 4 ? new Date() : null, createdAt: new Date(Date.now() - 12 * 86_400_000) });
    }
  });
  rows.equivalentGroup = groups; rows.equivalentGrade = grades;

  // ── wipe, then load ──
  const tables = (await prisma.$queryRawUnsafe<{ tablename: string }[]>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((t) => t.tablename).filter((t) => !KEEP.has(t));
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  console.log(`Cleared ${tables.length} tables. Loading…`);
  const delegates = prisma as unknown as Record<string, { createMany: (a: { data: unknown[] }) => Promise<unknown> }>;
  for (const name of ORDER) {
    const data = rows[name] ?? [];
    for (let i = 0; i < data.length; i += 4000) await delegates[name].createMany({ data: data.slice(i, i + 4000) });
    console.log(`  ${name.padEnd(22)} ${String(data.length).padStart(7)}`);
  }
  await prisma.customer.updateMany({ where: { segment: "AUTOMOTIVE" }, data: { pdirRequired: true } }); // QA checks their loads from now on
  await fillDummyContacts(prisma);
  await linkLoadedBoxes(prisma); // boxes in stock are for the open orders, due first
  await moveRegrindToAlternates(prisma); // the simulation writes regrind as a blend line; the BOM keeps it as an alternate
  console.log(`Loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
