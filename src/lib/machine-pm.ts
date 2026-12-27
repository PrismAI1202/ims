// Preventive maintenance of a press: due every N days and/or every N hours of running, whichever comes first. Pure, so the Moulds &
// Machines screen, the inbox and the tests share it. Running hours are the machine's jobs on the plan since the last PM.

export const DEFAULT_MACHINE_PM_CHECKS = [
  "Check hydraulic oil level and look for leaks",
  "Clean or change the oil and suction filters",
  "Grease the toggle, tie bars and platen guides",
  "Check heater bands and thermocouples",
  "Check the safety gate, interlocks and emergency stop",
  "Clean the cooling water filters and check the oil cooler",
] as const;

export type MachinePmState = "NONE" | "OK" | "DUE_SOON" | "OVERDUE";
export interface MachinePmPlan { everyDays: number | null; everyHours: number | null }
export interface MachinePmStatus { state: MachinePmState; daysLeft: number | null; hoursLeft: number | null; text: string }

const DAY_MS = 86_400_000;

/**
 * Where a press stands against its PM plan. `since` is the last PM (else when the plan was set); `hoursRun` is the running since then.
 * Due soon in the last 15% of either interval (at least a day, or 8 running hours).
 */
export function machinePmStatus(plan: MachinePmPlan, since: number | null, hoursRun: number, now: number): MachinePmStatus {
  if (!plan.everyDays && !plan.everyHours) return { state: "NONE", daysLeft: null, hoursLeft: null, text: "No PM plan" };
  const from = since ?? now;
  const daysLeft = plan.everyDays ? Math.floor(plan.everyDays - (now - from) / DAY_MS) : null;
  const hoursLeft = plan.everyHours ? Math.round(plan.everyHours - hoursRun) : null;
  const over = (daysLeft !== null && daysLeft < 0) || (hoursLeft !== null && hoursLeft <= 0);
  const soon = (daysLeft !== null && daysLeft <= Math.max(1, Math.round(plan.everyDays! * 0.15)))
    || (hoursLeft !== null && hoursLeft <= Math.max(8, Math.round(plan.everyHours! * 0.15)));
  const parts = [
    daysLeft === null ? null : daysLeft < 0 ? `${-daysLeft} day${daysLeft === -1 ? "" : "s"} over` : daysLeft === 0 ? "due today" : `in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
    hoursLeft === null ? null : hoursLeft <= 0 ? `${-hoursLeft} run h over` : `in ${hoursLeft} run h`,
  ].filter(Boolean);
  const text = over ? `Overdue: ${parts.filter((p) => p!.includes("over")).join(", ")}` : `Due ${parts.join(" or ")}${parts.length > 1 ? ", whichever first" : ""}`;
  return { state: over ? "OVERDUE" : soon ? "DUE_SOON" : "OK", daysLeft, hoursLeft, text };
}

/** Hours `runs` cover between `from` and `to` (ms), each run counted only for its part inside the window. */
export function hoursBetween(runs: { start: number; end: number }[], from: number, to: number): number {
  const ms = runs.reduce((a, r) => a + Math.max(0, Math.min(r.end, to) - Math.max(r.start, from)), 0);
  return Math.round((ms / 3_600_000) * 10) / 10;
}

/** The checklist as steps: the machine's own lines, else the standard list. */
export const pmChecksOf = (text: string | null | undefined): string[] => {
  const own = (text ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  return own.length ? own : [...DEFAULT_MACHINE_PM_CHECKS];
};
