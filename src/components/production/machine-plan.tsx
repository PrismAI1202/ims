"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from "lucide-react";
import type { JobLine } from "@/server/services/job-run";
import { byMachine, notGivenText, RANGES, STATUS, type DayJob, type MachineJobs, type Range } from "@/lib/production-day";
import { canAsk } from "@/lib/ask-plan";
import { JOB_STATE, type JobState } from "@/lib/job-materials";
import { stopped, waitText } from "@/lib/plan-materials";
import { DAY, dayStart, fmtDay, fmtTime, plantDay } from "@/lib/plant-time";
import { nextSort, sortRows, type SortBy, type SortState } from "@/lib/sort";
import type { FormAction } from "@/lib/action-result";
import { rowAction } from "@/components/action-button";
import { StartJob } from "@/components/production/start-job";
import { Badge, Card } from "@/components/ui";
import { cn } from "@/components/ui/cn";

type Row = DayJob<JobLine>;
/** What the row says once the slip is with the store. */
const MR_TEXT: Record<JobState, string> = { ask: "", more: "", waiting: "MR with store", part: "MR part given", given: "MR given" };
const n = (x: number) => x.toLocaleString("en-IN");
// Below xl a job is a card: the columns and the two buttons need that width beside the left panel.
const GRID = "xl:grid xl:grid-cols-[6.5rem_minmax(8rem,1.4fr)_minmax(5.5rem,1fr)_8rem_7rem_6rem_13.5rem] xl:items-center xl:gap-x-3 2xl:grid-cols-[8.5rem_minmax(9rem,1.4fr)_minmax(7rem,1fr)_8.5rem_8.5rem_8rem_15rem] 2xl:gap-x-4";
const COLUMNS = [["time", "Time"], ["job", "Job"], ["po", "For PO"], ["parts", "Parts that day"], ["made", "Made so far"], ["status", "Status"]] as const;
const sortBy: SortBy<Row> = {
  time: { of: (r) => r.from, first: "asc" }, job: { of: (r) => r.job.part, first: "asc" }, po: { of: (r) => (r.job.po === "stock" ? null : r.job.po), first: "asc" },
  parts: { of: (r) => r.parts, first: "desc" }, made: { of: (r) => r.job.made, first: "desc" }, status: { of: (r) => STATUS[r.job.status].rank, first: "asc" },
};

