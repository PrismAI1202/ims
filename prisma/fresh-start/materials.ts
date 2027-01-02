// Who supplies each material, at what price, how it is packed and how much to keep. The Dec-26 sheet gives the supplier and price of seven of
// them (`sheet`); everything else here is an estimate to correct: usual market prices, and suppliers picked from the ones in the sheet.
import type { Prisma, PrismaClient } from "@prisma/client";
import { DAY, plantDay } from "../../src/lib/plant-time";

type Family = "ABS" | "PP" | "ENGINEERING" | "MASTERBATCH" | "HARDWARE" | "PACKING";
interface Buy { supplier: string; price: number; pack: number; family: Family; /** Least bought in a month, whatever the BOMs need. */ least: number }
export const BUYING: Record<string, Buy> = {
  // sheet
  "ABS-HR120-BLK": { supplier: "TEGRAL", price: 260, pack: 25, family: "ABS", least: 500 },
  "LA990GS-ACI-PP-TD15": { supplier: "ADDON", price: 82, pack: 25, family: "PP", least: 500 },
  D0102021: { supplier: "Spire India", price: 1, pack: 1000, family: "HARDWARE", least: 4000 },
  D0101213: { supplier: "Spire India", price: 1, pack: 1000, family: "HARDWARE", least: 4000 },
  D0103161: { supplier: "ITW India", price: 3, pack: 1000, family: "HARDWARE", least: 4000 },
  "PKG-POLYBAG-10X14": { supplier: "PARADISE", price: 165, pack: 25, family: "PACKING", least: 50 },
  // estimates (the sheet names the supplier of the rib lock clip, with a price of 0)
  D0109002: { supplier: "Microsign Products", price: 1.5, pack: 1000, family: "HARDWARE", least: 4000 },
  "ABS-NAT": { supplier: "TEGRAL", price: 200, pack: 25, family: "ABS", least: 250 },
  "ABS-PLATING": { supplier: "TEGRAL", price: 260, pack: 25, family: "ABS", least: 100 },
  "PC-ABS-NAT": { supplier: "TEGRAL", price: 280, pack: 25, family: "ENGINEERING", least: 250 },
  "PP-TD20-NAT": { supplier: "ADDON", price: 110, pack: 25, family: "PP", least: 500 },
  "PP-TD20-BLK": { supplier: "ADDON", price: 110, pack: 25, family: "PP", least: 500 },
  "PP-GF30-BLK": { supplier: "ADDON", price: 140, pack: 25, family: "PP", least: 250 },
  "PA66-GF30-BLK": { supplier: "ADDON", price: 260, pack: 25, family: "ENGINEERING", least: 250 },
  "POM-NAT": { supplier: "ADDON", price: 180, pack: 25, family: "ENGINEERING", least: 100 },
  "TPE-BLK": { supplier: "ADDON", price: 220, pack: 25, family: "ENGINEERING", least: 100 },
  "MB-BLACK": { supplier: "ADDON", price: 180, pack: 25, family: "MASTERBATCH", least: 25 },
  "MB-DARK-GREY": { supplier: "ADDON", price: 260, pack: 25, family: "MASTERBATCH", least: 25 },
  "MB-LIGHT-GREY": { supplier: "ADDON", price: 270, pack: 25, family: "MASTERBATCH", least: 25 },
  "MB-GREY": { supplier: "ADDON", price: 255, pack: 25, family: "MASTERBATCH", least: 25 },
  "MB-EBONY": { supplier: "ADDON", price: 290, pack: 25, family: "MASTERBATCH", least: 25 },
  "BOP-SPRING-CLIP": { supplier: "ITW India", price: 1.2, pack: 1000, family: "HARDWARE", least: 4000 },
  "BOP-INSERT-M6": { supplier: "Spire India", price: 5, pack: 1000, family: "HARDWARE", least: 2000 },
  "BOP-SCREW-ST": { supplier: "Microsign Products", price: 0.8, pack: 1000, family: "HARDWARE", least: 4000 },
  "PKG-POLYBAG-24X36": { supplier: "PARADISE", price: 165, pack: 25, family: "PACKING", least: 50 },
  "PKG-CARTON": { supplier: "PARADISE", price: 32, pack: 25, family: "PACKING", least: 100 },
};

