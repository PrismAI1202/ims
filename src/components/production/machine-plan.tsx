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
import { StartJob } from "@/components/production/start-job";
import { Badge, Card } from "@/components/ui";
import { Button, buttonClass } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";

type Row = DayJob<JobLine>;
/** What the row says once the slip is with the store. */
const MR_TEXT: Record<JobState, string> = { ask: "", more: "", waiting: "MR with store", part: "MR partly issued", given: "MR issued" };
const n = (x: number) => x.toLocaleString("en-IN");
const GRID = "md:grid md:grid-cols-[8.5rem_minmax(9rem,1.4fr)_minmax(7rem,1fr)_8.5rem_9.5rem_6.5rem_7.5rem] md:items-center md:gap-x-4 2xl:grid-cols-[8.5rem_minmax(9rem,1.4fr)_minmax(7rem,1fr)_8.5rem_9.5rem_6.5rem_15rem]";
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
          <label className="text-sm text-ink-3 md:hidden">Sort by <select value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: sortBy[e.target.value].first })} className="ml-1 min-h-11 rounded-lg border border-border-strong bg-surface px-2 text-base text-ink">{columns.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <Button variant="ghost" size="sm" onClick={() => { setAll(!all); setFlipped(new Set()); }}>{all ? "Close all" : "Open all"}</Button>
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
  const due = j.status === "notStarted" && !!start; // Start is the next thing to do; booking is still one click away in the panel
  const action = j.closedAt ? "View" : due || (started && notGivenText(j.material)) ? "Open" : started ? "Book production" : "Change";
  return (
    <li className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-t border-line px-4 py-2.5 text-sm", GRID)}>
      <span className="tabular-nums max-md:order-2 max-md:col-span-2 max-md:text-ink-2">{j.never ? "Never started" : `${on(r.from)} to ${on(r.to)}`}</span>
      <span className="min-w-0 max-md:order-1"><span className="block font-semibold">{j.part}</span><span className="block truncate text-xs text-ink-3">{j.run} · {j.name}</span>{!r.later && <Material j={j} />}</span>
      <span className="max-md:order-4"><span className="text-ink-3 md:hidden">For </span>{j.po === "stock" ? <span className="text-ink-3">Stock</span> : j.po}</span>
      <span className="tabular-nums max-md:order-5 md:text-right">{n(r.parts)}<span className="text-ink-3 md:hidden"> parts</span></span>
      <span className="tabular-nums max-md:order-6 md:text-right">{r.later || !started ? <span className="text-ink-3 max-md:hidden">—</span> : <><b className="font-semibold">{n(j.made)}</b> <span className="text-ink-3">of {n(j.qty)}<span className="md:hidden"> made</span></span></>}</span>
      <span className="max-md:order-1 max-md:text-right">{r.later ? <Badge>Continues</Badge> : <Badge tone={STATUS[j.status].tone}>{STATUS[j.status].label}</Badge>}</span>
      <span className="flex flex-wrap items-center justify-end gap-2 max-md:order-7 max-md:col-span-2">
        {!r.later && ask && !j.closedAt && (canAsk({ state: ask })
          ? <Link href={open("mr")} scroll={false} aria-label={`Generate MR, ${j.machine} ${j.part}`} title={ask === "more" ? "The planner added parts: ask for the difference" : undefined} className={buttonClass({ variant: "secondary", size: "sm" })}>Generate MR</Link>
          : <Link href={open("mr")} scroll={false} aria-label={`MR slip, ${j.machine} ${j.part}: ${JOB_STATE[ask].label}`} className={cn("inline-flex min-h-9 items-center text-[13px] font-semibold hover:underline", ask === "given" ? "text-ok-ink" : "text-info-ink")}>{MR_TEXT[ask]}</Link>)}
        {/* Its moulding is over; assembly and packing still take material. */}
        {!r.later && !ask && canRequest && j.end <= now && (j.made > 0 || !j.closedAt) && <Link href={open("mr")} scroll={false} aria-label={`Request material, ${j.machine} ${j.part}`} className="inline-flex min-h-9 items-center text-[13px] font-semibold text-info-ink hover:underline">Request material</Link>}
        {!r.later && start && (due || (free && j.status === "waiting")) && <StartJob job={j} range={range} action={start} early={!due} small />}
        {!r.later && <Link href={open("job")} scroll={false} aria-label={`${action}, ${j.machine} ${j.part}`} className={due ? "inline-flex min-h-9 items-center text-[13px] font-semibold text-info-ink hover:underline" : buttonClass({ variant: action === "Book production" ? "primary" : "secondary", size: "sm" })}>{action}</Link>}</span>
    </li>
  );
}
