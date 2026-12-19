"use server";

import type { ReturnSource } from "@prisma/client";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { DomainError, transferStock } from "@/server/services/inventory";
import { addBin, removeBin, removeRack, renameBin, renameRack, renameShelf } from "@/server/services/masters";
import { backToWip, sendForAssembly } from "@/server/services/assembly";
import { saveDayCount } from "@/server/services/consumables";
import { countAndStore, countAndStoreMany, receiveReturn, sendToFg } from "@/server/services/stores";
import { pushAfter } from "@/server/push";
import { RETURN_SOURCES } from "@/lib/stores";

// Stores page actions. Each re-checks its own permission and comes back to the store and section it was sent from (`back`).

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
/** Where to come back to: the posted Stores address, never anywhere else. */
const backOf = (f: FormData, fallback = "/stock") => {
  const b = text(f, "back");
  return b.startsWith("/stock") ? b : fallback;
};
const num = (f: FormData, k: string) => (text(f, k) === "" ? NaN : Number(text(f, k)));

export async function transfer(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  return runAction(backOf(formData), "Stock moved.", async () => {
    await transferStock({ lotNumber: text(formData, "lotNumber"), fromCode: text(formData, "fromCode"), toCode: text(formData, "toCode"), qty: num(formData, "qty"), userId: user.id });
  });
}

export async function countAndStoreAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  let msg = "";
  return runAction(backOf(formData), () => msg, async () => {
    const lotNumber = text(formData, "lotNumber");
    const r = await countAndStore({ lotNumber, countedQty: num(formData, "countedQty"), toCode: text(formData, "toCode"), userId: user.id });
    if (r.stored) {
      msg = `${lotNumber} counted and stored in ${text(formData, "toCode")}. Print its label from the bin if the tag is missing.`;
    } else {
      msg = `${lotNumber}: you counted ${Math.abs(r.difference).toLocaleString()} ${r.difference < 0 ? "fewer" : "more"} than the system. The difference has gone for approval; store it once that is decided.`;
      pushAfter({ view: "stock", perm: "stock.adjust", exceptUserId: user.id }, {
        title: "Stock count to approve", body: `${lotNumber}: counted ${r.difference > 0 ? "+" : ""}${r.difference} in staging.`, url: "/stock?view=bins#counts", tag: "approvals",
      });
    }
  });
}

/**
 * Count & label several staged lots at once. Each posts as a repeated `lotNumber` with `counted_<lot>`, `pack_<lot>`, `bin_<lot>` and
 * `reason_<lot>` (why the count differs). All are stored or none; the labels of what was stored open next, one per pack.
 */
export async function countAndLabelAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  const back = backOf(formData);
  let labels: string[] = [];
  let msg = "";
  return runAction(() => (labels.length ? `/stock/labels?lots=${labels.map(encodeURIComponent).join(",")}&back=${encodeURIComponent(back)}` : back), () => msg, async () => {
    const lots = formData.getAll("lotNumber").map(String).filter(Boolean);
    const inputs = lots.map((lot) => {
      const pack = num(formData, `pack_${lot}`);
      const reason = text(formData, `reason_${lot}`);
      return {
        lotNumber: lot, countedQty: num(formData, `counted_${lot}`), toCode: text(formData, `bin_${lot}`), userId: user.id,
        packSize: Number.isFinite(pack) ? pack : undefined, reason: reason === "Other…" ? text(formData, `reasonNote_${lot}`) : reason || undefined,
      };
    });
    const done = await countAndStoreMany(inputs);
    const stored = done.filter((r) => r.stored), held = done.filter((r) => !r.stored);
    labels = stored.flatMap((r) => (r.packs.length ? r.packs : [r.lotNumber]));
    msg = [
      stored.length && `${stored.length} lot${stored.length === 1 ? "" : "s"} put away; ${labels.length} label${labels.length === 1 ? "" : "s"} to print.`,
      held.length && `${held.map((r) => r.lotNumber).join(", ")} counted differently and went for approval; ${held.length === 1 ? "it waits" : "they wait"} in staging.`,
    ].filter(Boolean).join(" ");
    if (held.length) {
      pushAfter({ view: "stock", perm: "stock.adjust", exceptUserId: user.id }, {
        title: "Stock count to approve", body: held.map((r) => `${r.lotNumber}: ${r.difference > 0 ? "+" : ""}${r.difference}`).join(", "), url: "/stock?view=bins#counts", tag: "approvals",
      });
    }
  });
}