/** The plan under each machine, then under each day when more than one is shown. A job opens to book production, close it or change it. */
export function MachinePlan({ jobs, range, now, base, idle, asks, canRequest = false, start }: { /** Starts a job from its row, when the person may. */ start?: FormAction; jobs: JobLine[]; range: Range; now: number; base: string; idle: string[]; /** How far each job's material is, for someone who asks for it; empty for anyone else. */ asks: Record<string, JobState>; /** Whether this person asks the stores for material. */ canRequest?: boolean }) {
  const machines = useMemo(() => byMachine(jobs, range, now), [jobs, range, now]);
  const many = range === "week" || range === "past";
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set()), [all, setAll] = useState(!many);
  const [sort, setSort] = useState<SortState>({ key: "time", dir: "asc" });
  const columns = COLUMNS.map(([k, t]) => [k, k === "parts" && range === "past" ? "Planned" : t] as const);
  const days = RANGES[range].toLowerCase(), today = plantDay(now);
  const isOpen = (id: string) => all !== flipped.has(id);
  const flip = (id: string) => setFlipped((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  if (machines.length === 0) return <Card><p className="text-sm text-ink-3">{range === "past" ? "No planned jobs in the last 7 days." : `No jobs on the plan for ${range === "week" ? "the next 7 days" : days}. The planner adds them on Planning.`}</p></Card>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-2">{machines.length} machine{machines.length === 1 ? "" : "s"}, {n(jobs.length)} job{jobs.length === 1 ? "" : "s"}</p>
        <div className="flex items-center gap-2">
          <label className="text-sm text-ink-3 xl:hidden">Sort by <select value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: sortBy[e.target.value].first })} className="ml-1 min-h-11 rounded-lg border border-border-strong bg-surface px-2 text-base text-ink">{columns.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <button type="button" onClick={() => { setAll(!all); setFlipped(new Set()); }} className={rowAction("text")}>{all ? "Close all" : "Open all"}</button>
        </div>
      </div>
      <div className="overflow-clip rounded-[10px] border border-line bg-surface">
        <div className={cn("hidden border-b border-line bg-surface-sunken px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.04em] text-ink-2", GRID)}>
          {columns.map(([k, t]) => {
            const on = sort.key === k;
            return (
              <button key={k} type="button" onClick={() => setSort(nextSort(sort, k, sortBy))} aria-label={`Sort by ${t}${on ? (sort.dir === "asc" ? ", now low to high" : ", now high to low") : ""}`}
                className={cn("inline-flex cursor-pointer items-center gap-1 uppercase", (k === "parts" || k === "made") && "justify-end", on && "text-ink")}>
                {t}{!on ? <ArrowUpDown size={13} aria-hidden className="opacity-40" /> : sort.dir === "asc" ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />}
              </button>
            );
          })}
          <span />
        </div>
        {machines.map((m) => (
          <section key={m.id} aria-label={m.machine} className="border-b border-line last:border-b-0">
            <MachineHead m={m} open={isOpen(m.id)} past={range === "past"} today={today} onFlip={() => flip(m.id)} />
            {isOpen(m.id) && m.days.map((d) => (
              <div key={d.day}>
                {many && <h3 className="border-t border-line bg-surface-sunken/60 px-4 py-1.5 text-[13px] font-semibold text-ink-2">{dayName(d.day, now)} <span className="font-normal text-ink-3">{d.rows.length} job{d.rows.length === 1 ? "" : "s"}</span></h3>}
                <ul>{sortRows(d.rows, sortBy[sort.key].of, sort.dir).map((r) => <JobRow key={r.job.id} r={r} day={d.day} base={base} now={now} ask={asks[r.job.id]} canRequest={canRequest} start={start} range={range} free={!m.now && !m.due && m.next?.id === r.job.id} />)}</ul>
              </div>
            ))}
          </section>
        ))}
      </div>
      {idle.length > 0 && <p className="text-[13px] text-ink-3">{range === "past" ? "No planned jobs" : "Nothing planned"} {range === "week" ? "for the next 7 days" : range === "past" ? "in the last 7 days" : days}: {idle.join(", ")}</p>}
    </div>
  );
}

function dayName(day: string, now: number) {
  const gap = Math.round((dayStart(day) - dayStart(plantDay(now))) / DAY), date = fmtDay(dayStart(day));
  return gap === 0 ? `Today, ${date}` : gap === 1 ? `Tomorrow, ${date}` : gap === -1 ? `Yesterday, ${date}` : date;
}

