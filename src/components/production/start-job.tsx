"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { Form } from "@/components/form";
import { actionButton, rowAction } from "@/components/action-button";
import { Dialog } from "@/components/ui/overlay";
import type { FormAction } from "@/lib/action-result";
import { fmtDuration, fmtMoment, MIN } from "@/lib/plant-time";
import { notGivenText, type StartMaterial } from "@/lib/production-day";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 2 });

export interface StartableJob { id: string; run: string; machine: string; part: string; name: string; qty: number; start: number; end: number; material: StartMaterial[] }

/** Start on a job. Not there until the store has given its material, and it asks before it starts: what runs, where, and what was given. */
export function StartJob({ job, range, action, early = false, small = false }: { job: StartableJob; range: string; action: FormAction; /** It is planned for later. */ early?: boolean; small?: boolean }) {
  const [open, setOpen] = useState(false), [now, setNow] = useState(job.start);
  // Started early, the whole job moves up to now; started late, its planned stop stays, unless that has passed too: then it runs its full length from now.
  const length = job.end - job.start, missed = job.end <= now, stop = early || missed ? now + length : job.end;
  if (notGivenText(job.material)) return null;
  return (
    <>
      <button type="button" onClick={() => { setNow(Date.now()); setOpen(true); }} aria-label={`Start, ${job.machine} ${job.part}`} className={small ? rowAction(early ? "soft" : "main", "w-full") : actionButton(early ? "soft" : "main")}>
        <Play size={14} aria-hidden fill="currentColor" />Start
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={`Start ${job.run} on ${job.machine}?`} description="Confirm only when work on the machine begins, mould change included. The planner is told."
        actions={<>
          <button type="button" onClick={() => setOpen(false)} className={actionButton("text")}>Cancel</button>
          <Form action={action}><input type="hidden" name="job" value={job.id} /><input type="hidden" name="range" value={range} /><button className={actionButton("main", "w-full")}>Yes, start</button></Form>
        </>}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ink-3">Part</dt><dd><b className="font-semibold">{job.part}</b> {job.name}</dd>
          <dt className="text-ink-3">Quantity</dt><dd>{n(job.qty)} parts</dd>
          <dt className="text-ink-3">Planned start</dt><dd>{fmtMoment(job.start)}{early && <span className="block text-warn-ink">Starting now moves the plan up.</span>}{missed && <span className="block text-warn-ink">That time has passed. It runs from now, and later jobs on this machine wait.</span>}</dd>
          <dt className="text-ink-3">Estimated stop</dt><dd>{fmtMoment(stop)} ({fmtDuration(length / MIN)})</dd>
          {job.material.length > 0 && <><dt className="text-ink-3">Material given</dt><dd><ul>{job.material.map((m) => (
            <li key={m.code}><b className="font-semibold">{m.code}</b> {n(m.given)} of {n(m.need)} {m.uom}{m.given < m.need && <span className="text-warn-ink">, the rest is still to come</span>}</li>
          ))}</ul></dd></>}
        </dl>
      </Dialog>
    </>
  );
}