/** Price of each of the last 12 months against today's, oldest first. Resins move most months, hardware about twice a year. */
const TREND: Record<Family, number[]> = {
  ABS: [0.91, 0.92, 0.94, 0.97, 0.99, 1.03, 1.06, 1.06, 1.04, 1.02, 1.01, 1],
  PP: [1.09, 1.08, 1.05, 1.02, 0.98, 0.95, 0.94, 0.96, 0.97, 0.99, 0.99, 1],
  ENGINEERING: [0.94, 0.94, 0.95, 0.97, 0.97, 0.98, 1.01, 1.03, 1.03, 1.02, 1, 1],
  MASTERBATCH: [0.95, 0.95, 0.95, 0.97, 0.97, 0.99, 0.99, 0.99, 1.02, 1.02, 1.02, 1],
  HARDWARE: [0.9, 0.9, 0.9, 0.9, 0.95, 0.95, 0.95, 0.95, 0.95, 1, 1, 1],
  PACKING: [1.06, 1.06, 1.06, 1.03, 1.03, 1.03, 0.97, 0.97, 0.97, 1, 1, 1],
};
const REASON: Record<Family, [up: string, down: string]> = {
  ABS: ["ABS up: styrene and butadiene cost more", "ABS down: the market eased"], PP: ["PP up: propylene costs more", "PP down: more supply in the market"],
  ENGINEERING: ["Polymer price revision", "Polymer price eased"], MASTERBATCH: ["Pigment and carrier cost more", "Pigment cost came down"],
  HARDWARE: ["Steel and brass price revision", "Steel price eased"], PACKING: ["Kraft and film cost more", "Kraft and film came down"],
};
const priceIn = (b: Buy, month: number) => { const p = b.price * TREND[b.family][month]; return month === 11 ? b.price : b.price < 10 ? Math.round(p * 100) / 100 : Math.round(p * 2) / 2; };
const MONTHS = 12, up = (n: number, pack: number) => Math.ceil(n / pack - 1e-9) * pack;

/** Stock to keep, from a month's use: 5 working days as safety, 10 as the minimum, a week's delivery on top to reorder, a month more at most. */
export function levels(b: Buy, monthly: number) {
  const day = Math.max(monthly, b.least) / 26, safetyStock = up(day * 5, b.pack), minStock = Math.max(up(day * 10, b.pack), safetyStock + b.pack);
  const reorderPoint = Math.max(up(day * 17, b.pack), minStock + b.pack);
  return { safetyStock, minStock, reorderPoint, maxStock: Math.max(up(day * 43, b.pack), reorderPoint + 2 * b.pack) };
}

/** What is left of the materials the demo part (15053990) runs short of: enough to begin, too little for its order. */
const LOW: Record<string, number> = { "PA66-GF30-BLK": 300, "BOP-INSERT-M6": 5000, "BOP-SCREW-ST": 6000 };
/** Stock on hand: what the open orders of the coming month take (with 5% for rejects), and after that still between the reorder point and the maximum. */
export function stockOf(code: string, b: Buy, monthly: number, ordered: number) {
  const { reorderPoint, maxStock } = levels(b, monthly);
  return LOW[code] ?? up(ordered * 1.05 + reorderPoint + (maxStock - reorderPoint) * 0.4, b.pack);
}

interface Person { id: string; name: string }
/**
 * `monthly` is a normal month's use, `ordered` what the customer PO on the books takes. Completes every bought item: levels, pack size, supplier and price. Then the year behind it: each month's price as an approved change,
 * and one closed order per supplier a month at that month's price, received, passed at IQC and put away. Older lots are used up; what is
 * on hand today (stockOf) is what is left of the newest ones.
 */
