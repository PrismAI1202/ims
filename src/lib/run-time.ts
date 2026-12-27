// How fast a mould makes parts, in the three ways people say it. Pure, shared by the Moulds & Machines table (live, in the browser)
// and the server (services/run-times.ts). What is stored is seconds per shot (one cycle fills every cavity), so changing the
// mould's cavities (in its details; a blocked cavity) changes the parts an hour and leaves the cycle as it was.
//   seconds per part = cycle ÷ cavities
//   parts per hour   = 3600 ÷ seconds per part

/** Columns of the run times table, shared by its header (server) and its rows (client). */
export const RUN_GRID = "grid items-center gap-x-3 gap-y-2 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.2fr)_4.5rem_7.5rem_5.5rem_5.5rem_6.5rem]";

export const HOUR_SEC = 3600;
export const MAX_CYCLE_SEC = 3600;
export const MAX_SETUP_MIN = 1440;

const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

export const perHourOf = (secPerPart: number) => (secPerPart > 0 ? HOUR_SEC / secPerPart : 0);
export const secPerPartOf = (perHour: number) => (perHour > 0 ? HOUR_SEC / perHour : 0);
export const cycleOf = (secPerPart: number, cavities: number) => secPerPart * cavities;

/** What the table shows: seconds to two places, parts an hour to two, so what was typed is what comes back. */
export const showSec = (n: number | null) => (n === null || !(n > 0) ? "" : String(round(n, 2)));
export const showPerHour = (n: number | null) => (n === null || !(n > 0) ? "" : String(round(n, 2)));

export interface RunTimeInput { cavities: number; secPerPart: number; setupMin: number | null }

/** Why a run time can't be saved, or null. Field names match the table's inputs. */
export function runTimeProblem(i: RunTimeInput): { message: string; fields: string[] } | null {
  if (!(Number.isInteger(i.cavities) && i.cavities >= 1 && i.cavities <= 256)) return { message: "Cavities must be a whole number from 1 to 256.", fields: ["cavities"] };
  if (!(Number.isFinite(i.secPerPart) && i.secPerPart > 0)) return { message: "Enter the parts per hour.", fields: ["perHour"] };
  if (cycleOf(i.secPerPart, i.cavities) > MAX_CYCLE_SEC) return { message: "One shot can't take more than an hour. Check the parts per hour.", fields: ["perHour"] };
  if (i.setupMin !== null && !(Number.isInteger(i.setupMin) && i.setupMin >= 0 && i.setupMin <= MAX_SETUP_MIN)) return { message: "Setup must be whole minutes from 0 to 1,440.", fields: ["setupMin"] };
  return null;
}

/** A mould's parts per hour where it is set: "Default" (its own time) first, then each machine with a time of its own, by code. */
export interface MachineRate { machine: string | null; perHour: number } // machine null = the default (the mould's own)
export function ratesOf(m: { cavities: number; idealCycleSec: unknown; runTimes?: { cycleSec: unknown; machine: { code: string } }[] }): MachineRate[] {
  const per = (cycle: unknown) => { const c = cycle === null || cycle === undefined ? 0 : Number(cycle); return c > 0 && m.cavities > 0 ? Math.round(HOUR_SEC * m.cavities / c) : 0; };
  const own = per(m.idealCycleSec);
  const machines = (m.runTimes ?? []).map((t) => ({ machine: t.machine.code, perHour: per(t.cycleSec) })).filter((r) => r.perHour > 0)
    .sort((a, b) => a.machine.localeCompare(b.machine, "en", { numeric: true }));
  return [...(own ? [{ machine: null, perHour: own }] : []), ...machines];
}
/** "300 an hour default · M-1: 400", or "M-1: 400 an hour · M-2: 350" when the mould has no time of its own; "" when none is set. */
export function ratesText(rates: MachineRate[]): string {
  const n = (x: number) => x.toLocaleString("en-IN");
  return rates.map((r, i) => r.machine === null ? `${n(r.perHour)} an hour default` : `${r.machine}: ${n(r.perHour)}${i === 0 ? " an hour" : ""}`).join(" · ");
}
