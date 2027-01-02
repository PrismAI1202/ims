"use server";

import { requireAnyPermission, requirePermission, runAction } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { count } from "@/server/names";
import { pushAfter } from "@/server/push";
import { DomainError } from "@/server/services/inventory";
import { presetFor } from "@/server/services/qc-presets";
import { addLot, cancelArrival, checkAtDock, dropLine, markReturnSent, qtyText, receiveDelivery, recordArrival, updateArrival } from "@/server/services/receiving";
import { uploadFrom } from "@/server/upload-form";
import { readPresetAnswers } from "@/lib/qc-presets";
import { standardIqc, type IqcDecision } from "@/lib/receive";

// Receive goods: the truck's arrival (whoever is at the dock: the store or QA), QA's check of each lot, and the store's GRN. Checks of lots
// already in staging, and sending rejected lots back from there, are in quality/actions.ts.

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => (text(f, k) === "" ? undefined : Number(text(f, k)));
const atDoor = () => requireAnyPermission("grn.create", "qc.inspect");

/** A file from the form, with its field named when it can't be taken. */
async function file(f: FormData, field: string) {
  try { return await uploadFrom(f, field); } catch (e) { throw e instanceof DomainError ? new DomainError(e.message, [field]) : new DomainError("The file could not be saved.", [field]); }
}
const papers = async (f: FormData) => ({
  vehicleNumber: text(f, "vehicleNumber"), invoiceNumber: text(f, "invoiceNumber"), dcNumber: text(f, "dcNumber"), coaUrl: (await file(f, "coaFile")) ?? (text(f, "coaUrl") || undefined), paperUrl: await file(f, "paperFile"),
});

export async function arrive(f: FormData) {
  const user = await atDoor();
  let id = "", message = "";
  return runAction(() => `/receive/${id}`, () => message, async () => {
    const poId = text(f, "poId"), lines = f.getAll("line").map(String).map((l) => ({ poLineId: l, dcQty: num(f, `dc_${l}`) }));
    const gate = await recordArrival({ ...(await papers(f)), poId, lines, userId: user.id });
    id = gate.id;
    message = `${gate.vehicleNumber} is at the dock as ${gate.entryNumber}. QA checks it next.`;
    const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, select: { poNumber: true, supplier: { select: { name: true } } } });
    pushAfter({ view: "grn", perm: "qc.inspect", exceptUserId: user.id }, { title: "Goods to check at the dock", body: `${po.supplier.name}, ${po.poNumber}: ${count(lines.length, "item")} on ${gate.vehicleNumber}`, url: `/receive/${id}`, tag: "qc" });
  }, "/receive/new");
}

export async function savePapers(f: FormData) {
  await atDoor();
  const id = text(f, "gate");
  return runAction(`/receive/${id}?step=arrival`, "Arrival details saved.", async () => { await updateArrival(id, await papers(f)); });
}

export async function cancelDelivery(f: FormData) {
  const user = await atDoor();
  let message = "";
  return runAction("/receive", () => message, async () => { message = `Delivery ${(await cancelArrival(text(f, "gate"), text(f, "reason"), user.id)).entryNumber} cancelled. Nothing was added to stock.`; });
}

export async function anotherLot(f: FormData) {
  await requirePermission("qc.inspect");
  let to = "/receive";
  return runAction(() => to, "Another lot of this item added. Check it on its own.", async () => { const l = await addLot(text(f, "line")); to = `/receive/${l.gateEntryId}?item=${l.id}`; }, to);
}

export async function notOnTruck(f: FormData) {
  await atDoor();
  let to = "/receive";
  return runAction(() => to, () => `${text(f, "code")} taken off this delivery. The PO still waits for it.`, async () => { to = `/receive/${(await dropLine(text(f, "line"))).id}`; }, to);
}

