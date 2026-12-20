"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { plural } from "@/components/partners/format";
import type { FormAction } from "@/lib/action-result";
import { canAsk, suggestRequests, type Suggestion } from "@/lib/ask-plan";
import { href } from "@/lib/url";
import type { JobRow } from "@/server/services/job-materials";
import { JobGroups } from "./job-groups";
import { JobTimeline } from "./job-timeline";
import { SendPanel } from "./send-panel";
import { Suggestions } from "./suggestions";

/**
 * Asking for the planned jobs' material: suggested requests, when each machine runs what, and every job by how soon it needs its
 * material. Suggestions and ticked jobs open the same panel, which adds the materials up and sends one request per job. A job on its
 * own opens `?job=`, where quantities can be changed. The page gives this a new key when requests change, which clears the ticks.
 */
export function AskBoard({ jobs, idle, now, store, show, action }: { jobs: JobRow[]; idle: string[]; now: number; store?: string; show?: string; action: FormAction }) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [review, setReview] = useState<string[] | null>(null);
  const open = (id: string) => href("/requests", { store, show, job: id });
  const picked = jobs.filter((j) => ticked.has(j.id) && canAsk(j)), reviewing = review ? jobs.filter((j) => review.includes(j.id) && canAsk(j)) : [];
  const tick = (ids: string[], on: boolean) => setTicked((was) => { const next = new Set(was); for (const id of ids) if (on) next.add(id); else next.delete(id); return next; });
  const start = (s: Suggestion<JobRow>) => setReview(s.jobs.map((j) => j.id));

  if (jobs.length === 0) return <p className="rounded-[10px] border border-line bg-surface p-4 text-sm text-ink-2">No jobs on the machine plan for the next 7 days. The planner adds them on Planning.</p>;
  return (
    <div className="flex flex-col gap-6">
      <Suggestions suggestions={suggestRequests(jobs, now)} now={now} onReview={start} />
      {/* A phone has the list first: the timeline is wide and scrolls sideways there. */}
      <div className="order-last md:order-none"><JobTimeline jobs={jobs} idle={idle} now={now} open={open} /></div>
      <JobGroups jobs={jobs} now={now} show={show} ticked={ticked} onTick={tick} open={open} />
      {picked.length > 0 && (
        <div className="sticky bottom-[76px] z-20 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-border-strong bg-surface px-4 py-3 shadow-md md:bottom-4" role="status">
          <span className="text-sm font-semibold">{plural(picked.length, "job")} picked</span>
          <span className="flex gap-2"><Button variant="ghost" size="sm" onClick={() => setTicked(new Set())}>Clear</Button><Button size="sm" onClick={() => setReview(picked.map((j) => j.id))}>Review and send</Button></span>
        </div>
      )}
      {reviewing.length > 0 && <SendPanel key={review!.join()} jobs={reviewing} now={now} open={open} action={action} onClose={() => setReview(null)} />}
    </div>
  );
}
