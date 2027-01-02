"use server";

import type { DowntimeReason } from "@prisma/client";
import { db } from "@/server/db";
import { requirePermission, runAction } from "@/server/auth/guard";
import { pushAfter } from "@/server/push";
import { finishAssembly, undoFinish } from "@/server/services/assembly";
import { logDowntime } from "@/server/services/downtime";
import { DomainError } from "@/server/services/inventory";
import { closeJob, editJob, giveMoreTime, reopenJob, startJob, undoBooking, undoStart, type PlanNews } from "@/server/services/job-run";
import { mouldRows, pmStatus } from "@/server/services/maintenance";
import { bookProduction, type BookProductionInput } from "@/server/services/production";
import { fromInput } from "@/lib/plant-time";
import { href } from "@/lib/url";
import { RANGES } from "@/lib/production-day";
import { nameOf, num } from "@/server/names";

const ASSEMBLY_TAB = "/production?view=assembly";
const LOT_ROWS = 12; // more rows than any form has
const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const optNum = (v: FormDataEntryValue | null) => (v === null || v === "" ? undefined : Number(v));
const back = (f: FormData) => { const r = text(f, "range"); return href("/production", { range: r in RANGES && r !== "today" ? r : undefined }); };

/** The planner hears about every change production makes to the plan. */
const tellPlanner = (news: PlanNews | null, userId: string) => {
  if (news) pushAfter({ view: "planning", perm: "plan.manage", exceptUserId: userId }, { title: "Production changed the plan", body: `${news.machine}, ${news.part}: ${news.what}.`, url: "/planning", tag: "plan-change" });
};

async function book(f: FormData, userId: string, job: Pick<BookProductionInput, "planSlotId" | "note">) {
  const r = await bookProduction({
    bomId: text(f, "bomId"), machineId: text(f, "machineId"), shift: text(f, "shift") as "A" | "B" | "C",
    shots: Number(f.get("shots")), goodParts: Number(f.get("goodParts")), rejectParts: Number(f.get("rejectParts") || 0),
    runnerKgActual: optNum(f.get("runnerKg")), regrindLocationCode: text(f, "regrindBin") || undefined, userId, ...job,
    // Lots that went into the machine: the link that makes a finished box traceable back to the supplier.
    materialLots: Array.from({ length: LOT_ROWS }, (_, i) => ({ lotNumber: text(f, `lot_${i}`), qty: Number(f.get(`lotqty_${i}`) || 0) })).filter((l) => l.lotNumber),
    requireMaterialLots: true,
  }).catch((e) => { throw aboutLots(e, f); });

  const b = r.booking;
  if (b.rejectParts > 0) {
    pushAfter({ view: "quality", perm: "scrap.approve", exceptUserId: userId }, { title: "Rejects to decide", body: `${b.bookingNumber}: ${b.rejectParts} rejected parts need a regrind or waste decision.`, url: "/quality?tab=firstqc", tag: "scrap" });
  }
  if (r.fgLotId) {
    const lot = await db.lot.findUnique({ where: { id: r.fgLotId }, select: { lotNumber: true, pdiStatus: true, qcStatus: true } });
    if (lot?.qcStatus === "PENDING_QC") {
      pushAfter({ view: "quality", perm: "scrap.approve", exceptUserId: userId }, { title: "Parts for First QC", body: `${lot.lotNumber}: ${b.goodParts} parts from ${b.bookingNumber} are in staging.`, url: "/quality?tab=firstqc", tag: "firstqc" });
    } else if (lot?.pdiStatus === "PENDING") {
      pushAfter({ view: "quality", perm: "pdi.release", exceptUserId: userId }, { title: "Parts for PDI", body: `${lot.lotNumber} was booked. It can't be packed until you release it.`, url: "/quality?tab=pdi", tag: "pdi" });
    }
  }
  // Tell maintenance only when this booking pushes a mould across into "PM due", not on every booking after.
  const bom = await db.bom.findUnique({ where: { id: b.bomId }, select: { mouldId: true } });
  const mould = bom && (await mouldRows()).find((m) => m.id === bom.mouldId);
  if (mould && mould.state !== "OK" && pmStatus(mould.shots - b.shots, mould.lastPm, mould.interval).state === "OK") {
    pushAfter({ view: "maintenance", perm: "maintenance.manage", exceptUserId: userId }, {
      title: mould.state === "OVERDUE" ? "Mould overdue for PM" : "Mould due for PM", body: `${mould.code} has run ${mould.shots.toLocaleString()} shots.`, url: "/maintenance", tag: `pm-${mould.code}`,
    });
  }
  const made = `${num(b.goodParts)} good parts booked${b.rejectParts > 0 ? `, ${num(b.rejectParts)} rejected` : ""} (${b.bookingNumber}).`;
  return `${r.jobDone ? `${made} All parts are made, so the job is marked done.` : made}${r.regrindSkipped ? " No regrind item exists for this resin grade, so the runners were logged but not added to stock." : ""}${r.partsShort.length ? ` These parts took more than the store gave the job: ${r.partsShort.map((s) => `${num(s.short)} ${s.code}`).join(", ")}. Ask the store to issue them.` : ""}`;
}

