import type { Tone } from "@/components/ui/tones";

// The Planner's daily KPIs on Home. Pure: the loader (server/services/planner-kpis.ts) gathers the numbers, this decides what each
// tile says, its colour, and whether it "needs you". Red tiles are the planner's to-do list and come first.

export interface KpiDemand { type: string; dueDate: Date; qty: number; shippedQty: number }
export interface MachineWeek { code: string; jobDays: number; blockedDays: number; days: number }

export interface KpiInputs {
  now: Date;
  demand: KpiDemand[];           // customer demand lines, any due date
  unplannedParts: number;        // parts with firm demand not yet covered by planned machine days
  short: { count: number; runOut: number }; // materials to buy for the next 7 days, as the list lists them; how many of them stock + open POs run out of (the rest go below their safe level)
  latePos: number;               // supplier POs with a line past its expected date and not fully received
  toBuy: { count: number; late: number }; // materials to buy as Materials to buy opens (the menu's number); how many are late to order
  machines: MachineWeek[];       // the next 7 days, per active machine
}

export type KpiKey = "overdue" | "due-week" | "short" | "late-po" | "to-buy" | "machines";
export interface Kpi { key: KpiKey; label: string; value: string; sub: string; tone: Tone; needsYou: boolean; href: string }

const DAY = 86_400_000;
const n = (x: number) => x.toLocaleString("en-IN");
const toShip = (d: KpiDemand) => Math.max(d.qty - d.shippedQty, 0);

export interface MachineLoad { pct: number; idle: number; rows: (MachineWeek & { pct: number })[] }

/** Planned job days over the days each machine is free to run (PM and trial days are not free), overall and per machine. */
export function machineLoad(machines: MachineWeek[]): MachineLoad {
  const pctOf = (job: number, free: number) => (free > 0 ? Math.round((job / free) * 100) : 0);
  const rows = machines.map((m) => ({ ...m, pct: pctOf(m.jobDays, m.days - m.blockedDays) }));
  const job = machines.reduce((a, m) => a + m.jobDays, 0);
  const free = machines.reduce((a, m) => a + m.days - m.blockedDays, 0);
  return { pct: pctOf(job, free), idle: machines.filter((m) => m.jobDays === 0).length, rows };
}

export function buildPlannerKpis(inp: KpiInputs): Kpi[] {
  const today = Date.UTC(inp.now.getUTCFullYear(), inp.now.getUTCMonth(), inp.now.getUTCDate());
  const open = inp.demand.filter((d) => (d.type === "FIRM" || d.type === "SPOT") && toShip(d) > 0);
  const overdue = open.filter((d) => d.dueDate.getTime() < today);
  const week = open.filter((d) => d.dueDate.getTime() >= today && d.dueDate.getTime() <= today + 7 * DAY);
  const pcs = (list: KpiDemand[]) => n(list.reduce((a, d) => a + toShip(d), 0));
  const load = machineLoad(inp.machines);

  const tiles: Kpi[] = [
    {
      key: "overdue", label: "Overdue deliveries", value: n(overdue.length), href: "/orders?kind=demand&state=overdue",
      sub: overdue.length ? `${pcs(overdue)} pcs past due, not shipped` : "Nothing past due",
      tone: overdue.length ? "danger" : "ok", needsYou: overdue.length > 0,
    },
    {
      key: "due-week", label: "Due in next 7 days", value: n(week.length), href: "/planning",
      sub: `${pcs(week)} pcs to ship${inp.unplannedParts ? ` · ${n(inp.unplannedParts)} parts not on a machine` : ""}`,
      tone: inp.unplannedParts ? "danger" : "neutral", needsYou: inp.unplannedParts > 0,
    },
    {
      key: "short", label: "Material short (7 days)", value: n(inp.short.count), href: "/mrp?horizon=7",
      sub: [inp.short.runOut && `${n(inp.short.runOut)} will run out`, inp.short.count > inp.short.runOut && `${n(inp.short.count - inp.short.runOut)} below the safe level`].filter(Boolean).join(", ") || "Stock + open POs cover the orders due",
      tone: inp.short.runOut ? "danger" : inp.short.count ? "warn" : "ok", needsYou: inp.short.runOut > 0,
    },
    {
      key: "late-po", label: "Overdue supplier POs", value: n(inp.latePos), href: "/orders?kind=po&state=overdue",
      sub: inp.latePos ? "Past expected date, not fully received" : "All on time",
      tone: inp.latePos ? "danger" : "ok", needsYou: inp.latePos > 0,
    },
    {
      key: "to-buy", label: "Items to buy", value: n(inp.toBuy.count), href: "/mrp",
      sub: inp.toBuy.late ? `To the end of next month, ${n(inp.toBuy.late)} late to order` : inp.toBuy.count ? "To the end of next month, none late" : "Stock + open POs cover the plan",
      tone: inp.toBuy.late ? "danger" : inp.toBuy.count ? "warn" : "ok", needsYou: inp.toBuy.late > 0,
    },
    {
      key: "machines", label: "Machine load, next 7 days", value: `${load.pct}%`, href: "/planning",
      sub: `${load.idle} of ${inp.machines.length} machines idle`, tone: "info", needsYou: false,
    },
  ];
  // Needs-you tiles first; the sort is stable, so each group keeps the order above.
  return [...tiles.filter((t) => t.needsYou), ...tiles.filter((t) => !t.needsYou)];
}
