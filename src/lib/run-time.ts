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

/** What the table shows: seconds to two places, parts an hour to one. */
export const showSec = (n: number | null) => (n === null || !(n > 0) ? "" : String(round(n, 2)));
export const showPerHour = (n: number | null) => (n === null || !(n > 0) ? "" : String(round(n, 1)));

export interface RunTimeInput { cavities: number; secPerPart: number; setupMin: number | null }

/** Why a run time can't be saved, or null. Field names match the table's inputs. */
export function runTimeProblem(i: RunTimeInput): { message: string; fields: string[] } | null {
  if (!(Number.isInteger(i.cavities) && i.cavities >= 1 && i.cavities <= 256)) return { message: "Cavities must be a whole number from 1 to 256.", fields: ["cavities"] };
  if (!(Number.isFinite(i.secPerPart) && i.secPerPart > 0)) return { message: "Enter the parts per hour.", fields: ["perHour"] };
  if (cycleOf(i.secPerPart, i.cavities) > MAX_CYCLE_SEC) return { message: "One shot can't take more than an hour. Check the parts per hour.", fields: ["perHour"] };
  if (i.setupMin !== null && !(Number.isInteger(i.setupMin) && i.setupMin >= 0 && i.setupMin <= MAX_SETUP_MIN)) return { message: "Setup must be whole minutes from 0 to 1,440.", fields: ["setupMin"] };
  return null;
}
