"use server";

import type { ReturnSource } from "@prisma/client";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { DomainError, transferMany, transferStock, type BulkMove } from "@/server/services/inventory";
import { addBin, removeBin, removeRack, renameBin, renameRack, renameShelf } from "@/server/services/masters";
import { finishAssembly, leaveAssembly, sendForAssembly, undoFinish } from "@/server/services/assembly";
import { saveDayCount } from "@/server/services/consumables";
import { countAndStoreMany, receiveReturn, sendToFg } from "@/server/services/stores";
import { pushAfter } from "@/server/push";
import { RETURN_SOURCES } from "@/lib/stores";
import { count, nameOf, num as qtyText } from "@/server/names";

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
  return runAction(backOf(formData), `Moved ${qtyText(num(formData, "qty"))} of ${text(formData, "lotNumber")} from ${text(formData, "fromCode")} to ${text(formData, "toCode")}.`, async () => {
    await transferStock({ lotNumber: text(formData, "lotNumber"), fromCode: text(formData, "fromCode"), toCode: text(formData, "toCode"), qty: num(formData, "qty"), userId: user.id });
  });
}

/** The bulk move board: every move it queued, as one JSON `payload`, saved all or nothing. */
export async function bulkTransfer(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  let moves: BulkMove[] = [];
  try {
    const raw = JSON.parse(text(formData, "payload") || "[]") as unknown;
    if (Array.isArray(raw)) moves = raw.map((m) => ({ lotNumber: String(m?.lotNumber ?? ""), fromCode: String(m?.fromCode ?? ""), toCode: String(m?.toCode ?? ""), qty: Number(m?.qty) }));
  } catch { /* an empty list is refused below */ }
  return runAction(backOf(formData), `${moves.length} move${moves.length === 1 ? "" : "s"} done.`, async () => {
    await transferMany(moves, user.id);
  });
}

/**
 * Count & label several staged lots at once. Each posts as a repeated `lotNumber` with `counted_<lot>`, `pack_<lot>`, `bin_<lot>` and
 * for a count that differs `reason_<lot>` and `confirm_<lot>`: the person counting says why and confirms the stock should change. All are stored or none; the labels of what was stored open next, one per pack.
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
      if (reason && formData.get(`confirm_${lot}`) === null) throw new DomainError(`Tick that your count of ${lot} is right, or correct it.`, [`confirm_${lot}`]);
      return {
        lotNumber: lot, countedQty: num(formData, `counted_${lot}`), toCode: text(formData, `bin_${lot}`), userId: user.id,
        packSize: Number.isFinite(pack) ? pack : undefined, reason: reason === "Other…" ? text(formData, `reasonNote_${lot}`) : reason || undefined,
      };
    });
    const done = await countAndStoreMany(inputs);
    const stored = done.filter((r) => r.stored), changed = done.filter((r) => r.difference !== 0);
    labels = stored.flatMap((r) => (r.packs.length ? r.packs : [r.lotNumber]));
    msg = [
      stored.length && `${stored.length} lot${stored.length === 1 ? "" : "s"} put away; ${labels.length} label${labels.length === 1 ? "" : "s"} to print.`,
      changed.length && `Stock changed to your count: ${changed.map((r) => `${r.lotNumber} ${r.difference > 0 ? "+" : ""}${r.difference}`).join(", ")}.`,
    ].filter(Boolean).join(" ");
  });
}

export async function receiveReturnAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  const source = text(formData, "source");
  const what = await nameOf.item(text(formData, "itemId"));
  return runAction(backOf(formData), `Return of ${qtyText(num(formData, "qty"))} ${what} is in staging. Count and store it from there.`, async () => {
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
  return runAction(backOf(formData), `Moved ${qtyText(num(formData, "qty"))} to the FG store, bin ${text(formData, "toCode")}.`, async () => {
    await sendToFg({ lotNumbers: formData.getAll("lotNumber").map(String), fromCode: text(formData, "fromCode"), toCode: text(formData, "toCode"), qty: num(formData, "qty"), userId: user.id });
  });
}

export async function sendForAssemblyAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  return runAction(backOf(formData), `Sent ${qtyText(num(formData, "qty"))} of ${text(formData, "lotLabel") || text(formData, "lotNumber")} for assembly. Press Assembly finished when they are assembled, and QA checks them.`, async () => {
    await sendForAssembly({ lotNumbers: formData.getAll("lotNumber").map(String), fromCode: text(formData, "fromCode"), qty: num(formData, "qty"), note: text(formData, "note"), userId: user.id });
  });
}

/** The parts are assembled (all, or as many as typed): they go to QA's Final QC list. */
export async function assemblyFinishedAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  const lot = text(formData, "lotLabel");
  let done = 0;
  return runAction(backOf(formData), () => `${qtyText(done)} of ${lot} assembled. QA checks them next.`, async () => {
    done = await finishAssembly({ lotNumbers: formData.getAll("lotNumber").map(String), qty: num(formData, "qty"), userId: user.id });
    pushAfter({ view: "quality", perm: "pdi.release", exceptUserId: user.id }, { title: "Assembled parts to check", body: `${qtyText(done)} of ${lot} are assembled and wait for Final QC.`, url: "/quality?tab=finalqc", tag: "assembly" });
  });
}
export async function assemblyNotFinishedAction(formData: FormData) {
  await requirePermission("stock.transfer");
  return runAction(backOf(formData), `${text(formData, "lotLabel")} is being assembled again.`, async () => { await undoFinish(formData.getAll("lotNumber").map(String)); });
}