export async function receiveReturnAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  const source = text(formData, "source");
  return runAction(backOf(formData), "Return received into staging. Count and store it from Staging.", async () => {
    if (!RETURN_SOURCES.some((r) => r.key === source)) throw new DomainError("Say where it came back from.", ["source"]);
    await receiveReturn({
      itemId: text(formData, "itemId"), qty: num(formData, "qty"), source: source as ReturnSource, reason: text(formData, "reason"),
      reportRef: text(formData, "reportRef") || undefined, podRef: text(formData, "podRef") || undefined,
      returnForId: text(formData, "returnForId") || undefined, userId: user.id,
    });
  });
}

export async function sendToFgAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  return runAction(backOf(formData), `Moved to the FG store (${text(formData, "toCode")}).`, async () => {
    await sendToFg({ lotNumber: text(formData, "lotNumber"), fromCode: text(formData, "fromCode"), toCode: text(formData, "toCode"), qty: num(formData, "qty"), userId: user.id });
  });
}

export async function sendForAssemblyAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  return runAction(backOf(formData), "Sent for assembly. QA checks the parts when they are assembled.", async () => {
    await sendForAssembly({ lotNumber: text(formData, "lotNumber"), fromCode: text(formData, "fromCode"), qty: num(formData, "qty"), note: text(formData, "note"), userId: user.id });
    pushAfter({ view: "quality", perm: "pdi.release", exceptUserId: user.id }, { title: "Parts sent for assembly", body: `${num(formData, "qty")} of ${text(formData, "lotNumber")}. Check them once they are assembled.`, url: "/quality?tab=pdi#assembly", tag: "assembly" });
  });
}

/** Parts sent to assembly by mistake. */
export async function backToWipAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  return runAction(backOf(formData), "Back in the WIP store.", async () => { await backToWip({ lotNumber: text(formData, "lotNumber"), userId: user.id }); });
}

export async function dayCountAction(formData: FormData) {
  const user = await requirePermission("stock.count");
  return runAction("/stock?store=consumables&view=count", "Count saved. Anything missing was taken as used.", async () => {
    const lines = formData.getAll("item").map(String).filter((id) => text(formData, `count_${id}`) !== "");
    await saveDayCount(lines.map((itemId) => ({ itemId, counted: num(formData, `count_${itemId}`), seen: num(formData, `seen_${itemId}`) })), user.id);
  });
}

// ───────── Store layout (bins.manage) ─────────

const RELABEL = " Labels already printed for the renamed bins are out of date: print new ones.";

/** Adds a shelf/bin to an existing rack, or starts a new rack (in the store whose tab it was added from) with its first bin. */
export async function addBinAction(formData: FormData) {
  await requirePermission("bins.manage");
  return runAction(backOf(formData), "Bin added. Print its label from Print bin labels.", async () => {
    await addBin({ rack: formData.get("rack"), shelf: formData.get("shelf"), bin: formData.get("bin"), store: formData.get("store") });
  });
}

export async function removeBinAction(formData: FormData) {
  await requirePermission("bins.manage");
  return runAction(backOf(formData), "Bin removed.", async () => { await removeBin(text(formData, "id")); });
}

export async function removeRackAction(formData: FormData) {
  await requirePermission("bins.manage");
  const rack = text(formData, "rack");
  return runAction(backOf(formData), `Rack ${rack} removed.`, async () => { await removeRack(rack); });
}

export async function renameBinAction(formData: FormData) {
  await requirePermission("bins.manage");
  return runAction(backOf(formData), "Bin renamed." + RELABEL, async () => { await renameBin(text(formData, "id"), text(formData, "to")); });
}

export async function renameShelfAction(formData: FormData) {
  await requirePermission("bins.manage");
  return runAction(backOf(formData), "Shelf renamed." + RELABEL, async () => { await renameShelf(text(formData, "rack"), text(formData, "shelf"), text(formData, "to")); });
}

export async function renameRackAction(formData: FormData) {
  await requirePermission("bins.manage");
  return runAction(backOf(formData), "Rack renamed." + RELABEL, async () => { await renameRack(text(formData, "rack"), text(formData, "to")); });
}

/** Tells the planner (Materials to buy) that a part or material will run short, from a Stores or Home stock row. Nothing changes in stock. */
export async function flagToPlanner(formData: FormData) {
  const user = await requireView("stock");
  const code = text(formData, "code");
  const what = text(formData, "what");
  const back = text(formData, "back");
  return runAction(back.startsWith("/") && !back.startsWith("//") ? back : "/stock", `Flagged ${code} to the planner.`, async () => {
    if (!code) throw new DomainError("Nothing to flag.");
    pushAfter({ view: "mrp", perm: "mrp.plan", exceptUserId: user.id }, {
      title: `Short: ${code}`, body: `${user.name ?? "Stores"}: ${what || `${code} will run short.`}`, url: "/mrp", tag: `short-${code}`,
    });
  });
}
