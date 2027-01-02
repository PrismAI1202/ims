"use server";

import { checkAssembly } from "@/server/services/assembly";
import { requirePermission, runAction } from "@/server/auth/guard";
import { DomainError, recordQc } from "@/server/services/inventory";
import { saveUpload } from "@/server/services/storage";
import { STUCK_PARTS } from "@/lib/bop-recovery";
import { splitPressRejects } from "@/server/services/scrap";
import { type BoxDecision, decideFirstQc, decidePdiCheck, returnRejectedLot, scrapRejectedLot } from "@/server/services/quality";
import { reopenQc } from "@/server/services/qc-edit";
import { readyFromLot } from "@/server/services/fg-view";
import { decidePdir } from "@/server/services/pdir";
import { db } from "@/server/db";
import { uploadFrom } from "@/server/upload-form";
import { presetFor, type ActivePreset } from "@/server/services/qc-presets";
import { readAnswers, type CheckAnswer } from "@/lib/qc-checks";
import { readPresetAnswers, type PresetStage } from "@/lib/qc-presets";
import { PDIR_CHECKS } from "@/lib/pdir";
import { returnToVendor } from "@/server/services/rtv";
import { pushAfter } from "@/server/push";
import { receiveHref } from "@/lib/receive";
import { checkHref, QUALITY_TAB_LABEL, qualityHref, returnTo, tabOfStage, TAB_STAGE, type CheckTab } from "@/lib/quality-tabs";

// The checks' actions: Quality's tabs, and IQC of lots in staging under Receive goods (what is still at the dock is in receive/actions.ts).
// Each re-checks the permission for its own check, because the page-level one only says the user may open the hub: a role with only PDI must not be able to post an IQC decision.

const num = (v: FormDataEntryValue | null) => (v === null || v === "" ? undefined : Number(v));
const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const n = (x: number) => x.toLocaleString("en-IN");
const went = (regrind: number, scrap: number) =>
  regrind + scrap > 0 && `${n(regrind + scrap)} failed: ${[regrind > 0 && `${n(regrind)} to regrind`, scrap > 0 && `${n(scrap)} to scrap`].filter(Boolean).join(", ")}.`;

const dev = (deviated: number) => (deviated > 0 ? `, ${n(deviated)} of them on deviation,` : "");

const tellStore = (userId: string, lotNumber: string, store: "rm" | "wip") =>
  pushAfter({ view: "stock", perm: "stock.transfer", exceptUserId: userId }, { title: "Lot to count and store", body: `${lotNumber} passed QC and is in staging.`, url: `/stock?store=${store}&view=staging`, tag: "putaway" });

const tellReturn = (userId: string, lotNumber: string) =>
  pushAfter({ view: "grn", perm: "rtv.manage", exceptUserId: userId }, { title: "Lot to send back", body: `${lotNumber} failed IQC. Return it to the supplier.`, url: checkHref("inward", lotNumber), tag: "rtv" });

/** The check as posted by the rows of parts-check.tsx: failed parts for regrind and for scrap, and those accepted with deviation. */
function partsOf(f: FormData) {
  const of = (name: string) => {
    const v = Number(f.get(name) || 0);
    if (!Number.isInteger(v) || v < 0) throw new DomainError("Enter parts as whole numbers.", [name]);
    return v;
  };
  // Bought-out parts taken out before regrind: how many came out good, how many couldn't come out, and the parts those are in.
  const each = (start: string) => Object.fromEntries([...f.entries()].flatMap(([k, v]) => (k.startsWith(start) && String(v).trim() !== "" ? [[k.slice(start.length), Number(v)] as const] : [])));
  const good = each("bopGood_");
  return { regrind: of("regrindLoose"), scrap: of("scrapLoose"), deviated: of("deviated"), deviationNote: text(f, "deviationNote"), reason: text(f, "reason"), bopsOut: Object.keys(good).length ? good : undefined, stuck: { items: each("bopStuck_"), parts: Number(f.get(STUCK_PARTS) || 0) } };
}

