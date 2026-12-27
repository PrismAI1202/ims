import type { JobLine, JobState } from "./job-materials";
import { DAY } from "./plant-time";

// What to ask the stores for first. Pure: Material requests groups the planned jobs by how soon the machine needs the material,
// suggests ready-made requests from them, and adds up the materials of several jobs. The order is the planner's: the machine's
// start decides, not the PO's due date, because the plan already took due dates into account.

export type Urgency = "now" | "soon" | "later" | "waiting" | "given";
export interface AskJob { id: string; start: number; end: number; state: JobState; machine: string; lines: JobLine[]; stock: Record<string, number>; short: { code: string; qty: number }[] }

export const canAsk = (j: Pick<AskJob, "state">) => j.state === "ask" || j.state === "more";

/** now: running and not asked. soon: starts within 24 hours. waiting: with the store. */
export function urgencyOf(j: Pick<AskJob, "state" | "start">, now: number): Urgency {
  if (j.state === "given") return "given";
  if (!canAsk(j)) return "waiting";
  return j.start <= now ? "now" : j.start < now + DAY ? "soon" : "later";
}

export type SuggestionKey = "now" | "soon" | "changed" | "ahead";
export interface Suggestion<J> { key: SuggestionKey; jobs: J[] }

/** Ready-made requests, most urgent first. Each job is in one at most, so sending them all never asks twice. */
export function suggestRequests<J extends AskJob>(jobs: J[], now: number): Suggestion<J>[] {
  const ask = jobs.filter(canAsk).sort((a, b) => a.start - b.start), first = ask.filter((j) => j.state === "ask");
  const all: Suggestion<J>[] = [
    { key: "now", jobs: first.filter((j) => j.start <= now) },
    { key: "soon", jobs: first.filter((j) => j.start > now && j.start < now + DAY) },
    { key: "changed", jobs: ask.filter((j) => j.state === "more") },
    { key: "ahead", jobs: first.filter((j) => j.start >= now + DAY && j.start < now + 2 * DAY) },
  ];
  return all.filter((s) => s.jobs.length > 0);
}

export interface MaterialTotal { itemId: string; code: string; name: string; category: string; uom: string; qty: number; stock: number; short: number; jobs: number }
const r2 = (n: number) => Math.round(n * 100) / 100;

/** What several jobs ask for, material by material: the ones the stores are short of first, then resin and masterbatch by weight, then pieces by how many jobs share them. */
export function askTotals(jobs: AskJob[]): MaterialTotal[] {
  const by = new Map<string, MaterialTotal>();
  for (const j of jobs) for (const { line, ask } of j.lines) {
    if (ask <= 0) continue;
    const t = by.get(line.itemId) ?? { itemId: line.itemId, code: line.code, name: line.name, category: line.category, uom: line.uom, qty: 0, stock: j.stock[line.itemId] ?? 0, short: 0, jobs: 0 };
    t.qty = r2(t.qty + ask); t.jobs += 1;
    t.short = r2(t.short + (j.short.find((s) => s.code === line.code)?.qty ?? 0));
    by.set(line.itemId, t);
  }
  return [...by.values()].sort((a, b) => Number(b.short > 0) - Number(a.short > 0) || Number(b.uom === "KG") - Number(a.uom === "KG") || (a.uom === "KG" ? b.qty - a.qty : b.jobs - a.jobs) || a.code.localeCompare(b.code, "en", { numeric: true }));
}
