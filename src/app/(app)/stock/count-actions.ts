"use server";

import { db } from "@/server/db";
import { requirePermission, runAction } from "@/server/auth/guard";
import { decideCount, saveCount, startCount, submitCount } from "@/server/services/stockcount";
import { pushAfter } from "@/server/push";

// Stock counts live in Stores (Counts tab). Counting needs stock.count; approving needs stock.adjust. Each action re-checks its own.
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
  return runAction(backOf(formData), "Count sheet opened. Enter what is really in the bin.", async () => {
    await startCount({ locationCode: String(formData.get("bin") || ""), userId: user.id });
  });
}

export async function saveSheet(formData: FormData) {
  const user = await requirePermission("stock.count");
  return runAction(backOf(formData), "Counts saved.", async () => {
    await saveCount(String(formData.get("id")), entries(formData), user.id);
  });
}

export async function submitSheet(formData: FormData) {
  const user = await requirePermission("stock.count");
  return runAction(backOf(formData), "Sent for approval.", async () => {
    const id = String(formData.get("id"));
    await saveCount(id, entries(formData), user.id);
    await submitCount(id, user.id);
    const c = await db.stockCount.findUniqueOrThrow({ where: { id }, include: { location: true } });
    pushAfter({ view: "stock", perm: "stock.adjust", exceptUserId: user.id }, {
      title: "Stock count to approve", body: `${c.countNumber} for bin ${c.location.code} is waiting for a decision.`, url: BACK, tag: "approvals",
    });
  });
}

export async function decideSheet(formData: FormData) {
  const user = await requirePermission("stock.adjust");
  const approve = formData.get("decision") === "approve";
  return runAction(backOf(formData), approve ? "Count approved and stock adjusted." : "Count rejected. Stock is unchanged.", async () => {
    await decideCount({ id: String(formData.get("id")), approve, note: String(formData.get("note") || ""), userId: user.id });
  });
}
