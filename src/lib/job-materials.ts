import { needsFor, type BomMaterial, type BomSpec } from "./bom-need";
import type { Tone } from "@/components/ui/tones";
import { roundToPacks } from "./stores";

// What a job on the machine plan still needs from the stores. Pure: the server uses it for the list and again when a request is sent.
//
// The plan decides the parts and the BOM the materials. A request remembers the job's quantity when it was asked (`jobQty`) and the
// parts it covers (`parts`), so a quantity the planner changes later shows up as the difference, never as a silent change to a request.

export interface JobRequest {
  id: string; number: string; status: "OPEN" | "PARTIAL" | "ISSUED"; parts: number; jobQty: number;
  lines: { itemId: string; qty: number; issued: number }[];
}
/** ask: nothing asked yet. more: the plan grew. waiting: nothing given yet. part: some given. given: all given. */
export type JobState = "ask" | "more" | "waiting" | "part" | "given";
export const JOB_STATE: Record<JobState, { label: string; tone: Tone }> = {
  ask: { label: "Not asked", tone: "warn" }, more: { label: "Ask for more", tone: "warn" },
  waiting: { label: "Waiting for the store", tone: "info" }, part: { label: "Partly given", tone: "info" }, given: { label: "All given", tone: "ok" },
};
export interface JobLine { line: BomMaterial; need: number; asked: number; given: number; ask: number; packs: number | null }
export interface JobNeed { state: JobState; parts: number; change: number; lines: JobLine[] }

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** `left`: parts the job still has to make. `requests`: those sent for it, oldest first, without cancelled ones. */
export function jobNeed(bom: BomSpec, jobQty: number, left: number, requests: JobRequest[]): JobNeed {
  const last = requests.at(-1);
  // A first request covers what is still to be made. After that only a change in the plan changes the parts.
  const change = last ? jobQty - last.jobQty : 0;
  const parts = last ? Math.max(0, last.parts + change) : left;
  const needs = needsFor(bom, parts), before = last ? needsFor(bom, last.parts) : null;
  const sum = (itemId: string, of: "qty" | "issued") => r3(requests.reduce((a, r) => a + r.lines.reduce((b, l) => b + (l.itemId === itemId ? l[of] : 0), 0), 0));
  const lines = needs.map(({ line, qty: need }, i): JobLine => {
    const asked = sum(line.itemId, "qty"), given = sum(line.itemId, "issued");
    // What someone chose not to ask for before isn't put back: only what the plan added is suggested.
    const more = before ? Math.min(need - asked, need - before[i].qty) : need;
    const { give, packs } = roundToPacks(Math.max(0, r3(more)), line.packSize);
    return { line, need, asked, given, ask: give, packs: give > 0 ? packs : null };
  });
  const state: JobState = !last ? "ask" : lines.some((l) => l.ask > 0) ? "more"
    : requests.every((r) => r.status === "ISSUED") ? "given" : requests.some((r) => r.status !== "OPEN") ? "part" : "waiting";
  return { state, parts, change, lines };
}

/** The most that can be asked for a material without giving a reason: the rest of the need, in whole packs. */
export const askLimit = (l: Pick<JobLine, "need" | "asked" | "line">) => roundToPacks(Math.max(0, r3(l.need - l.asked)), l.line.packSize).give;

/** What the stores still have to hand over for a job: asked and not given, plus what is still to ask. */
export const toCome = (l: JobLine) => Math.max(0, r3(l.asked - l.given)) + l.ask;

// ── What is still at the machines, slip by slip ──

export interface SlipIssue { id: string; slip: string; machineId: string | null; qty: number }
/**
 * What is left of one lot on each issue of it. `issues` are oldest first. Material brought back against a slip comes off that slip;
 * what a machine used comes off what was issued to that machine, then off any other; anything else comes off the oldest.
 */
export function leftOut(issues: SlipIssue[], used: { machineId: string; qty: number }[], returned: { slip: string | null; qty: number }[]): Map<string, number> {
  const left = new Map(issues.map((i) => [i.id, i.qty]));
  const take = (qty: number, want: (i: SlipIssue) => boolean) => {
    for (const i of issues) if (qty > 0 && want(i)) { const t = Math.min(qty, left.get(i.id)!); left.set(i.id, left.get(i.id)! - t); qty -= t; }
    return qty;
  };
  let rest = 0;
  for (const r of returned) rest += r.slip ? take(r.qty, (i) => i.slip === r.slip) : r.qty;
  for (const u of used) rest += take(u.qty, (i) => i.machineId === u.machineId);
  take(rest, () => true);
  return new Map([...left].map(([id, q]) => [id, r3(q)]));
}

// ── What production gives back: only what went out beyond what the job needs ──

/** One material given for one job (or, with no job, on one request): approved grades and regrind count as the material they stood in for. */
export interface GivenForJob {
  issues: { id: string; qty: number; left: number; returned: number }[]; // oldest first; `left` as leftOut gives it
  needed: number;
}
/** What the job takes of a material. `need` is the BOM's for the parts, null when the BOM can't say, and then it is what was asked for. */
export function neededFor(x: { need: number | null; asked: number; askedExtra: number; used: number; closed: boolean; made: number }): number {
  if (x.closed && x.used > 0) return x.used; // the job is over and what it used is booked
  if (x.closed && x.made <= 0) return 0;
  return Math.max(x.used, (x.need ?? x.asked) + x.askedExtra); // material for an extra request (spillage, start-up) is needed too
}
/** What is to come back on each issue: issued, less what the job needs, less what already came back. It comes off the last issue first. */
export function toReturn({ issues, needed }: GivenForJob): Map<string, number> {
  const sum = (of: "qty" | "returned") => issues.reduce((a, i) => a + i[of], 0);
  let extra = Math.max(0, r3(sum("qty") - needed - sum("returned")));
  const back = new Map(issues.map((i) => [i.id, 0]));
  for (const i of [...issues].reverse()) { const t = Math.min(extra, i.left); back.set(i.id, r3(t)); extra = r3(extra - t); }
  return back;
}