/** The machine, and in a few words what it is doing, so it reads well when closed. */
function MachineHead({ m, open, past, today, onFlip }: { m: MachineJobs<JobLine>; open: boolean; past: boolean; today: string; onFlip: () => void }) {
  const at = (t: number) => `${plantDay(t) === today ? "" : `${fmtDay(t)}, `}${fmtTime(t)}`;
  return (
    <h2>
      <button type="button" aria-expanded={open} onClick={onFlip} className="flex min-h-12 w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left hover:bg-surface-sunken">
        <ChevronRight size={18} aria-hidden className={cn("flex-none text-ink-3 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
        <span className="text-base font-semibold">{m.machine}</span>
        <span className="text-sm text-ink-3">{m.jobs} job{m.jobs === 1 ? "" : "s"}</span>
        {!past && <span className="text-sm text-ink-2">{m.now ? <>Now <b className="font-semibold">{m.now.part}</b></> : m.due ? <><b className="font-semibold">{m.due.part}</b> not started, planned for {at(m.due.start)}</> : "Nothing running now"}{m.next && <>. Next <b className="font-semibold">{m.next.part}</b> at {at(m.next.start)}</>}</span>}
        <span className="ml-auto flex gap-1.5">
          {m.behind > 0 && <Badge tone="warn">Behind</Badge>}
          {m.unanswered > 0 && <Badge tone="danger">{`${m.unanswered} not marked`}</Badge>}
        </span>
      </button>
    </h2>
  );
}

/** Whether the job can run: production must know before the mould goes in. */
function Material({ j }: { j: JobLine }) {
  if (!j.needs) return null;
  if (stopped(j.needs.short)) return <span className="block text-xs font-semibold text-danger-ink">Not enough {j.needs.short.filter((s) => s.stops).map((s) => s.code).join(", ")}</span>;
  return j.needs.waits.length ? <span className="block text-xs font-medium text-warn-ink">Waits for {[...new Set(j.needs.waits.map(waitText))].join("; ")}</span> : null;
}

function JobRow({ r, day, base, now, ask, canRequest, start, range, free }: { /** The next job of a machine with nothing on it: it can start early. */ free: boolean; start?: FormAction; range: Range; r: Row; day: string; base: string; now: number; ask?: JobState; canRequest: boolean }) {
  const j = r.job, started = j.start <= now, open = (key: string) => `${base}${base.includes("?") ? "&" : "?"}${key}=${j.id}`;
  const on = (t: number) => (plantDay(t) === day ? fmtTime(t) : t === dayStart(day) + DAY ? "24:00" : `${fmtDay(t)}, ${fmtTime(t)}`);
  const due = j.status === "notStarted", given = !notGivenText(j.material);
  // One next step a row: start, book, or ask for the material. Start and booking wait for the material, so until then they aren't there.
  const canStart = !r.later && !!start && given && (due || (free && j.status === "waiting"));
  const book = !r.later && !canStart && !j.closedAt && started && given;
  const askNow = !r.later && !!ask && !j.closedAt && canAsk({ state: ask });
  // Its moulding is over; assembly and packing still take material.
  const askLater = !r.later && !ask && canRequest && j.end <= now && (j.made > 0 || !j.closedAt);
  const mrText = askNow ? "Generate MR" : askLater ? "Request material" : "";
  const mrLink = { href: open("mr"), scroll: false, "aria-label": `${mrText}, ${j.machine} ${j.part}`, title: ask === "more" ? "The planner added parts: ask for the difference" : undefined };
  const look = j.closedAt ? "View" : started ? "Open" : "Change", line = "block w-fit py-1 text-xs font-semibold hover:underline max-xl:ml-auto";
  return (
    <li className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-t border-line px-4 py-2.5 text-sm", GRID)}>
      <span className="tabular-nums max-xl:order-2 max-xl:col-span-2 max-xl:text-ink-2">{j.never ? "Never started" : `${on(r.from)} to ${on(r.to)}`}</span>
      <span className="min-w-0 max-xl:order-1"><span className="block font-semibold">{j.part}</span><span className="block truncate text-xs text-ink-3">{j.run} · {j.name}</span>{!r.later && <Material j={j} />}</span>
      <span className="max-xl:order-4"><span className="text-ink-3 xl:hidden">For </span>{j.po === "stock" ? <span className="text-ink-3">Stock</span> : j.po}</span>
      <span className="text-right tabular-nums max-xl:order-5">{n(r.parts)}<span className="text-ink-3 xl:hidden"> parts</span></span>
      <span className="tabular-nums max-xl:order-6 xl:text-right">{r.later || !started ? <span className="text-ink-3 max-xl:hidden">—</span> : <><b className="font-semibold">{n(j.made)}</b> <span className="text-ink-3">of {n(j.qty)}<span className="xl:hidden"> made</span></span></>}</span>
      <span className="max-xl:order-1 max-xl:text-right">{r.later ? <Badge>Continues</Badge> : <Badge tone={STATUS[j.status].tone}>{STATUS[j.status].label}</Badge>}
        {!r.later && ask && !j.closedAt && !askNow && <Link href={open("mr")} scroll={false} aria-label={`MR slip, ${j.machine} ${j.part}: ${JOB_STATE[ask].label}`} className={cn(line, ask === "given" ? "text-ok-ink" : "text-info-ink")}>{MR_TEXT[ask]}</Link>}
        {mrText && (canStart || book) && <Link {...mrLink} className={cn(line, "text-info-ink")}>{mrText}</Link>}
      </span>
      {!r.later && (
        <span className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-2 max-xl:order-7 max-xl:col-span-2 max-xl:pt-1 sm:grid-cols-[8.5rem_4.5rem] sm:justify-end">
          {canStart ? <StartJob job={j} range={range} action={start!} early={!due} small />
            : book ? <Link href={open("job")} scroll={false} aria-label={`Book production, ${j.machine} ${j.part}`} className={rowAction("soft", "w-full")}>Book production</Link>
            : mrText ? <Link {...mrLink} className={rowAction(askNow ? "soft" : "text", "w-full")}>{mrText}</Link> : null}
          <Link href={open("job")} scroll={false} aria-label={`${look}, ${j.machine} ${j.part}`} className={rowAction("text", "col-start-2 w-full")}>{look}</Link>
        </span>
      )}
    </li>
  );
}
