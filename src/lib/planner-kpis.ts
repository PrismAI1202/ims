import type { Tone } from "@/components/ui/tones";

// The Planner's daily KPIs on Home. Pure: the loader (server/services/planner-kpis.ts) gathers the numbers, this decides what each
// tile says, its colour, and whether it "needs you". Red tiles are the planner's to-do list and come first.

export interface KpiDemand { type: string; dueDate: Date; qty: number; shippedQty: number }
export interface MachineWeek { code: string; jobDays: number; blockedDays: number; days: number }

export interface KpiInputs {
  now: Date;
  demand: KpiDemand[];           // customer demand lines, any due date
  unplannedParts: number;        // parts with firm demand not yet covered by planned machine days
  latePos: number;               // supplier POs with a line past its expected date and not fully received
  /** Materials to buy, as the screen opens (the menu's number): up to `by`, how many of them the next 7 days need, and how many are late to order. */
  toBuy: { count: number; week: number; late: number; by: Date };
  machines: MachineWeek[];       // the next 7 days, per active machine
}

export type KpiKey = "overdue" | "due-week" | "to-buy" | "late-po" | "machines";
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
  const buy = inp.toBuy, by = buy.by.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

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
      key: "to-buy", label: `Materials to buy by ${by}`, value: n(buy.count), href: "/mrp",
      sub: !buy.count ? "Stock and open orders are enough" : buy.week === buy.count ? "All needed in the next 7 days" : buy.week ? `${n(buy.week)} of them needed in the next 7 days` : buy.late ? `${n(buy.late)} late to order` : "None needed in the next 7 days",
      tone: buy.week || buy.late ? "danger" : buy.count ? "warn" : "ok", needsYou: buy.week > 0 || buy.late > 0,
    },
    {
      key: "late-po", label: "Overdue supplier POs", value: n(inp.latePos), href: "/orders?kind=po&state=overdue",
      sub: inp.latePos ? "Past expected date, not fully received" : "All on time",
      tone: inp.latePos ? "danger" : "ok", needsYou: inp.latePos > 0,
    },
    {
      key: "machines", label: "Machine load, next 7 days", value: `${load.pct}%`, href: "/planning",
      sub: `${load.idle} of ${inp.machines.length} machines idle`, tone: "info", needsYou: false,
    },
  ];
  // Needs-you tiles first; the sort is stable, so each group keeps the order above.
  return [...tiles.filter((t) => t.needsYou), ...tiles.filter((t) => !t.needsYou)];
}