/** The checklist as answered: the item's QC preset for this check, else the standard list. Nothing is saved until every check is answered. */
async function answersOf(f: FormData, stage: PresetStage, lot: { id: string } | { lotNumber: string }): Promise<{ checks: CheckAnswer[] | undefined; preset: ActivePreset | null }> {
  const row = await db.lot.findUnique({ where: lot, select: { itemId: true } });
  if (!row) throw new DomainError("This lot no longer exists. Refresh the page.");
  const preset = await presetFor(row.itemId, stage);
  if (text(f, "preset") !== (preset ? `${preset.id}:${preset.version}` : "")) throw new DomainError("The QC preset of this item was changed while you were checking. Refresh the page to get the new checks.");
  if (!preset) {
    if (stage === "IQC" || stage === "PDI") return { checks: undefined, preset };
    const answers = readAnswers(stage, (k) => f.get(k));
    if (!answers) throw new DomainError("Tick or cross every check.");
    return { checks: answers, preset };
  }
  const answers = readPresetAnswers(preset.checks, (k) => f.get(k));
  if (!answers) throw new DomainError("Answer every check.");
  for (const a of answers) {
    if (a.ok || !preset.checks.find((c) => c.key === a.key)?.photo) continue;
    try { a.photo = await uploadFrom(f, `photo_${a.key}`); } catch (e) { throw e instanceof DomainError ? new DomainError(e.message, [`photo_${a.key}`]) : new DomainError("The photo could not be saved.", [`photo_${a.key}`]); }
    if (!a.photo) throw new DomainError(`Add a photo of what is wrong: ${a.label}.`, [`photo_${a.key}`]);
  }
  return { checks: answers, preset };
}

/** What the store has to do about what came out good, and the word of it for the message. */
function tellTakenOut(userId: string, bopsOut: Record<string, number> | undefined) {
  const good = Object.values(bopsOut ?? {}).reduce((a, x) => a + x, 0);
  if (!(good > 0)) return false;
  pushAfter({ view: "stock", perm: "stock.transfer", exceptUserId: userId }, { title: "BOPs to count and store", body: `${n(good)} taken out of rejected parts are in staging.`, url: "/stock?store=rm&view=staging", tag: "putaway" });
  return `${n(good)} good BOPs taken out are in staging for the store.`;
}

/** What was decided about each packed box (`box_<code>`); one that passes needs nothing. */
const boxDecisions = (f: FormData) => [...f.entries()].flatMap(([k, v]): BoxDecision[] =>
  k.startsWith("box_") && (v === "REGRIND" || v === "SCRAP" || v === "OPEN") ? [{ boxCode: k.slice(4), to: v }] : []);

/** A check opened from Stores staging or Traceability goes back there once saved; anything else to its Quality tab. */
const backOr = (f: FormData, own: string) => returnTo(String(f.get("from") ?? "")) ?? own;

