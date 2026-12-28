"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { askForAssembly, askForJob, askForJobs, cancelRequest, editRequest, type AskLine } from "@/server/services/job-materials";
import { returnMaterial } from "@/server/services/returns";
import { pushAfter } from "@/server/push";
import { nameOf, num } from "@/server/names";

// Production's side of the flow: ask the store for material (request.create) and give back what is left (material.return). The store
// issues the slips on the Issue desk (issue-desk/actions.ts). Each action re-checks its own permission.
const BACK = "/requests";
/** A job's request can be made from Scheduled Production too; it goes back there. */
const backTo = (f: FormData) => { const s = String(f.get("from") ?? ""); return /^\/(production|requests)(\?|$)/.test(s) ? s : BACK; };

const tellStore = (number: string, userId: string, count = 1) =>
  pushAfter({ view: "requests", perm: "stock.issue", exceptUserId: userId }, { title: "Material requested", body: count > 1 ? `${count} requests are waiting to be issued.` : `${number} is waiting to be issued.`, url: "/issue-desk", tag: "issue" });

/** The ticked materials of a slip: what, for which stage (NONE: not in the BOM), how much. */
function linesOf(f: FormData): AskLine[] {
  const stage = f.getAll("stage").map(String), qty = f.getAll("qty").map(Number);
  return f.getAll("itemId").map((id, i) => ({ itemId: String(id), stage: stage[i] === "MOULDING" || stage[i] === "ASSEMBLY" || stage[i] === "PACKING" ? stage[i] : null, qty: qty[i] }));
}

/** Sends one slip for a run to the store, with the materials and quantities as the lead left them. */
export async function askStore(formData: FormData) {
  const user = await requirePermission("request.create");
  let number = "";
  return runAction(backTo(formData), () => `${number} sent to the store.`, async () => {
    const req = await askForJob({
      planSlotId: String(formData.get("planSlotId")), seen: { requests: Number(formData.get("seenRequests")), jobQty: Number(formData.get("seenQty")) },
      lines: linesOf(formData), reason: String(formData.get("reason") ?? ""), userId: user.id,
    });
    number = req.requestNumber;
    tellStore(number, user.id);
  });
}

/** The parts lots at assembly still miss, on one slip. Back on Production, Assembly. */
export async function askForAssemblyParts(formData: FormData) {
  const user = await requirePermission("request.create");
  let number = "";
  return runAction("/production?view=assembly", () => `${number} sent to the store. Assembly can be finished once the parts are issued.`, async () => {
    number = (await askForAssembly({ lotNumbers: formData.getAll("lotNumber").map(String), userId: user.id })).requestNumber;
    tellStore(number, user.id);
  });
}

/** Changes a slip the store hasn't finished giving. */
export async function changeAsk(formData: FormData) {
  await requirePermission("request.create");
  let number = "";
  return runAction(backTo(formData), () => `${number} changed. The store sees the new quantities.`, async () => {
    number = (await editRequest({ id: String(formData.get("id")), lines: linesOf(formData), reason: String(formData.get("reason") ?? "") })).requestNumber;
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
  const what = await nameOf.request(formData.get("id"));
  return runAction(backTo(formData), `Request ${what} cancelled.`, () => cancelRequest(String(formData.get("id"))));
}

export async function giveBack(formData: FormData) {
  const user = await requirePermission("material.return");
  return runAction(BACK, `${num(Number(formData.get("qty") || 0))} of ${String(formData.get("lot") || "")} returned to the store.`, async () => {
    await returnMaterial({
      lotNumber: String(formData.get("lot") || ""), locationCode: String(formData.get("bin") || ""),
      qty: Number(formData.get("qty") || 0), note: String(formData.get("note") || ""), slip: String(formData.get("slip") || "") || undefined, userId: user.id,
    });
  });
}
