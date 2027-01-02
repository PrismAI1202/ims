"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { DomainError } from "@/server/services/inventory";
import { PRESET_STAGES } from "@/lib/qc-presets";
import { importItems } from "@/server/services/item-import";
import { MAX_UPLOAD_BYTES, readSpreadsheet } from "@/server/services/demand-import";
import { type ItemPresetPicks, createItemWithSupplier, saveItemWithSuppliers, setActive, syncSupplierCatalogue } from "@/server/services/masters";
import { readPriceRows } from "@/server/line-form";
import { count, nameOf } from "@/server/names";

// Each action re-checks the permission itself: layout-level auth does not protect server actions.
// Forms post the list URL they came from, so saving returns to the same filtered view.
const safeBack = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "");
  return /^\/masters([/?]|$)/.test(s) ? s : "/masters";
};
// The item's own fields: everything the form posts except the supplier price rows and our bookkeeping fields.
const itemFields = (f: FormData) => {
  const { supplierId: _s, price: _p, back: _b, suppliers: _x, id: _i, ...rest } = Object.fromEntries(f.entries());
  void _s; void _p; void _b; void _x; void _i;
  return rest;
};

/** The preset picked at each check the form showed (`preset_IQC`, …). */
const presetPicks = (f: FormData): ItemPresetPicks => Object.fromEntries(PRESET_STAGES.flatMap((s) => (f.has(`preset_${s.key}`) ? [[s.key, String(f.get(`preset_${s.key}`))]] : [])));

export const addItem = async (f: FormData) => add(f, false);
export const draftItem = async (f: FormData) => (f.get("id") ? save(f, true) : add(f, true));

async function add(f: FormData, draft: boolean) {
  await requirePermission("masters.manage");
  let made = 0;
  return runAction(
    safeBack(f.get("back")),
    () => `Item ${String(f.get("code") ?? "").trim()} ${draft ? "kept as a draft" : "created"}${made ? `, with ${made} supplier${made === 1 ? "" : "s"}.` : ". Add a supplier so it can be ordered."}`,
    async () => {
      const rows = readPriceRows(f, "supplierId").map((r) => ({ supplierId: r.id, price: r.price })); // inside, so a missing price is shown in the form
      await createItemWithSupplier(itemFields(f), rows, undefined, draft ? "Saved as a draft" : undefined, presetPicks(f));
      made = rows.length;
    },
  );
}

export const saveItem = async (f: FormData) => save(f, false);

async function save(f: FormData, draft: boolean) {
  await requirePermission("masters.manage");
  const id = String(f.get("id"));
  const what = await nameOf.item(id);
  let lacks = false;
  return runAction(safeBack(f.get("back")), () => `Item ${what} saved.${lacks ? " It isn't complete yet, so it stays on your list." : ""}`, async () => {
    // Only an item that shows the supplier list (a bought one) posts it; for the rest the supplier list is left alone.
    const rows = f.get("suppliers") === "1" ? readPriceRows(f, "supplierId").map((r) => ({ supplierId: r.id, price: r.price })) : null;
    lacks = (await saveItemWithSuppliers(id, itemFields(f), rows, undefined, { presets: presetPicks(f), draft })).setupNeeded;
  });
}

export async function toggleActive(f: FormData) {
  await requirePermission("masters.manage");
  const active = f.get("active") === "true";
  const what = await nameOf.item(f.get("id"));
  return runAction(safeBack(f.get("back")), active ? `Item ${what} activated.` : `Item ${what} deactivated. It no longer appears in pickers; its history is kept.`, async () => {
    await setActive("item", String(f.get("id")), active);
  });
}

/** The supplier's side of the same price list: the products it supplies and what it charges for each. */
export async function saveSupplierCatalogue(f: FormData) {
  await requirePermission("masters.manage");
  const id = String(f.get("supplierId"));
  const back = String(f.get("back") || "");
  if (!back.startsWith("/partners")) throw new DomainError("Open the supplier from the list to edit its products.");
  const who = await nameOf.supplier(id);
  return runAction(back, `Products of ${who} saved: ${count(f.getAll("itemId").filter(Boolean).length, "product")}.`, async () => {
    await syncSupplierCatalogue(id, readPriceRows(f, "itemId").map((r) => ({ itemId: r.id, price: r.price })));
  });
}

/** New items from a file. Codes already in Materials are left as they are. */
export async function importItemsAction(f: FormData) {
  await requirePermission("masters.manage");
  let message = "";
  return runAction("/masters", () => message, async () => {
    const file = f.get("file");
    if (!(file instanceof File) || file.size === 0) throw new DomainError("Choose a .csv or .xlsx file first.", ["file"]);
    if (file.size > MAX_UPLOAD_BYTES) throw new DomainError("File is larger than 5 MB.", ["file"]);
    let rows;
    try { rows = await readSpreadsheet(Buffer.from(await file.arrayBuffer()), file.name); } catch (e) { throw new DomainError(e instanceof Error ? e.message : "Could not read the file.", ["file"]); }
    const r = await importItems(rows);
    message = `${count(r.created, "item")} added.${r.skipped.length ? ` ${count(r.skipped.length, "code")} already in Materials left as ${r.skipped.length === 1 ? "it was" : "they were"}: ${r.skipped.slice(0, 5).join(", ")}${r.skipped.length > 5 ? " …" : ""}.` : ""}`;
  });
}
