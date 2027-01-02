import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { num } from "@/components/partners/format";
import { urgencyOf } from "@/lib/ask-plan";
import { JOB_STATE } from "@/lib/job-materials";
import { DAY, dayStart, fmtDay, fmtMoment, fmtTime, plantDay } from "@/lib/plant-time";
import type { JobRow } from "@/server/services/job-materials";
import { LEGEND, LOOK } from "./wording";

const DAYS = 7;

/** What each machine runs from now on for 7 days, coloured by whether its material was asked for. Opens a job; the planner's board moves them. */
export function JobTimeline({ jobs, idle, now, open }: { jobs: JobRow[]; idle: string[]; now: number; open: (id: string) => string }) {
  const t0 = now, t1 = t0 + DAYS * DAY, pct = (t: number) => ((Math.min(Math.max(t, t0), t1) - t0) / (t1 - t0)) * 100;
  const midnights = Array.from({ length: DAYS }, (_, i) => dayStart(plantDay(t0 + (i + 1) * DAY)));
  const starts = [t0, ...midnights];
  const machines = [...new Set(jobs.map((j) => j.machine))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return (
    <section className="space-y-3" aria-labelledby="timeline">
      <div>
        <h2 id="timeline" className="font-display text-lg font-bold">What runs when</h2>
        <p className="text-sm text-ink-2">The planner&apos;s machine plan for the next 7 days. Tap a job to see or change what it needs.</p>
      </div>
      <div className="overflow-x-auto rounded-[10px] border border-line bg-surface" tabIndex={0} role="region" aria-label="Machine timeline">
        <div className="min-w-[1120px]">
          <div className="flex border-b border-line">
            <div className="sticky left-0 z-20 w-16 flex-none border-r border-line bg-surface px-2.5 pt-2 text-[13px] font-semibold text-ink-2 md:w-48"><span className="hidden md:inline">Running now</span></div>
            <div className="relative h-9 flex-1 overflow-hidden">
              {starts.map((t, i) => {
                const width = pct(starts[i + 1] ?? t1) - pct(t);
                return <span key={t} style={{ left: `${pct(t)}%`, width: `${width}%` }} className={cn("absolute inset-y-0 truncate border-l border-line px-2 pt-2 text-[13px] font-semibold first:border-l-0", plantDay(t) === plantDay(now) ? "text-primary-ink" : "text-ink-2")}>{width > 4 && (plantDay(t) === plantDay(now) ? "Today" : fmtDay(t))}</span>;
              })}
            </div>
          </div>
          {machines.map((m) => {
            const on = jobs.find((j) => j.machine === m && j.running);
            return (
            <div key={m} className="flex border-b border-line last:border-b-0">
              <div className="sticky left-0 z-20 flex w-16 flex-none flex-col justify-center border-r border-line bg-surface px-2.5 text-sm md:w-48">
                <span className="font-semibold">{m}</span>
                {/* A job about to end is too narrow on the timeline for its name. */}
                <span className="hidden truncate text-xs text-ink-2 md:block" title={on?.part.name}>{on ? on.part.name : "Nothing running"}</span>
                {on && <span className="hidden text-xs text-ink-3 md:block">until {fmtMoment(on.end)}</span>}
              </div>
              <div className="relative h-16 flex-1 overflow-hidden">
                {midnights.map((t) => <span key={t} aria-hidden style={{ left: `${pct(t)}%` }} className="absolute inset-y-0 w-px bg-line" />)}
                {jobs.filter((j) => j.machine === m && j.start < t1 && j.end > t0).map((j) => {
                  const state = JOB_STATE[j.state].label, when = j.running ? plantDay(j.end) === plantDay(now) ? `Until ${fmtTime(j.end)}` : `Until ${fmtMoment(j.end)}` : fmtTime(j.start), short = j.short.length > 0 && j.state !== "given";
                  const about = `${m}, ${j.part.name}, ${num(j.qty)} parts, ${fmtMoment(j.start)} to ${fmtMoment(j.end)}. Material: ${state.toLowerCase()}${short ? `, stores short of ${j.short.map((s) => s.code).join(", ")}` : ""}`;
                  return (
                    <Link key={j.id} href={open(j.id)} scroll={false} prefetch={false} title={about} aria-label={about} style={{ left: `${pct(j.start)}%`, width: `calc(${pct(j.end) - pct(j.start)}% - 2px)` }}
                      className={cn("@container absolute inset-y-1.5 min-w-1 overflow-hidden rounded-md border leading-tight hover:brightness-95 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-focus", LOOK[urgencyOf(j, now)].bar)}>
                      <span className="hidden px-1.5 pt-1.5 @min-[3rem]:block">
                        <span className="flex items-center gap-1 text-[13px] font-semibold">{short && <TriangleAlert size={13} aria-hidden className="flex-none text-danger-ink" />}<span className="truncate">{j.part.name}</span></span>
                        <span className="block truncate pt-0.5 text-xs">{when}, {state.toLowerCase()}</span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
            );
          })}
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-ink-2" aria-label="What the colours mean">
        {LEGEND.map(([k, label]) => <li key={k} className="flex items-center gap-1.5"><span aria-hidden className={cn("size-3.5 rounded border", LOOK[k].bar)} />{label}</li>)}
        <li className="flex items-center gap-1.5"><TriangleAlert size={14} aria-hidden className="text-danger-ink" />Stores are short</li>
        {idle.length > 0 && <li className="text-ink-3">Nothing planned: {idle.join(", ")}</li>}
      </ul>
    </section>
  );
}