export async function decideInward(formData: FormData) {
  const user = await requirePermission("qc.inspect");
  // "REJECTED:RETURN" and "REJECTED:SCRAP" carry where a rejected lot goes.
  const [decision, reject] = text(formData, "decision").split(":") as ["APPROVED" | "REJECTED" | "DEVIATED", ("RETURN" | "SCRAP")?];
  let message = "";
  return runAction(backOr(formData, qualityHref("inward")), () => message, async () => {
    if (!["APPROVED", "REJECTED", "DEVIATED"].includes(decision)) throw new DomainError("Choose a decision.");
    if (decision === "REJECTED" && reject !== "RETURN" && reject !== "SCRAP") throw new DomainError("Choose whether the rejected lot goes back to the supplier or to scrap.");
    const done = await answersOf(formData, "IQC", { id: text(formData, "lotId") });
    // A test left blank needs a note saying why (not applicable to this material, no instrument today, from the COA), so a lot is never passed on nothing.
    const blank = done.preset ? [] : (["mfi", "moisture", "density", "tensile"] as const).filter((k) => text(formData, k) === "");
    if (blank.length > 0 && text(formData, "remarks").length < 3) {
      throw new DomainError(blank.length === 4 ? "No test results were entered. Enter them, or write a note saying why." : "Some tests are empty. Fill them in, or write a note saying why.", ["remarks", ...blank]);
    }
    // QA may attach or replace the supplier's certificate while inspecting; an uploaded file wins over a typed reference.
    let coaUrl = text(formData, "coaUrl") || undefined;
    const file = formData.get("coaFile");
    if (file instanceof File && file.size > 0) {
      try {
        coaUrl = await saveUpload({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      } catch (e) {
        throw e instanceof DomainError ? new DomainError(e.message, ["coaFile"]) : new DomainError("The certificate could not be saved.", ["coaFile"]);
      }
    }
    const lot = await recordQc({
      coaUrl, lotId: text(formData, "lotId"), decision, rejectAction: decision === "REJECTED" ? reject : undefined,
      mfi: num(formData.get("mfi")), moisturePct: num(formData.get("moisture")), density: num(formData.get("density")), tensile: num(formData.get("tensile")),
      remarks: text(formData, "remarks") || undefined, failedQty: decision === "REJECTED" ? undefined : num(formData.get("failedQty")), ...done, userId: user.id,
    });
    const saved = `Report ${lot.reportNumber} saved.`;
    if (decision !== "REJECTED") {
      message = `${lot.lotNumber} ${decision === "DEVIATED" ? "passed on deviation" : "approved"}. It is in staging for the store to count, label and bin. ${lot.failed > 0 ? `${n(lot.failed)} that failed ${lot.sentBack ? `is lot ${lot.sentBack}, to send back to the supplier` : "was scrapped"}. ` : ""}${saved}`;
      if (lot.sentBack) tellReturn(user.id, lot.sentBack);
      tellStore(user.id, lot.lotNumber, "rm");
    } else if (reject === "SCRAP") {
      message = `${lot.lotNumber} rejected and scrapped. ${saved}`;
    } else {
      message = `${lot.lotNumber} rejected. It waits in staging for its debit note. ${saved}`;
      tellReturn(user.id, lot.lotNumber);
    }
  });
}

export async function sendBack(formData: FormData) {
  const user = await requirePermission("rtv.manage");
  let note = "";
  return runAction(receiveHref("returns"), () => note, async () => {
    const r = await returnToVendor({ lotNumber: text(formData, "lot"), qty: Number(formData.get("qty") || 0), reason: text(formData, "reason"), userId: user.id });
    note = `Return ${r.rtvNumber} recorded and the stock removed. Debit note ${r.debitNoteNumber} is listed here.`;
  });
}

/** QA's side of a return: the lot is marked, and the store sends it back with a debit note. */
export async function markForReturn(formData: FormData) {
  const user = await requirePermission("qc.inspect");
  const lotNumber = text(formData, "lot");
  let message = "";
  return runAction(qualityHref("inward"), () => message, async () => {
    const { report } = await returnRejectedLot({ lotNumber });
    message = `${lotNumber} will go back to the supplier. It waits in staging for the store to raise the debit note. Report ${report} saved.`;
    tellReturn(user.id, lotNumber);
  });
}

export async function scrapRejected(formData: FormData) {
  const user = await requirePermission("qc.inspect");
  return runAction(qualityHref("inward"), `Lot ${text(formData, "lot")} scrapped. It has left stock.`, async () => {
    await scrapRejectedLot({ lotNumber: text(formData, "lot"), reason: text(formData, "scrapReason"), userId: user.id });
  });
}

export async function checkMoulded(formData: FormData) {
  const user = await requirePermission("scrap.approve");
  let message = "";
  return runAction(backOr(formData, qualityHref("firstqc")), () => message, async () => {
    const lotNumber = text(formData, "lot"), f = partsOf(formData), done = await answersOf(formData, "FIRST_QC", { lotNumber });
    const r = await decideFirstQc({ lotNumber, ...f, checked: Number(formData.get("checked") || 0), ...done, userId: user.id });
    message = [r.pass > 0 && `${n(r.pass)} passed${dev(r.deviated)}${r.lotNumber === lotNumber ? "" : ` as lot ${r.lotNumber}`} and are in WIP staging for the store.`, went(r.regrind, r.scrap), tellTakenOut(user.id, f.bopsOut), r.left > 0 && `${n(r.left)} of ${lotNumber} still wait for QC.`, `Report ${r.report} saved.`].filter(Boolean).join(" ");
    if (r.pass > 0) tellStore(user.id, r.lotNumber, "wip");
  });
}

/** Parts rejected at the press, decided on the booking they came from. */
export async function decidePressRejects(formData: FormData) {
  const user = await requirePermission("scrap.approve");
  let message = "";
  return runAction(qualityHref("firstqc"), () => message, async () => {
    const f = partsOf(formData);
    const r = await splitPressRejects({ bookingId: text(formData, "bookingId"), regrind: f.regrind, scrap: f.scrap, bopsOut: f.bopsOut, stuck: f.stuck, note: text(formData, "note") || undefined, userId: user.id });
    message = [r.regrind > 0 && `${n(r.regrind)} sent to regrind; their weight was added to regrind stock.`, tellTakenOut(user.id, f.bopsOut), r.scrap > 0 && `${n(r.scrap)} scrapped.`, r.left > 0 && `${n(r.left)} still to decide.`].filter(Boolean).join(" ");
  });
}

export async function checkAssembled(formData: FormData) {
  const user = await requirePermission("pdi.release");
  let message = "";
  return runAction(qualityHref("finalqc"), () => message, async () => {
    const from = text(formData, "lot"), f = partsOf(formData), done = await answersOf(formData, "FINAL_QC", { lotNumber: from }), checked = Number(formData.get("checked") || 0), fail = f.regrind + f.scrap;
    if (!Number.isInteger(checked) || checked <= 0) throw new DomainError("Enter how many parts you checked.", ["checked"]);
    if (fail > checked) throw new DomainError("More parts failed than were checked.", ["regrindLoose", "scrapLoose"]);
    const good = checked - fail;
    const r = await checkAssembly({ lotNumber: from, good, bad: fail, badRegrind: f.regrind, bopsOut: f.bopsOut, stuck: f.stuck, reason: f.reason, deviated: f.deviated, deviationNote: f.deviationNote, ...done, finalQc: true, userId: user.id });
    message = [
      good > 0 && `${n(good)} passed${dev(f.deviated)}${r.lotNumber === from ? "" : ` as lot ${r.lotNumber}`}; the store puts them away in WIP or moves them to FG.`,
      went(r.regrind ?? 0, r.scrap ?? 0), tellTakenOut(user.id, f.bopsOut), r.left > 0 && `${n(r.left)} still at assembly.`, `Report ${r.report} saved.`,
    ].filter(Boolean).join(" ");
    if (good > 0) pushAfter({ view: "stock", perm: "stock.transfer", exceptUserId: user.id }, { title: "Assembled parts passed", body: `${r.lotNumber} passed QA after assembly. Put it away in WIP or move it to FG.`, url: "/stock?store=wip&view=send#assembly", tag: "putaway" });
  });
}

export async function checkBeforeDispatch(formData: FormData) {
  const user = await requirePermission("pdi.release");
  let message = "";
  return runAction(qualityHref("pdi"), () => message, async () => {
    const lotNumber = text(formData, "lot"), f = partsOf(formData), done = await answersOf(formData, "PDI", { lotNumber });
    const r = await decidePdiCheck({ lotNumber, ...f, ...done, boxes: boxDecisions(formData), sample: formData.getAll("sample").map(String), userId: user.id });
    message = [
      r.pass > 0 && (r.boxes > 0 ? `Lot ${lotNumber} passed on a sample of ${r.sampled}: ${r.boxes} box${r.boxes === 1 ? "" : "es"} released, ready to send.` : `${n(r.pass)} released.`),
      r.pass > 0 && f.deviated > 0 && `${n(f.deviated)} accepted on deviation.`, went(r.regrind, r.scrap), tellTakenOut(user.id, f.bopsOut), `Report ${r.report} saved.`,
    ].filter(Boolean).join(" ");
    const ready = r.pass > 0 ? await readyFromLot(lotNumber) : null;
    if (ready && ready.loose > 0) {
      pushAfter({ view: "fg", perm: "fg.pack", exceptUserId: user.id }, { title: "Ready to pack", body: `QA passed ${n(ready.loose)} of ${ready.name}, lot ${ready.lotNumber}.`, url: "/fg?view=pack", tag: "pack" });
    } else if (ready && ready.boxes > 0) {
      pushAfter({ view: "orders", perm: "dispatch.manage", exceptUserId: user.id }, { title: "Ready to send", body: `QA passed ${ready.boxes} packed box${ready.boxes === 1 ? "" : "es"} of ${ready.name}, lot ${ready.lotNumber}.`, url: "/fg?view=ready", tag: "pack" });
    }
  });
}

/** PDI: the sample was bad, so the whole lot stops until QA checks it again. */
export async function holdAtPdi(formData: FormData) {
  const user = await requirePermission("pdi.release");
  const lotNumber = text(formData, "lot");
  return runAction(qualityHref("pdi"), `Lot ${lotNumber} is on hold. Its boxes can't be loaded until QA passes it.`, async () => {
    await decidePdiCheck({ lotNumber, hold: true, reason: text(formData, "reason"), userId: user.id });
    pushAfter({ view: "fg", perm: "fg.pack", exceptUserId: user.id }, { title: "Lot held at PDI", body: `${lotNumber}: ${text(formData, "reason")}`, url: "/fg?view=hold", tag: "pdi-hold" });
  });
}

/** QA's check of one lot of a load before it goes on the truck (PDIR). */
export async function checkLoad(formData: FormData) {
  const user = await requirePermission("pdi.release");
  let msg = "";
  return runAction(qualityHref("pdir"), () => msg, async () => {
    const answers = Object.fromEntries(PDIR_CHECKS.flatMap((c) => { const v = formData.get(c.key); return v === "ok" || v === "bad" ? [[c.key, v === "ok"]] : []; }));
    const r = await decidePdir({ id: String(formData.get("id")), sampleQty: Number(formData.get("sampleQty")), checks: { answers, sizes: String(formData.get("sizes") || "") }, remarks: String(formData.get("remarks") || ""), userId: user.id });
    const passed = r.result === "PASSED", url = `/dispatch/${r.dispatchId}`;
    msg = passed ? `Lot ${r.lotNumber} passed for ${r.dcNumber}.${r.waiting ? ` ${r.waiting} more to check.` : ""}` : `Lot ${r.lotNumber} failed and is on hold. Dispatch has been asked for another lot.`;
    if (!passed) {
      const body = `${r.lotNumber} (${r.part}) for ${r.customer}: ${r.remarks}`;
      pushAfter({ view: "orders", perm: "dispatch.manage", exceptUserId: user.id }, { title: `${r.dcNumber}: a lot failed QA's check`, body: `${body}. Send another lot to QA.`, url, tag: `pdir-${r.dcNumber}` });
      pushAfter({ view: "orders", perm: "plan.manage", exceptUserId: user.id }, { title: `${r.dcNumber}: a lot failed QA's check`, body, url: "/orders?dir=sell&view=dispatches", tag: `pdir-${r.dcNumber}` });
    } else if (r.waiting === 0) {
      pushAfter({ view: "orders", perm: "dispatch.manage", exceptUserId: user.id }, { title: `${r.dcNumber}: QA check done`, body: `The passed lots for ${r.customer} can be loaded.`, url, tag: `pdir-${r.dcNumber}` });
    }
  });
}

/** Who may decide at each check may also take its decisions back. */
const DECIDES = { inward: "qc.inspect", firstqc: "scrap.approve", finalqc: "pdi.release", pdi: "pdi.release" } as const satisfies Record<CheckTab, string>;

/** "Edit QC", after the confirmation: the decision is taken back and its check opens again. */
export async function editQc(formData: FormData) {
  const tab = tabOfStage(text(formData, "stage"));
  const user = await requirePermission(DECIDES[tab]);
  let to = qualityHref(tab);
  return runAction(() => to, `The decision was taken back. This waits for ${QUALITY_TAB_LABEL[tab]} until you save a new one.`, async () => {
    to = checkHref(tab, await reopenQc({ stage: TAB_STAGE[tab], id: text(formData, "id"), press: text(formData, "press") === "1", userId: user.id }));
  }, qualityHref(tab));
}
