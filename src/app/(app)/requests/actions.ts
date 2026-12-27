"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { askExtra, askForJob, askForJobs, cancelRequest } from "@/server/services/job-materials";
import { returnMaterial } from "@/server/services/returns";
import { pushAfter } from "@/server/push";

// Production's side of the flow: ask the store for material (request.create) and give back what is left (material.return). The store
// issues the slips on the Issue desk (issue-desk/actions.ts). Each action re-checks its own permission.
const BACK = "/requests";
/** A job's request can be made from the Production plan too; it goes back there. */
const backTo = (f: FormData) => { const s = String(f.get("from") ?? ""); return /^\/(production|requests)(\?|$)/.test(s) ? s : BACK; };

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
  pushAfter({ view: "requests", perm: "stock.issue", exceptUserId: userId }, { title: "Material requested", body: count > 1 ? `${count} requests are waiting to be issued.` : `${number} is waiting to be issued.`, url: "/issue-desk", tag: "issue" });

/** Sends a planned job's materials to the store, with the quantities as the lead left them. */
export async function askStore(formData: FormData) {
  const user = await requirePermission("request.create");
  let number = "";
  return runAction(backTo(formData), () => `${number} sent to the store.`, async () => {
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
  return runAction(backTo(formData), "Request cancelled.", () => cancelRequest(String(formData.get("id"))));
}

export async function giveBack(formData: FormData) {
  const user = await requirePermission("material.return");
  return runAction(BACK, "Material returned to stores.", async () => {
    await returnMaterial({
      lotNumber: String(formData.get("lot") || ""), locationCode: String(formData.get("bin") || ""),
      qty: Number(formData.get("qty") || 0), note: String(formData.get("note") || ""), slip: String(formData.get("slip") || "") || undefined, userId: user.id,
    });
  });
}