/** QA's answer for one lot: the checks of its preset in Materials, else the standard ones. */
export async function checkLot(f: FormData) {
  const user = await requirePermission("qc.inspect");
  let to = "/receive", message = "";
  return runAction(() => to, () => message, async () => {
    const line = await db.gateLine.findUnique({ where: { id: text(f, "line") }, include: { poLine: { include: { item: true } } } });
    if (!line) throw new DomainError("This item is no longer on the delivery. Refresh the page.");
    const decision = text(f, "decision") as IqcDecision, { item } = line.poLine, preset = await presetFor(item.id, "IQC");
    if (!["APPROVED", "DEVIATED", "REJECTED"].includes(decision)) throw new DomainError("Choose a decision.");
    if (text(f, "preset") !== (preset ? `${preset.id}:${preset.version}` : "")) throw new DomainError("The QC preset of this item was changed while you were checking. Refresh the page to get the new checks.");
    const asked = preset?.checks ?? standardIqc(item.category), checks = readPresetAnswers(asked, (k) => f.get(k));
    if (!checks) throw new DomainError("Answer every check.");
    for (const a of checks) {
      if (a.ok || !asked.find((c) => c.key === a.key)?.photo) continue;
      a.photo = await file(f, `photo_${a.key}`);
      if (!a.photo) throw new DomainError(`Add a photo of what is wrong: ${a.label}.`, [`photo_${a.key}`]);
    }
    const r = await checkAtDock({
      gateLineId: line.id, countedQty: num(f, "countedQty") ?? 0, supplierLotNo: text(f, "supplierLotNo"), make: text(f, "make"), packs: num(f, "packs"), decision, failedQty: num(f, "failedQty"), remarks: text(f, "remarks"),
      coaUrl: (await file(f, "coaFile")) ?? (text(f, "coaUrl") || undefined), checks, preset, userId: user.id,
    });
    to = r.next ? `/receive/${r.gateId}?item=${r.next}` : `/receive/${r.gateId}`;
    message = `${r.code}: ${qtyText(r.accepted, r.uom)} accepted${r.rejected > 0 ? `, ${qtyText(r.rejected, r.uom)} rejected` : ""}. ${r.left ? `${count(r.left, "item")} left to check.` : "IQC is done: the store raises the GRN."}`;
    if (!r.left) pushAfter({ view: "grn", perm: "grn.create", exceptUserId: user.id }, { title: "IQC done, raise the GRN", body: `${r.entryNumber} is checked and waits at the dock.`, url: `/receive/${r.gateId}`, tag: "grn" });
  }, to);
}

export async function generateGrn(f: FormData) {
  const user = await requirePermission("grn.create"), gateId = text(f, "gate");
  let message = "";
  return runAction(`/receive/${gateId}`, () => message, async () => {
    const r = await receiveDelivery({ gateId, holdLines: f.getAll("hold").map(String).filter(Boolean), overReason: text(f, "overReason"), closeShort: text(f, "closeShort") === "1", userId: user.id });
    message = [r.grnNumber ? `${r.grnNumber} raised: ${count(r.lots.length, "lot")} in staging, to count, label and put away.` : "Nothing was accepted, so there is no GRN.", r.returns.length && `${count(r.returns.length, "return")} made, with the debit note.`].filter(Boolean).join(" ");
    if (r.lots.length) pushAfter({ view: "stock", perm: "stock.transfer", exceptUserId: user.id }, { title: "Lots to count and store", body: `${r.grnNumber}: ${count(r.lots.length, "lot")} in staging, passed by QA.`, url: `/receive/${gateId}`, tag: "putaway" });
    if (!can(user, "rtv.manage") && r.returns.length) pushAfter({ view: "grn", perm: "rtv.manage", exceptUserId: user.id }, { title: "Rejected goods", body: `${r.entryNumber}: ${count(r.returns.length, "return")} to the supplier.`, url: "/receive?tab=returns", tag: "rtv" });
  });
}

export async function sentBack(f: FormData) {
  const user = await requirePermission("rtv.manage");
  let message = "";
  return runAction("/receive?tab=returns", () => message, async () => { const r = await markReturnSent(text(f, "id"), user.id); message = `${r.rtvNumber} has left for ${r.supplier.name}.`; });
}
