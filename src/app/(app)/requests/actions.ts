"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { DomainError, issueOnSlip, issueStock } from "@/server/services/inventory";
import { askExtra, askForJob, askForJobs, cancelRequest } from "@/server/services/job-materials";
import { STORES } from "@/lib/stores";
import { returnMaterial } from "@/server/services/returns";
import { pushAfter } from "@/server/push";

// Material requests are one flow with three owners: production raises (request.create), stores issue FIFO (stock.issue) and
// either side puts leftovers back (material.return). Each action re-checks its own permission.
const BACK = "/requests";
/** Back to the store tab the form was on. */
const backOf = (f: FormData) => {
  const store = STORES.find((s) => s.key === f.get("store"))?.key;
  return store ? `/requests?store=${store}` : BACK;
};

export async function raiseRequest(formData: FormData) {
  const user = await requirePermission("request.create");
  let number = "";
  return runAction(BACK, () => `Extra request ${number} sent to the store.`, async () => {
    const ids = formData.getAll("itemId").map(String), qty = formData.getAll("qty").map(Number);
    const req = await askExtra({
      planSlotId: String(formData.get("planSlotId") ?? ""), lines: ids.flatMap((itemId, i) => (itemId ? [{ itemId, qty: qty[i] }] : [])),
      reason: String(formData.get("reason") ?? ""), userId: user.id,
    });
    number = req.requestNumber;
    tellStore(number, user.id);
  });
}

const tellStore = (number: string, userId: string, count = 1) =>
  pushAfter({ view: "requests", perm: "stock.issue", exceptUserId: userId }, { title: "Material requested", body: count > 1 ? `${count} requests are waiting to be issued.` : `${number} is waiting to be issued.`, url: BACK, tag: "issue" });

/** Sends a planned job's materials to the store, with the quantities as the lead left them. */
export async function askStore(formData: FormData) {
  const user = await requirePermission("request.create");
  let number = "";
  return runAction(BACK, () => `${number} sent to the store.`, async () => {
    const ids = formData.getAll("itemId").map(String), qty = formData.getAll("qty").map(Number);
    const req = await askForJob({
      planSlotId: String(formData.get("planSlotId")), seen: { requests: Number(formData.get("seenRequests")), jobQty: Number(formData.get("seenQty")) },
      lines: ids.map((itemId, i) => ({ itemId, qty: qty[i] })), reason: String(formData.get("reason") ?? ""), userId: user.id,
    });
    number = req.requestNumber;
    tellStore(number, user.id);
  });
}

/** Sends what several planned jobs need, one request each. The server works the quantities out again. */
export async function askStoreForAll(formData: FormData) {
  const user = await requirePermission("request.create");
  let done = "";
  return runAction(BACK, () => done, async () => {
    const seenRequests = formData.getAll("seenRequests").map(Number), seenQty = formData.getAll("seenQty").map(Number);
    const sent = await askForJobs({ jobs: formData.getAll("planSlotId").map((id, i) => ({ planSlotId: String(id), seen: { requests: seenRequests[i], jobQty: seenQty[i] } })), userId: user.id });
    done = sent.length === 1 ? `${sent[0].requestNumber} sent to the store.` : `${sent.length} requests sent to the store, ${sent[0].requestNumber} to ${sent.at(-1)!.requestNumber}.`;
    tellStore(sent[0].requestNumber, user.id, sent.length);
  });
}

export async function cancelAsk(formData: FormData) {
  await requirePermission("request.create");
  return runAction(BACK, "Request cancelled.", () => cancelRequest(String(formData.get("id"))));
}

export async function issueLine(formData: FormData) {
  const user = await requirePermission("stock.issue");
  return runAction(BACK, "Issued to shop floor.", async () => {
    await issueStock({
      requestLineId: String(formData.get("requestLineId")),
      lotNumber: String(formData.get("lotNumber")).trim(),
      locationCode: String(formData.get("locationCode")).trim(),
      qty: Number(formData.get("qty")),
      fifoOverrideReason: String(formData.get("override") || "") || undefined,
      userId: user.id,
    });
  });
}

/**
 * Issues an MR slip: every line of the request the store filled in goes out together on one issue slip. Each line names its lot and
 * bin (FIFO first; another lot needs a reason) and may go up to whole sacks, the rest coming back as a return.
 */
export async function issueSlip(formData: FormData) {
  const user = await requirePermission("stock.issue");
  let slip = "";
  return runAction(backOf(formData), () => `Issued on slip ${slip}. Anything over the request (an opened sack) is expected back on it.`, async () => {
    const lines = formData.getAll("line").map(String).flatMap((id) => {
      const qty = String(formData.get(`qty_${id}`) ?? "").trim();
      if (qty === "" || Number(qty) === 0) return [];
      const [lotNumber, locationCode] = String(formData.get(`pick_${id}`) ?? "").split("|");
      if (!lotNumber || !locationCode) throw new DomainError("Choose the lot to issue for each line you fill in.", [`pick_${id}`]);
      return [{ requestLineId: id, lotNumber, locationCode, qty: Number(qty), fifoOverrideReason: String(formData.get(`override_${id}`) ?? "").trim() || undefined, userId: user.id }];
    });
    if (lines.length === 0) throw new DomainError("Enter a quantity on at least one line.");
    if (lines.some((l) => !Number.isFinite(l.qty))) throw new DomainError("A quantity isn't a number.");
    slip = (await issueOnSlip(lines)).slipNumber;
  });
}

export async function giveBack(formData: FormData) {
  const user = await requirePermission("material.return");
  return runAction(backOf(formData), "Material returned to stores.", async () => {
    await returnMaterial({
      lotNumber: String(formData.get("lot") || ""), locationCode: String(formData.get("bin") || ""),
      qty: Number(formData.get("qty") || 0), note: String(formData.get("note") || ""), slip: String(formData.get("slip") || "") || undefined, userId: user.id,
    });
  });
}
