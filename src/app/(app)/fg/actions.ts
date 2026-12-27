"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { moveBox, packLots, takeStockBoxes } from "@/server/services/fg";
import { recordReturnable } from "@/server/services/dispatch";
import { href } from "@/lib/url";

// Finished goods: packing and choosing a box's PO need fg.pack, the crate ledger needs crates.manage. Each action re-checks its own.

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const boxes = (n: number) => `${n} box${n === 1 ? "" : "es"}`;

/** Packs loose parts for a PO, or for stock. The page it returns to offers the labels. */
export async function pack(formData: FormData) {
  const user = await requirePermission("fg.pack");
  let codes: string[] = [];
  return runAction(() => href("/fg", { view: "pack", print: codes.join(",") }), () => `${boxes(codes.length)} packed.`, async () => {
    const bins = formData.getAll("bin").map(String), full = formData.getAll("boxes").map(Number), part = formData.getAll("partBox").map(Number);
    const made = await packLots({
      demandLineId: text(formData, "demandLineId") || null, customerId: text(formData, "customerId") || undefined, qtyPerBox: Number(formData.get("qtyPerBox")), userId: user.id,
      lots: formData.getAll("lot").map((lot, i) => ({ lotNumber: String(lot), binCode: bins[i], boxes: full[i], partBox: part[i] })),
    });
    codes = made.map((b) => b.boxCode);
  }, "/fg");
}

/** Boxes packed for stock go to a PO. */
export async function giveStock(formData: FormData) {
  await requirePermission("fg.pack");
  let n = 0;
  return runAction("/fg?view=pack", () => `${boxes(n)} from stock now for this PO.`, async () => {
    n = await takeStockBoxes({ demandLineId: text(formData, "demandLineId"), fgItemId: text(formData, "fgItemId"), count: Number(formData.get("count")) });
  });
}

export async function changeBoxPo(formData: FormData) {
  await requirePermission("fg.pack");
  const code = text(formData, "box"), demandLineId = text(formData, "demandLineId") || null;
  return runAction(href("/fg", { view: "boxes", box: code }), demandLineId ? `${code} moved to the PO.` : `${code} is now for stock.`, async () => { await moveBox({ boxCode: code, demandLineId }); }, "/fg");
}

export async function recordCrates(formData: FormData) {
  const user = await requirePermission("crates.manage");
  const move = String(formData.get("move")) === "ISSUED" ? "ISSUED" : "RETURNED";
  return runAction("/fg?tab=crates", move === "RETURNED" ? "Return recorded." : "Opening balance / issue recorded.", async () => {
    await recordReturnable({
      customerId: String(formData.get("customerId")), itemId: String(formData.get("itemId")), move,
      qty: Number(formData.get("qty")), note: String(formData.get("note") || "") || undefined, userId: user.id,
      binCode: String(formData.get("binCode") || "") || undefined,
    });
  });
}
