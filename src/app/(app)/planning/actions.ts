"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/server/auth/guard";
import { DomainError } from "@/server/services/inventory";
import { blockMachine, closePlanGaps, importPlan, moveJob, placeJobs, removeJob, setMouldChange, setPlanOee, updateJob, type NewJob } from "@/server/services/planning";
import { askToBuy } from "@/server/services/buy-requests";
import { askLines } from "@/server/line-form";
import { tellBuyers } from "@/server/po-approval-push";
import { markSeen } from "@/server/services/job-run";
import { BLANK_ROW, type PlanSheetRow } from "@/lib/plan-sheet";
import { count, nameOf, num } from "@/server/names";

// The board calls these directly and stays where it is, so they answer with a message instead of redirecting. Values come from the
// browser: the services check every one of them.

export type PlanResult = { ok: string } | { error: string };

async function run(ok: string, fn: (userId: string) => Promise<string | void>): Promise<PlanResult> {
  const user = await requirePermission("plan.manage");
  try {
    const message = await fn(user.id);
    revalidatePath("/planning");
    return { ok: message ?? ok };
  } catch (e) {
    if (e instanceof DomainError) return { error: e.message };
    throw e;
  }
}
const str = (v: unknown) => (typeof v === "string" ? v : "");
const jobOf = (j: NewJob): NewJob => ({ machineId: str(j.machineId), fgItemId: str(j.fgItemId), qty: Number(j.qty), start: Number(j.start), demandLineId: str(j.demandLineId) || null, forStock: j.forStock === true });

/** Asks the store to buy what a part is short of. Nothing comes back when it worked: the page then shows it as asked for. */
export async function askMaterialAction(data: FormData): Promise<{ error: string; fields: string[] } | undefined> {
  const user = await requirePermission("plan.manage");
  try {
    let pos: unknown = [];
    try { pos = JSON.parse(str(data.get("poNumbers")) || "[]"); } catch { /* the request goes without them */ }
    tellBuyers(await askToBuy({
      lines: askLines(data), fgItemId: str(data.get("fgItemId")) || null, parts: Number(data.get("parts")),
      poNumbers: Array.isArray(pos) ? pos.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 80)) : [],
    }, { id: user.id, name: user.name }), user);
    revalidatePath("/planning");
  } catch (e) {
    if (e instanceof DomainError) return { error: e.message, fields: e.fields ?? [] };
    throw e;
  }
}
export async function placeAction(job: NewJob) {
  return run("", async (userId) => {
    const j = jobOf(job);
    await placeJobs([j], { userId });
    return `Planned: ${num(j.qty)} of ${await nameOf.item(j.fgItemId)} on ${await nameOf.machine(j.machineId)}.`;
  });
}
export async function savePlanAction(jobs: NewJob[], clear: boolean) {
  return run("", async (userId) => { 
    const all = jobs.slice(0, 3000).map(jobOf);
    await placeJobs(all, { userId, clear: clear === true });
    const codes = await Promise.all([...new Set(all.map((j) => j.fgItemId))].slice(0, 3).map((id) => nameOf.item(id))), more = new Set(all.map((j) => j.fgItemId)).size - codes.length;
    return `${count(all.length, "job")} planned: ${codes.join(", ")}${more > 0 ? ` and ${count(more, "more part", "more parts")}` : ""}.`;
  });
}
export async function moveAction(id: string, machineId: string, start: number) {
  return run("", async () => { await moveJob({ id: str(id), machineId: str(machineId), start: Number(start) }); return `Moved: ${await nameOf.job(id)}.`; });
}
/** `oeePct`: the OEE the job allows for; null = the plant's; left out, unchanged. */
export async function updateAction(id: string, qty: number, demandLineId: string | null, forStock = false, oeePct?: number | null) {
  return run("", async () => {
    await updateJob({ id: str(id), qty: Number(qty), demandLineId: str(demandLineId) || null, forStock: forStock === true, ...(oeePct !== undefined && { oeePct: oeePct === null ? null : Number(oeePct) }) });
    return `Updated: ${await nameOf.job(id)}.`;
  });
}
export async function removeAction(id: string) {
  return run("", async () => { const what = await nameOf.job(id); await removeJob(str(id)); return `Taken off the plan: ${what}.`; });
}
export async function blockAction(input: { machineId: string; start: number; hours: number; kind: string; note: string }) {
  return run("", async (userId) => {
    await blockMachine({ machineId: str(input.machineId), start: Number(input.start), hours: Number(input.hours), kind: input.kind === "TRIAL" ? "TRIAL" : "PM", note: str(input.note), userId });
    return `${input.kind === "TRIAL" ? "Trial" : "Maintenance"} of ${num(Number(input.hours))} h planned on ${await nameOf.machine(input.machineId)}.`;
  });
}
export async function seenAction(ids: string[]) {
  return run(`${count(ids.length, "change")} from production marked as seen.`, async () => { await markSeen(ids.slice(0, 100).map(str)); });
}
export async function closeGapsAction() {
  return run("Gaps closed.", async () => { await closePlanGaps(null); });
}
export async function planOeeAction(pct: number) {
  return run(`Planning OEE set to ${Number(pct)}%. Waiting jobs were worked out again.`, async () => { await setPlanOee(Number(pct)); });
}
export async function changeTimeAction(minutes: number) {
  return run(`Mould change time set to ${Number(minutes)} min. Waiting jobs were worked out again.`, async () => { await setMouldChange(Number(minutes)); });
}
export async function importAction(rows: PlanSheetRow[], replace: boolean) {
  return run("", async (userId) => {
    const clean = rows.map((r) => Object.fromEntries(Object.keys(BLANK_ROW).map((k) => [k, str(r[k as keyof PlanSheetRow]).slice(0, 300)])) as unknown as PlanSheetRow);
    const { added, removed } = await importPlan({ rows: clean, replace: replace === true, userId });
    return `${added} row${added === 1 ? "" : "s"} added to the plan${removed ? `, ${removed} replaced` : ""}.`;
  });
}
