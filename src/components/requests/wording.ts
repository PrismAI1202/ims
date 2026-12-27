import { num } from "@/components/partners/format";
import { BOM_STAGES } from "@/server/services/bom-math";
import type { RequestLine } from "@/lib/job-materials";
import type { SuggestionKey, Urgency } from "@/lib/ask-plan";
import { fmtDuration, MIN } from "@/lib/plant-time";
import type { JobRow } from "@/server/services/job-materials";

export const unit = (uom: string, n: number) => (uom === "NOS" ? (n === 1 ? "pc" : "pcs") : uom.toLowerCase());
export const amount = (n: number, uom: string) => `${num(n)} ${unit(uom, n)}`;
/** "in 3 h 20 min", to the minute under an hour, then to 5 minutes, then to the hour. */
export function inTime(at: number, now: number): string {
  const m = Math.max(1, Math.round((at - now) / MIN)), step = m < 60 ? 1 : m < 600 ? 5 : 60;
  return `in ${fmtDuration(Math.round(m / step) * step)}`;
}

/** Colour follows urgency the same way on the timeline and in the list. Every use has words beside it. */
export const LOOK: Record<Urgency, { title: string; hint: string; bar: string; edge: string }> = {
  now: { title: "Running without a request", hint: "The machine needs this now.", bar: "border-danger-ink/60 bg-danger-bg text-danger-ink", edge: "border-l-danger" },
  soon: { title: "Starts in the next 24 hours", hint: "Ask now so it is at the machine in time.", bar: "border-warn-ink/50 bg-warn-bg text-warn-ink", edge: "border-l-warn-ink" },
  later: { title: "Later this week", hint: "No hurry. Plans can still move.", bar: "border-border-strong bg-surface text-ink-2", edge: "border-l-border-strong" },
  waiting: { title: "Waiting for the store", hint: "Asked for, not all issued yet.", bar: "border-primary/40 bg-primary-soft text-primary-ink", edge: "border-l-primary" },
  given: { title: "Issued", hint: "The store has issued everything asked for.", bar: "border-ok-ink/40 bg-ok-bg text-ok-ink", edge: "border-l-ok" },
};
export const LEGEND: [Urgency, string][] = [["now", "Running, not asked"], ["soon", "Starts in 24 hours, not asked"], ["later", "Later, not asked"], ["waiting", "Waiting for the store"], ["given", "Issued"]];

const jobs = (n: number) => (n === 1 ? "1 job" : `${num(n)} jobs`);
/** Why each suggestion is made, in words. */
export function suggestionText(key: SuggestionKey, list: JobRow[], now: number): { title: string; why: string } {
  const n = list.length, one = n === 1;
  if (key === "now") return { title: `${jobs(n)} running without a request`, why: `${one ? "The machine needs" : "The machines need"} this material now.` };
  if (key === "soon") return { title: `${jobs(n)} ${one ? "starts" : "start"} in the next 24 hours`, why: `${one ? "It starts" : `The first is ${list[0].machine}, which starts`} ${inTime(list[0].start, now)}.` };
  if (key === "changed") return { title: `The planner added parts to ${jobs(n)}`, why: "This asks only for the difference." };
  return { title: `Get ahead: ${jobs(n)} for the day after`, why: `${one ? "It starts" : `The first is ${list[0].machine}, which starts`} ${inTime(list[0].start, now)}. Not urgent yet.` };
}

/** What a slip is for: "Moulding, Packaging, some extra". Slips are never called full or partial. */
export function purposeOf(lines: Pick<RequestLine, "stage" | "qty" | "extra">[]): string {
  const own = lines.filter((l) => (l.extra ?? 0) < l.qty), extra = lines.some((l) => (l.extra ?? 0) > 0);
  const names = BOM_STAGES.filter((s) => own.some((l) => l.stage === s.key)).map((s) => s.label);
  return [...names, ...(extra ? [names.length ? "some extra" : "Extra"] : [])].join(", ");
}

/** How a request reads to whoever asked for it. */
export const REQUEST_STATUS = { OPEN: ["warn", "Waiting"], PARTIAL: ["info", "Partly issued"], ISSUED: ["ok", "Issued"], CANCELLED: ["neutral", "Cancelled"] } as const;