/** A rule about material lots: say which lot boxes it is about, so the form comes back with them highlighted. */
function aboutLots(e: unknown, f: FormData) {
  if (!(e instanceof DomainError) || !/\blot\b/i.test(e.message)) return e;
  const all = Array.from({ length: LOT_ROWS }, (_, i) => `lot_${i}`).filter((k) => f.has(k)), typed = all.filter((k) => text(f, k));
  const missing = e.message.match(/^Scan the lot of (\S+) /)?.[1], box = missing && all.find((k) => text(f, k.replace("lot_", "lotof_")) === missing);
  if (box) return new DomainError(e.message, [box]);
  return new DomainError(e.message, /^Scan the lot/.test(e.message) || typed.length === 0 ? all.filter((k) => !text(f, k)) : typed);
}

export async function addPartsAction(f: FormData) {
  const user = await requirePermission("production.book");
  let said = "";
  return runAction(back(f), () => said, async () => { said = await book(f, user.id, { planSlotId: text(f, "job"), note: text(f, "note") || undefined }); });
}
export async function extraWorkAction(f: FormData) {
  const user = await requirePermission("production.book");
  let said = "";
  return runAction(back(f), () => said, async () => {
    const note = text(f, "note");
    if (note.length < 3) throw new DomainError("Say why this work is not on the plan.", ["note"]);
    said = await book(f, user.id, { note });
  });
}

export async function startAction(f: FormData) {
  const user = await requirePermission("production.book");
  const what = await nameOf.job(text(f, "job"));
  let moved = "";
  return runAction(back(f), () => `Production started: ${what}.${moved}`, async () => {
    const news = await startJob(text(f, "job"), user.id);
    if (news) moved = news.what.startsWith("Started late") ? " Its planned time had passed, so it runs from now and the planner will see it." : " It was planned for later, so the plan moved up and the planner will see it.";
    pushAfter({ view: "planning", perm: "plan.manage", exceptUserId: user.id }, { title: "Production started", body: `${what}, started by ${user.name}.${news ? ` ${news.what}.` : ""}`, url: "/planning", tag: "job-started" });
  });
}
export async function undoStartAction(f: FormData) {
  await requirePermission("production.book");
  const what = await nameOf.job(text(f, "job"));
  return runAction(back(f), `Not started: ${what}.`, async () => { await undoStart(text(f, "job")); });
}

async function close(f: FormData, result: "DONE" | "NOT_DONE") {
  const user = await requirePermission("production.book");
  const what = await nameOf.job(text(f, "job"));
  return runAction(back(f), result === "DONE" ? `Marked done: ${what}.` : `Marked not done: ${what}. The planner will see why.`, async () => {
    tellPlanner(await closeJob(text(f, "job"), { result, reason: text(f, "reason"), userId: user.id }), user.id);
  });
}
export async function doneAction(f: FormData) { return close(f, "DONE"); }
export async function notDoneAction(f: FormData) { return close(f, "NOT_DONE"); }

