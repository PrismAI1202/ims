// The plant's clock. The machine plan is in hours, so it needs the plant's own day (India, UTC+5:30, no daylight saving), not UTC's.

const OFFSET = 330 * 60_000;
export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const two = (n: number) => String(n).padStart(2, "0");
const local = (ms: number) => new Date(ms + OFFSET);

/** The plant's date at a moment: "2026-12-21". */
export const plantDay = (ms: number) => local(ms).toISOString().slice(0, 10);
/** Midnight at the plant, as a moment. */
export const dayStart = (day: string) => Date.parse(`${day}T00:00:00.000Z`) - OFFSET;
/** The end of a due date: a job is on time when it finishes before this. */
export const dueEnd = (day: string) => dayStart(day) + DAY;
/** For `<input type="datetime-local">`: "2026-12-21T08:30". */
export const toInput = (ms: number) => local(ms).toISOString().slice(0, 16);
export const fromInput = (s: string): number | null => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
  const t = Date.parse(`${s.slice(0, 16)}:00.000Z`);
  return Number.isNaN(t) ? null : t - OFFSET;
};

export const fmtTime = (ms: number) => { const d = local(ms); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };
/** "Mon 21 Dec" */
export const fmtDay = (ms: number) => { const d = local(ms); return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
/** "21 Dec" from a date */
export const fmtDate = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
/** "Mon 21 Dec, 08:30" */
export const fmtMoment = (ms: number) => `${fmtDay(ms)}, ${fmtTime(ms)}`;
/** "2 h 10 min", "45 min", "3 d 4 h" */
export function fmtDuration(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), rest = m % 60;
  if (h < 48) return rest ? `${h} h ${rest} min` : `${h} h`;
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${h / 24} d`;
}

/** A date with an optional time as people type it: 2026-12-21, 21/12/2026 08:30, 21-12-2026 8:30 PM. Day first, as Indian plants write it. */
export function parseMoment(text: string): { ms: number; hasTime: boolean } | null {
  const s = text.trim();
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/) ?? s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(.*)$/);
  if (!m) return null;
  const [y, mo, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
  const day = `${y}-${two(Number(mo))}-${two(Number(d))}`;
  const check = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== day) return null; // rejects 31/02
  const rest = m[4].trim().replace(/^[T,]\s*/i, "");
  if (!rest) return { ms: dayStart(day), hasTime: false };
  const t = rest.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?Z?)?\s*(am|pm)?$/i);
  if (!t || (!t[2] && !t[3])) return null;
  let h = Number(t[1]);
  const min = Number(t[2] ?? 0), half = t[3]?.toLowerCase();
  if (half && (h < 1 || h > 12)) return null;
  if (half === "pm" && h < 12) h += 12;
  if (half === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return { ms: dayStart(day) + h * HOUR + min * MIN, hasTime: true };
}
