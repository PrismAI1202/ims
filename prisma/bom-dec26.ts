// The four BOMs of "BOM DEC-26.xlsx" (TATA IPD-1: Sierra B-pillar brackets LH/RH, Tiago MCE II end covers LH/RH), with their customer,
// moulds, materials, suppliers and buying prices. Adds to what is there; safe to run again (it finds what exists by code or name):
//
//   npm run bom:dec26
//
// Weights in the sheet are kg; the BOM keeps grams. "Sch monthly" becomes the parts the BOM page opens with. The sheet lists the rib lock
// clip twice on N1192494 (4 + 4); it is taken once, at 4 a part, like N1192537. A price of 0 (Microsign) is left off the price list, so
// the clip can't be ordered until a price is entered.
import { pathToFileURL } from "node:url";
import { PrismaClient, type ItemCategory } from "@prisma/client";
import { saveBomIn } from "../src/server/services/production";
import { setFirstPrice } from "../src/server/services/prices";
import { setupLacks } from "../src/server/services/masters";

const CUSTOMER = { code: "TATA-IPD-1", name: "TATA IPD-1" };
const SUPPLIERS: Record<string, string> = { TEGRAL: "TEGRAL", SPIRE: "Spire India", ITW: "ITW India", ADDON: "ADDON", MICROSIGN: "Microsign Products", PARADISE: "PARADISE" };

type Mat = { code: string; name: string; category: ItemCategory; uom: "KG" | "NOS"; supplier: keyof typeof SUPPLIERS; price: number; polymerGrade?: string };
const MATS: Record<string, Mat> = {
  abs: { code: "ABS-HR120-BLK", name: "ABS HR 120 BLACK", category: "RM_RESIN", uom: "KG", supplier: "TEGRAL", price: 260, polymerGrade: "ABS" },
  cnut: { code: "D0102021", name: "D0102021 - C NUT ST-3.5", category: "BOP", uom: "NOS", supplier: "SPIRE", price: 1 },
  spring: { code: "D0101213", name: "KITE4 MSA 4.2 SREW SPRING WITH NOTCH ( D0101213 )", category: "BOP", uom: "NOS", supplier: "SPIRE", price: 1 },
  washer: { code: "D0103161", name: "547699506301_SIERRA PLASTIC CLIP WASHER ( D0103161 )", category: "BOP", uom: "NOS", supplier: "ITW", price: 3 },
  pp: { code: "LA990GS-ACI-PP-TD15", name: "RM LA990GS-ACI-PP TD15 GRANITE BLACK ( B Sarface - ADDON)", category: "RM_RESIN", uom: "KG", supplier: "ADDON", price: 82, polymerGrade: "PP" },
  clip: { code: "D0109002", name: "D0109002 RIB LOCK CLIP", category: "BOP", uom: "NOS", supplier: "MICROSIGN", price: 0 },
  bag: { code: "PKG-POLYBAG-10X14", name: 'Poly Bag W10"XL14"', category: "PACKAGING", uom: "KG", supplier: "PARADISE", price: 165 },
};

// Part number, model, mould (named as in the sheet), sch monthly, part / runner / shot weight in kg, and the materials per part.
const PARTS = [
  { code: "N1252282", model: "Sierra", mould: "SIERRA B-PILLAR REAR DOOR BRACKET-LH", qty: 2000, part: 0.104, runner: 0.006, shot: 0.110, lines: [["abs", 100], ["cnut", 1], ["spring", 3], ["washer", 1]] },
  { code: "N1252283", model: "Sierra", mould: "SIERRA B-PILLAR REAR DOOR BRACKET-RH", qty: 2000, part: 0.104, runner: 0.006, shot: 0.110, lines: [["abs", 100], ["cnut", 1], ["spring", 3], ["washer", 1]] },
  { code: "N1192494", model: "Tiago MCE II", mould: "END COVER with PAB Switch LH BLACK", qty: 2500, part: 0.058, runner: 0, shot: 0.058, lines: [["pp", 100], ["clip", 4], ["bag", 0.009]] },
  { code: "N1192537", model: "Tiago MCE II", mould: "END COVER with PAB Switch RH BLACK", qty: 2500, part: 0.058, runner: 0, shot: 0.058, lines: [["pp", 100], ["bag", 0.009], ["clip", 4]] },
] as const;

export async function loadBomsDec26(db: PrismaClient) {
  await db.$transaction(async (tx) => {
    const customer = await tx.customer.upsert({ where: { code: CUSTOMER.code }, update: {}, create: { ...CUSTOMER, segment: "AUTOMOTIVE", labelFormat: "OEM", pdirRequired: true } });

    const supplierId: Record<string, string> = {};
    for (const [code, name] of Object.entries(SUPPLIERS)) {
      const found = await tx.supplier.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
      supplierId[code] = (found ?? await tx.supplier.create({ data: { code, name } })).id;
    }

    const itemId: Record<string, string> = {};
    for (const [key, m] of Object.entries(MATS)) {
      const lacks = setupLacks({ category: m.category }, m.price > 0 ? 1 : 0); // the sheet gives no stock levels, and no price for the clip
      const item = await tx.item.upsert({
        where: { code: m.code }, update: {},
        create: { code: m.code, name: m.name, category: m.category, uom: m.uom, polymerGrade: m.polymerGrade ?? null, requiresCoa: m.category === "RM_RESIN", setupNeeded: true, setupNote: `From the Dec-26 BOM sheet. Still needs ${lacks.join(" and ")}.` },
      });
      itemId[key] = item.id;
      if (m.price > 0 && !(await tx.priceMaster.findUnique({ where: { itemId_supplierId: { itemId: item.id, supplierId: supplierId[m.supplier] } } }))) {
        await setFirstPrice(tx, item.id, supplierId[m.supplier], m.price);
      }
    }

    for (const p of PARTS) {
      const mould = await tx.mould.upsert({
        where: { code: `M-${p.code}` }, update: { name: p.mould },
        create: { code: `M-${p.code}`, name: p.mould, cavities: Math.round((p.shot - p.runner) / p.part) || 1, shotWeightG: p.shot * 1000, runnerWeightG: p.runner * 1000 },
      });
      const fg = await tx.item.upsert({ where: { code: p.code }, update: {}, create: { code: p.code, name: p.mould, category: "FG", uom: "NOS" } });
      await saveBomIn(tx, {
        fgItemId: fg.id, mouldId: mould.id, partWeightG: Math.round(p.part * 1000 * 1000) / 1000, model: p.model, defaultQty: p.qty, customerIds: [customer.id],
        lines: p.lines.map(([key, v]) => {
          const m = MATS[key];
          return m.category === "RM_RESIN" ? { itemId: itemId[key], kind: "RESIN" as const, pct: v, supplierId: supplierId[m.supplier] }
            : { itemId: itemId[key], kind: m.category === "PACKAGING" ? "PACKAGING" as const : "BOP" as const, qtyPerPart: v, supplierId: supplierId[m.supplier] };
        }),
      });
      console.log(`BOM ${p.model} ${p.code}: mould ${p.mould}, ${p.qty} a month`);
    }
  }, { timeout: 60_000 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = new PrismaClient();
  loadBomsDec26(db).catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
}
