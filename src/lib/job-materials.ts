import { BOM_STAGES, stageFor, type BomStage } from "@/server/services/bom-math";
import { needsFor, type BomMaterial, type BomSpec } from "./bom-need";
import type { Tone } from "@/components/ui/tones";
import { roundToPacks } from "./stores";

// What a job on the machine plan still needs from the stores. Pure: the server uses it for the list and again when a request is sent.
//
// The plan decides the parts and the BOM the materials. A request remembers the job's quantity when it was asked (`jobQty`) and the
// parts it covers (`parts`), so a quantity the planner changes later shows up as the difference, never as a silent change to a request.

export interface JobRequest {
  id: string; number: string; status: "OPEN" | "PARTIAL" | "ISSUED"; parts: number; jobQty: number;
  reason?: string;
  lines: RequestLine[];
}
/** `stage`: what it is for on the BOM (left out, moulding; null, not in the BOM). `extra`: the part of `qty` beyond the BOM's need. */
export interface RequestLine { itemId: string; qty: number; issued: number; stage?: BomStage | null; extra?: number; code?: string; name?: string; uom?: string; category?: string }

/** How a run on the machine plan is named everywhere. */
export const runLabel = (runNo: number) => `RUN-${runNo}`;

/** ask: nothing asked yet. more: the plan grew. waiting: nothing given yet. part: some given. given: all given. */
export type JobState = "ask" | "more" | "waiting" | "part" | "given";
export const JOB_STATE: Record<JobState, { label: string; tone: Tone }> = {
  ask: { label: "Not asked", tone: "warn" }, more: { label: "Ask for more", tone: "warn" },
  waiting: { label: "Waiting for the store", tone: "info" }, part: { label: "Partly issued", tone: "info" }, given: { label: "All issued", tone: "ok" },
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
  const sum = (itemId: string, of: "qty" | "issued") => r3(requests.reduce((a, r) => a + r.lines.reduce((b, l) => b + (l.itemId === itemId ? (of === "qty" ? l.qty - (l.extra ?? 0) : l.issued) : 0), 0), 0));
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
export const askLimit = (l: Pick<JobLine, "need" | "asked" | "line">, own = 0) => roundToPacks(Math.max(0, r3(l.need - (l.asked - own))), l.line.packSize).give;
/** How much of a typed quantity is beyond the job's need. `own`: what the slip being changed asks for already. */
export const beyondNeed = (l: Pick<JobLine, "need" | "asked" | "line">, qty: number, own = 0) => Math.max(0, r3(qty - askLimit(l, own)));

// ── A run's materials by what they are for ──
// A run can have any number of slips. Its moulding material is asked for before it starts; what assembly and packing need is asked for
// when they get to it, on slips of their own or on the same one. Each stage is worked out from the slips that asked for that stage.

export const lineStage = (l: { kind: BomMaterial["kind"]; stage?: BomStage }) => stageFor(l.kind, l.stage);
export const lineKey = (itemId: string, stage: BomStage | null | undefined) => `${itemId}|${stage ?? ""}`;

/** The slips that asked for one stage, with only that stage's lines. What was all extra isn't the stage's own material. */
export function forStage(requests: JobRequest[], stage: BomStage): JobRequest[] {
  return requests.flatMap((r) => {
    const lines = r.lines.filter((l) => (l.stage === undefined ? "MOULDING" : l.stage) === stage && (l.extra ?? 0) < l.qty);
    if (lines.length === 0) return [];
    if (lines.length === r.lines.length) return [r];
    const status = lines.every((l) => l.issued >= l.qty) ? "ISSUED" as const : lines.some((l) => l.issued > 0) ? "PARTIAL" as const : "OPEN" as const;
    return [{ ...r, lines, status }];
  });
}
/** `lines` and the state are for moulding, which is what the run waits for. `later`: what assembly and packing need, for `parts` (planned, or made once it is closed). */
export function runNeed(bom: BomSpec, job: { qty: number; left: number; parts: number }, requests: JobRequest[]): JobNeed & { later: JobLine[] } {
  const only = (stage: BomStage) => ({ ...bom, lines: bom.lines.filter((l) => lineStage(l) === stage) });
  const later = BOM_STAGES.filter((s) => s.key !== "MOULDING").flatMap((s) => jobNeed(only(s.key), job.parts, job.parts, forStage(requests, s.key).map((r) => ({ ...r, parts: r.jobQty }))).lines);
  return { ...jobNeed(only("MOULDING"), job.qty, job.left, forStage(requests, "MOULDING")), later };
}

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
export function neededFor({ later = 0, ...x }: { need: number | null; /** For assembly and packing. */ later?: number; asked: number; askedExtra: number; used: number; closed: boolean; made: number; /** Bought-out parts and packing. */ counted?: boolean }): number {
  // Packing goes on being used after the job closes, so for counted materials what is booked so far is not the whole need. For the rest,
  // the job is over and what moulding used is booked; assembly and packing are not.
  if (x.closed && x.used > 0 && !x.counted) return x.need || !later ? x.used + later : Math.max(x.used, later);
  if (x.closed && x.made <= 0) return x.used;
  return Math.max(x.used, (x.need ?? x.asked) + later + x.askedExtra); // material for an extra request (spillage, start-up) is needed too
}
/** What is to come back on each issue: issued, less what the job needs, less what already came back. It comes off the last issue first. */
export function toReturn({ issues, needed }: GivenForJob): Map<string, number> {
  const sum = (of: "qty" | "returned") => issues.reduce((a, i) => a + i[of], 0);
  let extra = Math.max(0, r3(sum("qty") - needed - sum("returned")));
  const back = new Map(issues.map((i) => [i.id, 0]));
  for (const i of [...issues].reverse()) { const t = Math.min(extra, i.left); back.set(i.id, r3(t)); extra = r3(extra - t); }
  return back;
}
