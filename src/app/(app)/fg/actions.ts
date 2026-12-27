"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { moveBox, packForOrders, takeStockBoxes } from "@/server/services/fg";
import { recordReturnable } from "@/server/services/dispatch";
import { href } from "@/lib/url";
import { nameOf, num } from "@/server/names";

// Finished goods: packing and choosing a box's PO need fg.pack, the crate ledger needs crates.manage. Each action re-checks its own.

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const boxes = (n: number) => `${n} box${n === 1 ? "" : "es"}`;

/** Packs loose parts for one or more PO deliveries, or for stock: each lot row says which delivery its boxes are for. The page it returns to offers the labels. */
export async function pack(formData: FormData) {
  const user = await requirePermission("fg.pack");
  let codes: string[] = [], packing = "", deliveries = 0;
  return runAction(() => href("/fg", { view: "pack", print: codes.join(",") }), () => `${boxes(codes.length)} packed${deliveries > 1 ? ` for ${deliveries} deliveries` : ""}.${packing}`, async () => {
    const bins = formData.getAll("bin").map(String), full = formData.getAll("boxes").map(Number), part = formData.getAll("partBox").map(Number);
    const order = formData.getAll("demandLineId").map(String), packs = new Map<string, { lotNumber: string; binCode: string; boxes: number; partBox: number }[]>();
    formData.getAll("lot").forEach((lot, i) => packs.set(order[i] ?? "", [...(packs.get(order[i] ?? "") ?? []), { lotNumber: String(lot), binCode: bins[i], boxes: full[i], partBox: part[i] }]));
    const { boxes: made, packing: p } = await packForOrders({
      customerId: text(formData, "customerId") || undefined, qtyPerBox: Number(formData.get("qtyPerBox")), userId: user.id,
      packs: [...packs].map(([demandLineId, lots]) => ({ demandLineId: demandLineId || null, lots })),
    });
    codes = made.map((b) => b.boxCode);
    deliveries = new Set(made.flatMap((b) => b.demandLineId ?? [])).size;
    if (p.used.length) packing = ` Packing used: ${p.used.map((u) => `${num(u.qty)} ${u.code}`).join(", ")}.`;
    if (p.short.length) packing += ` The packing stock was short by ${p.short.map((s) => `${num(s.short)} ${s.code}`).join(", ")}. Ask the store to count it.`;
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
  return runAction("/fg?tab=crates", `${num(Number(formData.get("qty")))} ${await nameOf.item(formData.get("itemId"))} ${move === "RETURNED" ? "recorded as returned" : "recorded as with the customer"}.`, async () => {
    await recordReturnable({
      customerId: String(formData.get("customerId")), itemId: String(formData.get("itemId")), move,
      qty: Number(formData.get("qty")), note: String(formData.get("note") || "") || undefined, userId: user.id,
      binCode: String(formData.get("binCode") || "") || undefined,
    });
  });
}
