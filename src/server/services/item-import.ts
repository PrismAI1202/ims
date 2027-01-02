import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import type { RowError } from "./demand-import";
import { DomainError } from "./inventory";
import { createItemIn, type SupplierPriceInput } from "./masters";
import { ImportRejected } from "./po-import";
import { defaultUom } from "@/lib/item-form";

// Loading items from a spreadsheet: one row an item, or one row per supplier of it (the same code again). Items already in Materials are
// left alone. The whole file is checked and saved together: any problem and nothing is kept.

const HEADERS = {
  code: ["code", "itemcode", "partcode", "materialcode"], name: ["name", "itemname", "description"], type: ["type", "kind", "category", "itemtype"], uom: ["uom", "unit"],
  grade: ["make", "polymergrade", "grade", "polymer"], pack: ["packsize", "sacksize", "pack"], min: ["minstock", "min"], rop: ["reorderpoint", "rop", "reorderlevel"], max: ["maxstock", "max"], safety: ["safetystock", "safety"],
  supplier: ["supplier", "suppliercode", "vendor", "vendorcode"], price: ["price", "buyingprice", "rate"],
} as const;
const TYPES: Record<string, string> = {
  fg: "FG", finishedgood: "FG", finishedgoods: "FG", part: "FG", resin: "RM_RESIN", rm: "RM_RESIN", masterbatch: "RM_MASTERBATCH", mb: "RM_MASTERBATCH", bop: "BOP", insert: "BOP", boughtout: "BOP", boughtoutpart: "BOP",
  packaging: "PACKAGING", pkg: "PACKAGING", packing: "PACKAGING", regrind: "REGRIND", consumable: "CONSUMABLE",
};
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

export const ITEM_TEMPLATE_CSV = "code,name,type,uom,make,pack_size,min_stock,reorder_point,max_stock,supplier,price\nRM-PP-01,PP natural H110,resin,KG,PP,25,500,1000,4000,SUP-01,112.5\nFG-1001,Clip 40 mm,fg,NOS,,,0,0,0,,\n";

export async function importItems(rows: Record<string, unknown>[], db: PrismaClient = defaultDb): Promise<{ created: number; skipped: string[] }> {
  const errors: RowError[] = [], items = new Map<string, { row: number; raw: Record<string, unknown>; suppliers: { ref: string; price: number; row: number }[] }>();
  rows.forEach((r, i) => {
    const row = i + 2, of = (k: keyof typeof HEADERS) => text(Object.entries(r).find(([h]) => (HEADERS[k] as readonly string[]).includes(norm(h)))?.[1]);
    const bad = (message: string) => void errors.push({ row, message });
    const code = of("code");
    if (!code) { if (Object.values(r).some((v) => text(v))) bad("No item code."); return; }
    const number = (k: "min" | "rop" | "max" | "safety" | "pack" | "price") => { const t = of(k).replace(/[,₹]/g, ""); if (!t) return undefined; const n = Number(t); if (!Number.isFinite(n) || n < 0) bad(`${code}: “${of(k)}” isn't a number.`); return n; };
    const known = items.get(code.toLowerCase());
    if (!known) {
      const category = TYPES[norm(of("type"))];
      if (!of("name")) bad(`${code}: no name.`);
      if (!category) bad(`${code}: type “${of("type")}” isn't known. Use fg, resin, masterbatch, bop, packaging, regrind or consumable.`);
      items.set(code.toLowerCase(), { row, suppliers: [], raw: { code, name: of("name"), category, uom: of("uom") || defaultUom(category ?? "FG"), polymerGrade: of("grade") || undefined, packSize: number("pack"), minStock: number("min") ?? 0, reorderPoint: number("rop") ?? 0, maxStock: number("max") ?? 0, safetyStock: number("safety") ?? 0 } });
    }
    const ref = of("supplier"), price = number("price");
    if (ref && price === undefined) bad(`${code}: ${ref} has no price.`);
    if (ref && price !== undefined) items.get(code.toLowerCase())!.suppliers.push({ ref, price, row });
  });
  if (!items.size && !errors.length) throw new DomainError("The file has no items. The first row must hold the column names, such as code, name and type.");
  const [suppliers, have] = await Promise.all([db.supplier.findMany({ where: { active: true }, select: { id: true, code: true, name: true } }), db.item.findMany({ select: { code: true } })]);
  const supplierOf = new Map(suppliers.flatMap((s) => [[s.name.toLowerCase(), s.id], [s.code.toLowerCase(), s.id]] as const)), exists = new Set(have.map((i) => i.code.toLowerCase()));
  for (const i of items.values()) for (const s of i.suppliers) if (!supplierOf.has(s.ref.toLowerCase())) errors.push({ row: s.row, message: `Supplier ${s.ref} isn't in Customers & suppliers.` });
  if (errors.length) throw new ImportRejected(errors);
  const fresh = [...items.entries()].filter(([code]) => !exists.has(code)).map(([, i]) => i);
  await db.$transaction(async (tx) => {
    for (const i of fresh) {
      try { await createItemIn(tx, i.raw, i.suppliers.map((s): SupplierPriceInput => ({ supplierId: supplierOf.get(s.ref.toLowerCase())!, price: s.price })), "Added from a file"); }
      catch (e) { if (e instanceof DomainError) throw new ImportRejected([{ row: i.row, message: `${String(i.raw.code)}: ${e.message}` }]); throw e; }
    }
  }, { timeout: 60_000 });
  return { created: fresh.length, skipped: [...items.entries()].filter(([code]) => exists.has(code)).map(([, i]) => String(i.raw.code)) };
}