/** From assembly: back to WIP (sent by mistake, or kept in WIP once QA passed it), or to FG once QA passed it. */
export async function backToWipAction(formData: FormData) {
  const user = await requirePermission("stock.transfer");
  let to = "";
  return runAction(backOf(formData), () => `${text(formData, "lotLabel") || text(formData, "lotNumber")}: ${to}.`, async () => {
    const lotNumbers = formData.getAll("lotNumber").map(String);
    // A passed lot is shared out: `fgQty` to an FG bin, `wipQty` put away in WIP.
    const split = formData.has("fgQty")
      ? [{ code: text(formData, "fgCode"), qty: Number(formData.get("fgQty") || 0) }, { code: text(formData, "wipCode"), qty: Number(formData.get("wipQty") || 0) }]
      : undefined;
    if (split && split.every((m) => !(m.qty > 0))) throw new DomainError("Enter how many parts go to FG and how many stay in WIP.", ["fgQty", "wipQty"]);
    to = await leaveAssembly({ lotNumbers, to: split, toCode: text(formData, "toCode") || undefined, userId: user.id });
  });
}

export async function dayCountAction(formData: FormData) {
  const user = await requirePermission("stock.count");
  const counted = formData.getAll("item").filter((id) => text(formData, `count_${String(id)}`) !== "").length;
  return runAction("/stock?store=consumables&view=count", `Count of ${count(counted, "item")} saved. Anything missing was taken as used.`, async () => {
    const lines = formData.getAll("item").map(String).filter((id) => text(formData, `count_${id}`) !== "");
    await saveDayCount(lines.map((itemId) => ({ itemId, counted: num(formData, `count_${itemId}`), seen: num(formData, `seen_${itemId}`) })), user.id);
  });
}

// ───────── Store layout (bins.manage) ─────────

const RELABEL = " Labels already printed for the renamed bins are out of date: print new ones.";

/** Adds a shelf/bin to an existing rack, or starts a new rack (in the store whose tab it was added from) with its first bin. */
export async function addBinAction(formData: FormData) {
  await requirePermission("bins.manage");
  let made = "";
  return runAction(backOf(formData), () => `Bin ${made} added. Print its label from Print bin labels.`, async () => {
    made = (await addBin({ rack: formData.get("rack"), shelf: formData.get("shelf"), bin: formData.get("bin"), store: formData.get("store") })).code;
  });
}

export async function removeBinAction(formData: FormData) {
  await requirePermission("bins.manage");
  const bin = await nameOf.bin(text(formData, "id"));
  return runAction(backOf(formData), `Bin ${bin} removed.`, async () => { await removeBin(text(formData, "id")); });
}

export async function removeRackAction(formData: FormData) {
  await requirePermission("bins.manage");
  const rack = text(formData, "rack");
  return runAction(backOf(formData), `Rack ${rack} removed.`, async () => { await removeRack(rack); });
}

export async function renameBinAction(formData: FormData) {
  await requirePermission("bins.manage");
  const was = await nameOf.bin(text(formData, "id"));
  return runAction(backOf(formData), `Bin ${was} renamed.` + RELABEL, async () => { await renameBin(text(formData, "id"), text(formData, "to")); });
}

export async function renameShelfAction(formData: FormData) {
  await requirePermission("bins.manage");
  return runAction(backOf(formData), `Shelf ${text(formData, "shelf")} of rack ${text(formData, "rack")} renamed to ${text(formData, "to")}.` + RELABEL, async () => { await renameShelf(text(formData, "rack"), text(formData, "shelf"), text(formData, "to")); });
}

export async function renameRackAction(formData: FormData) {
  await requirePermission("bins.manage");
  return runAction(backOf(formData), `Rack ${text(formData, "rack")} renamed to ${text(formData, "to")}.` + RELABEL, async () => { await renameRack(text(formData, "rack"), text(formData, "to")); });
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
