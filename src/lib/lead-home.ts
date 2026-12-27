import type { KpiTile } from "@/components/home/kpi-tiles";
import type { JobState } from "./job-materials";
import { qtyBetween, type PlanRun } from "./machine-plan";
import { DAY, MIN } from "./plant-time";

// The production lead's My work, as pure functions: the tiles, and what each machine is doing now and next. The loader
// (server/services/lead-home.ts) gathers the plan, the bookings and the material requests.

export interface LeadJob { id: string; start: number; part: string; po: string; state: JobState; short: number }
/** Good parts booked on one machine for one part. */
export interface LeadBooking { machineId: string; fgItemId: string; at: number; good: number; reject: number }
export interface LeadNow {
  id: string; kind: PlanRun["kind"]; part: string; po: string | null; end: number; qty: number; booked: number;
  due: number;                // parts the plan had made one shift ago, so a booking for them should be in by now
  behind: boolean; /** Its time has come, but nobody pressed Start and no parts are booked. */ notStarted: boolean; state: JobState | null;
}
export interface LeadNext { id: string; kind: PlanRun["kind"]; part: string; start: number; setupMin: number; qty: number; state: JobState | null; short: number }
export interface LeadMachine { id: string; code: string; now: LeadNow | null; next: LeadNext | null }

const KIND = { PM: "Maintenance", TRIAL: "Trial" } as const;

/** Every machine with what it runs now and next (within 7 days): running ones first, then by when they start; idle ones last. */
export function leadMachines(inp: {
  now: number; shiftMin: number; machines: { id: string; code: string }[]; runs: PlanRun[]; jobs: LeadJob[]; partName: (fgItemId: string) => string; booked: LeadBooking[]; /** Jobs someone pressed Start on. */ started: ReadonlySet<string>;
}): LeadMachine[] {
  const jobs = new Map(inp.jobs.map((j) => [j.id, j]));
  const name = (r: PlanRun) => (r.kind === "JOB" ? (r.fgItemId ? inp.partName(r.fgItemId) : "Job") : KIND[r.kind]);
  const rows = inp.machines.map((m): LeadMachine => {
    const runs = inp.runs.filter((r) => r.machineId === m.id && r.end > inp.now && r.start < inp.now + 7 * DAY).sort((a, b) => a.start - b.start);
    const cur = runs.find((r) => r.start <= inp.now), next = runs.find((r) => r.start > inp.now);
    const now = cur ? (() => {
      const booked = inp.booked.filter((b) => b.machineId === m.id && b.fgItemId === cur.fgItemId && b.at >= cur.start).reduce((a, b) => a + b.good, 0);
      const notStarted = cur.kind === "JOB" && booked === 0 && !inp.started.has(cur.id);
      const due = qtyBetween(cur, cur.start, inp.now - inp.shiftMin * MIN), job = jobs.get(cur.id);
      // Parts are booked once a shift, and a little under the plan is normal.
      return { id: cur.id, kind: cur.kind, part: name(cur), po: job?.po ?? null, end: cur.end, qty: cur.qty ?? 0, booked, due, behind: !notStarted && due > 0 && booked < due * 0.9, notStarted, state: job?.state ?? null };
    })() : null;
    const job = next && jobs.get(next.id);
    return { id: m.id, code: m.code, now, next: next ? { id: next.id, kind: next.kind, part: name(next), start: next.start, setupMin: next.setupMin, qty: next.qty ?? 0, state: job?.state ?? null, short: job?.short ?? 0 } : null };
  });
  const rank = (m: LeadMachine) => (m.now ? 0 : m.next ? m.next.start : Infinity);
  return rows.sort((a, b) => { const x = rank(a), y = rank(b); return (x === y ? 0 : x - y) || a.code.localeCompare(b.code, "en", { numeric: true }); });
}

const n = (x: number) => x.toLocaleString("en-IN");
const notAsked = (j: LeadJob) => j.state === "ask" || j.state === "more";

/** Red tiles are the lead's own work and come first. A shortage is the planner's to solve, so it warns without asking for anything. */
export function leadKpis(inp: {
  now: number; jobs: LeadJob[]; machines: LeadMachine[]; today: { good: number; reject: number }; moulds: { overdue: number; soon: number };
}): KpiTile[] {
  const toAsk = inp.jobs.filter(notAsked), soon = toAsk.filter((j) => j.start < inp.now + DAY).length, later = toAsk.length - soon;
  const behind = inp.machines.filter((m) => m.now?.behind), idle = inp.machines.filter((m) => m.now?.notStarted), running = inp.machines.filter((m) => m.now?.kind === "JOB" && !m.now.notStarted).length;
  const some = (ms: LeadMachine[]) => `${ms.map((m) => m.code).slice(0, 4).join(", ")}${ms.length > 4 ? ` and ${ms.length - 4} more` : ""}`;
  const short = inp.jobs.filter((j) => j.short > 0).length;
  const made = inp.today.good + inp.today.reject;
  const tiles: KpiTile[] = [
    {
      key: "ask", label: "Material to ask for", value: n(soon), href: "/requests?show=ask", tone: soon ? "danger" : "ok", needsYou: soon > 0,
      sub: soon ? `Jobs running or starting in 24 hours${later ? `, ${n(later)} more this week` : ""}` : later ? `Next 24 hours covered, ${n(later)} later this week` : "Asked for every planned job",
    },
    {
      key: "behind", label: "Behind the plan", value: n(behind.length + idle.length), href: "/production", tone: behind.length + idle.length ? "danger" : "ok", needsYou: behind.length + idle.length > 0,
      sub: behind.length + idle.length ? [behind.length && `${some(behind)}: book production or log a stop`, idle.length && `${some(idle)}: not started`].filter(Boolean).join(". ") : running ? `${n(running)} running, bookings up to date` : "No job is running",
    },
    {
      key: "moulds", label: inp.moulds.overdue ? "Moulds overdue for service" : "Moulds due for service", value: n(inp.moulds.overdue || inp.moulds.soon), href: "/maintenance",
      sub: inp.moulds.overdue ? `By shot count${inp.moulds.soon ? `, ${n(inp.moulds.soon)} more due soon` : ""}` : inp.moulds.soon ? "Due soon, none overdue" : "All in date",
      tone: inp.moulds.overdue ? "danger" : inp.moulds.soon ? "warn" : "ok", needsYou: inp.moulds.overdue > 0,
    },
    {
      key: "short", label: "Jobs short of material", value: n(short), href: "/requests?show=all", tone: short ? "warn" : "ok", needsYou: false,
      sub: short ? "The store can't cover them yet, next 7 days" : "The store covers the next 7 days",
    },
    {
      key: "made", label: "Good parts today", value: n(inp.today.good), href: "/production", tone: "neutral", needsYou: false,
      sub: made ? `${n(inp.today.reject)} rejected (${((inp.today.reject / made) * 100).toFixed(1)}%)` : "Nothing booked yet today",
    },
  ];
  return [...tiles.filter((t) => t.needsYou), ...tiles.filter((t) => !t.needsYou)];
}