export async function reopenAction(f: FormData) {
  const user = await requirePermission("production.book");
  const what = await nameOf.job(text(f, "job"));
  return runAction(back(f), `Open again: ${what}.`, async () => { tellPlanner(await reopenJob(text(f, "job"), user.id), user.id); });
}

/** A time from a form; null when the form has none. */
function momentOf(f: FormData, k: string): number | null {
  const raw = text(f, k), at = raw ? fromInput(raw) : null;
  if (raw && at === null) throw new DomainError("Choose a date and time.", [k]);
  return at;
}
export async function editJobAction(f: FormData) {
  const user = await requirePermission("production.book");
  let what = "";
  return runAction(back(f), () => `Job changed: ${what}. The planner will see it.`, async () => {
    tellPlanner(await editJob({ id: text(f, "job"), machineId: text(f, "machineId"), start: momentOf(f, "start"), qty: Number(f.get("qty")), reason: text(f, "reason"), userId: user.id }), user.id);
    what = await nameOf.job(text(f, "job"));
  });
}
export async function moreTimeAction(f: FormData) {
  const user = await requirePermission("production.book");
  const what = await nameOf.job(text(f, "job"));
  return runAction(back(f), `More time given: ${what}. The planner will see it.`, async () => {
    const end = momentOf(f, "end");
    if (end === null) throw new DomainError("Choose when it will finish.", ["end"]);
    tellPlanner(await giveMoreTime({ id: text(f, "job"), end, reason: text(f, "reason"), userId: user.id }), user.id);
  });
}

export async function logStopAction(f: FormData) {
  const user = await requirePermission("downtime.log");
  const what = await nameOf.machine(text(f, "machineId"));
  return runAction(back(f), `Stop of ${Number(f.get("minutes"))} minutes logged on ${what}. It is in History.`, async () => {
    await logDowntime({
      machineId: text(f, "machineId"), mouldId: text(f, "mouldId") || undefined, day: text(f, "day"), shift: text(f, "shift") as "A" | "B" | "C",
      reason: text(f, "reason") as DowntimeReason, minutes: Number(f.get("minutes")), note: text(f, "note") || undefined, userId: user.id,
    });
  });
}

/** The parts are assembled (all, or as many as typed): they go to QA's Final QC list. */
export async function assemblyFinishedAction(f: FormData) {
  const user = await requirePermission("production.book"), lot = text(f, "lotLabel");
  let done = 0;
  return runAction(ASSEMBLY_TAB, () => `${num(done)} of ${lot} assembled. QA checks them next.`, async () => {
    done = await finishAssembly({ lotNumbers: f.getAll("lotNumber").map(String), qty: Number(f.get("qty") || 0), userId: user.id });
    pushAfter({ view: "quality", perm: "pdi.release", exceptUserId: user.id }, { title: "Assembled parts to check", body: `${num(done)} of ${lot} are assembled and wait for Final QC.`, url: "/quality?tab=finalqc", tag: "assembly" });
  });
}
export async function assemblyNotFinishedAction(f: FormData) {
  await requirePermission("production.book");
  return runAction(ASSEMBLY_TAB, `${text(f, "lotLabel")} is being assembled again.`, async () => { await undoFinish(f.getAll("lotNumber").map(String)); });
}

/** Takes back a booking made by mistake, from the job panel (back to the same job) or from History. */
export async function undoBookingAction(f: FormData) {
  const user = await requirePermission("production.book");
  const r = text(f, "range");
  const to = text(f, "from") === "history" ? "/production?view=history"
    : href("/production", { range: r in RANGES && r !== "today" ? r : undefined, job: text(f, "job") || undefined });
  const what = await nameOf.booking(text(f, "bookingId"));
  return runAction(to, `Entry ${what} taken back. Its parts and regrind are off the stock.`, async () => {
    tellPlanner(await undoBooking({ bookingId: text(f, "bookingId"), reason: text(f, "reason"), userId: user.id }), user.id);
  });
}