export async function setUpMaterials(db: PrismaClient, monthly: Map<string, number>, ordered: Map<string, number>, who: { store: Person; admin: Person; qa: Person }) {
  const items = await db.item.findMany({ where: { category: { in: ["RM_RESIN", "RM_MASTERBATCH", "BOP", "PACKAGING"] } }, orderBy: { code: "asc" } });
  const missing = items.filter((i) => !BUYING[i.code]);
  if (missing.length) throw new Error(`No supplier and price for ${missing.map((i) => i.code).join(", ")} (materials.ts).`);
  const supplierId = new Map((await db.supplier.findMany()).map((s) => [s.name, s.id]));
  const staging = await db.location.findFirstOrThrow({ where: { type: "STAGING" } });
  const bins = await db.location.findMany({ where: { type: "STORAGE", store: { in: ["RM", "PKG"] } }, orderBy: { code: "asc" } });
  const binOf = new Map<string, string>(), turn = { RM: 0, PKG: 0 };
  for (const i of items) { const store = i.category === "PACKAGING" ? "PKG" : "RM", mine = bins.filter((b) => b.store === store); binOf.set(i.id, mine[turn[store]++ % mine.length].id); }

  const now = Date.now(), today = Date.parse(`${plantDay(now)}T00:00:00.000Z`);
  /** The first day of price month m (0 = a year ago, 11 = the last 30 days), as a date. */
  const monthStart = (m: number) => new Date(today - (MONTHS - m) * 30 * DAY);
  const at = (d: Date, days: number, hour: number) => new Date(d.getTime() + days * DAY + (hour - 5.5) * 3_600_000); // plant hours

  await db.priceChange.deleteMany({ where: { side: "BUY" } }); // the sheet's prices were written as first prices of today
  await db.priceMaster.deleteMany();
  const changes: Prisma.PriceChangeCreateManyInput[] = [];
  for (const i of items) {
    const b = BUYING[i.code], sup = supplierId.get(b.supplier);
    if (!sup) throw new Error(`Supplier ${b.supplier} is not on file.`);
    await db.item.update({ where: { id: i.id }, data: { ...levels(b, monthly.get(i.code) ?? 0), packSize: b.pack, setupNeeded: false, setupNote: null } });
    let last: number | null = null, since = monthStart(0);
    for (let m = 0; m < MONTHS; m++) {
      const price = priceIn(b, m), from = monthStart(m);
      if (price === last) continue;
      const asked = at(from, -2, 11), decided = at(from, -1, 15);
      changes.push({
        side: "BUY", itemId: i.id, supplierId: sup, oldPrice: last, newPrice: price, effectiveFrom: from, status: "APPROVED", createdAt: asked, decidedAt: decided, appliedAt: from,
        reason: last === null ? "First price on file" : REASON[b.family][price > last ? 0 : 1],
        ...(last !== null && { requestedById: who.store.id, requestedBy: who.store.name, decidedById: who.admin.id, decidedBy: who.admin.name }),
      });
      last = price; since = from;
    }
    await db.priceMaster.create({ data: { itemId: i.id, supplierId: sup, price: b.price, validFrom: since } });
  }
  await db.priceChange.createMany({ data: changes });

  // ── The orders behind the prices ──
  const wave = (m: number, s: number) => 0.85 + ((m * 5 + s * 3) % 7) * 0.05, names = [...new Set(items.map((i) => BUYING[i.code].supplier))].sort();
  const boughtIn = (code: string, m: number) => { const b = BUYING[code]; return up(Math.max(monthly.get(code) ?? 0, b.least) * wave(m, names.indexOf(b.supplier)), b.pack); };
  /** What is left of each month's lot: today's stock, from the newest lot back. */
  const left = new Map(items.map((i) => {
    let rest = stockOf(i.code, BUYING[i.code], monthly.get(i.code) ?? 0, ordered.get(i.code) ?? 0);
    const kept = Array<number>(MONTHS).fill(0);
    for (let m = MONTHS - 1; m >= 0 && rest > 0; m--) { kept[m] = Math.min(rest, boughtIn(i.code, m)); rest -= kept[m]; }
    return [i.id, kept];
  }));
  let lotNo = 0, grnNo = 0, qrNo = 0;
  const stamp = (d: Date) => plantDay(d.getTime()).slice(2).replace(/-/g, ""), pad = (n: number, w = 4) => String(n).padStart(w, "0");
  for (let m = 0; m < MONTHS; m++) for (const [s, name] of names.entries()) {
    const ordered = at(monthStart(m), 3 + s, 10), due = new Date(monthStart(m).getTime() + (10 + s) * DAY), late = (m * 7 + s * 5) % 6 === 0 ? 2 : (m + s) % 3 === 0 ? -1 : 0;
    const arrived = at(due, late, 11), checked = at(due, late, 15), stored = at(due, late, 17);
    const lines = items.filter((i) => BUYING[i.code].supplier === name).map((i) => ({ item: i, qty: boughtIn(i.code, m), price: priceIn(BUYING[i.code], m) }));
    const used = at(due, late + 9, 18); // the last order came about 10 days ago
    const ref = `${stamp(arrived)}-${pad(++grnNo)}`;
    await db.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.create({
        data: {
          poNumber: `PO-${stamp(ordered)}-${pad(s + 1, 3)}`, supplierId: supplierId.get(name)!, segment: "AUTOMOTIVE", status: "CLOSED", createdAt: ordered, createdById: who.store.id, requestedBy: who.store.name,
          decidedAt: ordered, decidedById: who.store.id, decidedBy: who.store.name, sentAt: ordered, acceptedAt: at(monthStart(m), 4 + s, 12), supplierNote: "Confirmed",
          lines: { create: lines.map((l) => ({ itemId: l.item.id, qty: l.qty, receivedQty: l.qty, price: l.price, expectedDate: due, askedDate: due })) },
        }, include: { lines: true },
      });
      const gate = await tx.gateEntry.create({ data: { entryNumber: `GE-${ref}`, poId: po.id, vehicleNumber: "Not recorded", invoiceNumber: `INV-${ref}`, arrivedAt: arrived } });
      const grn = await tx.grn.create({ data: { grnNumber: `GRN-${ref}`, gateEntryId: gate.id, poId: po.id, coaUrl: `COA-${ref}`, createdAt: arrived, createdById: who.store.id, lines: { create: po.lines.map((l) => ({ poLineId: l.id })) } }, include: { lines: true } });
      for (const l of po.lines) {
        const qty = l.qty, lot = await tx.lot.create({
          data: { lotNumber: `LOT-${stamp(arrived)}-${pad(++lotNo)}`, itemId: l.itemId, grnLineId: grn.lines.find((g) => g.poLineId === l.id)!.id, supplierLotNo: `B${stamp(ordered)}-${pad(lotNo, 3)}`, receivedQty: qty, receivedAt: arrived, qcStatus: "APPROVED" },
        });
        await tx.qcInspection.create({ data: { lotId: lot.id, stage: "IQC", decision: "APPROVED", reportNumber: `QR-${stamp(checked)}-${pad(++qrNo)}`, passQty: qty, failQty: 0, inspectedAt: checked, inspectedById: who.qa.id } });
        const keep = left.get(l.itemId)![m], gone = qty.minus(keep), bin = binOf.get(l.itemId)!, row = { lotId: lot.id, userId: who.store.id };
        await tx.stockTransaction.createMany({
          data: [
            { ...row, locationId: staging.id, type: "GRN_IN" as const, qty, refType: "GRN", refId: grn.grnNumber, createdAt: arrived },
            { ...row, locationId: staging.id, type: "TRANSFER" as const, qty: qty.negated(), refType: "PUTAWAY", createdAt: stored },
            { ...row, locationId: bin, type: "TRANSFER" as const, qty, refType: "PUTAWAY", createdAt: stored },
            ...(gone.gt(0) ? [{ ...row, locationId: bin, type: "ADJUST" as const, qty: gone.negated(), refType: "HISTORY", note: "Used before the plant started on this system", createdAt: used }] : []),
          ],
        });
        await tx.stockBalance.createMany({ data: [{ lotId: lot.id, locationId: staging.id, qty: 0 }, { lotId: lot.id, locationId: bin, qty: keep }] });
      }
    }, { timeout: 30_000 });
  }
  return { materials: items.length, changes: changes.length, orders: MONTHS * names.length, lots: lotNo };
}
