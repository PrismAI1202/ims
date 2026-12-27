"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { confirmCount, decideCount, saveCount, startCount } from "@/server/services/stockcount";
import { nameOf } from "@/server/names";

// Stock counts live in Stores (Counts tab). Counting, and confirming the change it makes, needs stock.count.
// Counts sent for approval under the old rule are decided with stock.adjust. Each action re-checks its own.
const BACK = "/stock?view=bins";
/** Back to the store whose bin map the form was on. */
const backOf = (f: FormData) => { const b = String(f.get("back") ?? ""); return b.startsWith("/stock") ? b : BACK; };

function entries(formData: FormData) {
  const out = [...formData.entries()]
    .filter(([k]) => k.startsWith("qty_"))
    .map(([k, v]) => ({ lotNumber: k.slice(4), countedQty: String(v).trim() === "" ? null : Number(v) }));
  // Lots found in the bin that the sheet doesn't list: repeated extraLot / extraQty pairs, blank rows ignored.
  const lots = formData.getAll("extraLot").map((v) => String(v).trim()), qtys = formData.getAll("extraQty").map((v) => String(v).trim());
  lots.forEach((lot, i) => { if (lot && (qtys[i] ?? "") !== "") out.push({ lotNumber: lot, countedQty: Number(qtys[i]) }); });
  return out;
}

export async function startSheet(formData: FormData) {
  const user = await requirePermission("stock.count");
  return runAction(backOf(formData), `Count sheet opened for ${String(formData.get("bin") || "")}. Enter what is really in the bin.`, async () => {
    await startCount({ locationCode: String(formData.get("bin") || ""), userId: user.id });
  });
}

export async function saveSheet(formData: FormData) {
  const user = await requirePermission("stock.count");
  const bin = await nameOf.countSheet(formData.get("id"));
  return runAction(backOf(formData), `Counts of ${bin} saved.`, async () => {
    await saveCount(String(formData.get("id")), entries(formData), user.id);
  });
}

/** The person who counted has seen what will change and confirms it: the stock becomes what they counted. */
export async function confirmSheet(formData: FormData) {
  const user = await requirePermission("stock.count");
  const bin = await nameOf.countSheet(formData.get("id"));
  let msg = "";
  return runAction(backOf(formData), () => msg, async () => {
    const r = await confirmCount(String(formData.get("id")), entries(formData), user.id);
    msg = r.adjusted === 0 ? `Count of ${bin} finished. Everything matched, so nothing changed.` : `Count of ${bin} finished. The stock of ${r.adjusted} lot${r.adjusted === 1 ? "" : "s"} was changed to what you counted.`;
  });
}

export async function decideSheet(formData: FormData) {
  const user = await requirePermission("stock.adjust");
  const approve = formData.get("decision") === "approve";
  const bin = await nameOf.countSheet(formData.get("id"));
  return runAction(backOf(formData), approve ? `Count of ${bin} confirmed and the stock changed.` : `Count of ${bin} dropped. The stock is unchanged.`, async () => {
    await decideCount({ id: String(formData.get("id")), approve, note: String(formData.get("note") || ""), userId: user.id });
  });
}
