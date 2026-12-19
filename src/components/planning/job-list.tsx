"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { inputCls } from "@/components/flash";
import { Badge, Card } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { bestSpots, mouldingMin, whyNot, type PlanContext, type Spot } from "@/lib/machine-plan";
import { fmtDate, fmtDuration, fmtMoment } from "@/lib/plant-time";
import { matches } from "@/lib/url";
import type { PlanJob } from "@/server/services/planning";

const n = (x: number) => x.toLocaleString("en-IN");
const SHOWN = 30;

/** The parts still to plan, earliest due first. A picked one opens to its quantity, how long it takes, and the best machines for it. */
export function JobList({ jobs, ctx, manage, picked, qty, busy, onPick, onQty, onPlace }: {
  jobs: PlanJob[]; ctx: PlanContext; manage: boolean; picked: string | null; qty: string; busy: boolean;
  onPick: (id: string | null) => void; onQty: (v: string) => void; onPlace: (job: PlanJob, spot: Spot) => void;
}) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const found = jobs.filter((j) => matches(q, ctx.parts[j.fgItemId]?.code, ctx.parts[j.fgItemId]?.name, ctx.parts[j.fgItemId]?.mould, j.customer, j.po));
  const shown = all ? found : found.slice(0, SHOWN);
  return (
    <Card className="flex min-w-0 flex-col gap-3 self-start xl:max-h-[calc(100dvh-9rem)]">
      <div>
        <h2 className="text-[17px] font-semibold">To plan <span className="font-normal text-ink-3">{jobs.length}</span></h2>
        <p className="text-[13px] text-ink-3">{jobs.length ? "Ordered, and not covered by stock or the plan. Earliest due first." : "Every open order is covered by stock or the plan."}</p>
      </div>
      {jobs.length > 6 && (
        <label className="relative block"><span className="sr-only">Search parts to plan</span>
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Part, mould, customer or PO" className={cn(inputCls, "mt-0 pl-9")} />
        </label>
      )}
      <ul className="-mx-1 min-h-0 space-y-2 overflow-y-auto px-1 pb-1" aria-label="Parts to plan">
        {shown.map((j) => {
          const part = ctx.parts[j.fgItemId], open = picked === j.fgItemId;
          if (!part) return null;
          return (
            <li key={j.fgItemId} className={cn("rounded-[10px] border", open ? "border-primary bg-primary-soft/40" : "border-line")}>
              <button type="button" aria-expanded={open} onClick={() => onPick(open ? null : j.fgItemId)} className="flex w-full cursor-pointer items-start justify-between gap-2 rounded-[10px] p-3 text-left">
                <span className="min-w-0">
                  <span className="block font-semibold">{part.code}</span>
                  <span className="block truncate text-[13px] text-ink-2">{n(j.qty)} pcs{part.secPerPart ? `, about ${fmtDuration(mouldingMin(j.qty, part.secPerPart))}` : ""}</span>
                  <span className="block truncate text-[13px] text-ink-3">{j.customer}</span>
                </span>
                <Badge tone={j.overdue ? "danger" : "neutral"}>{j.overdue ? "Late, " : "Due "}{j.overdue ? `due ${fmtDate(j.due)}` : fmtDate(j.due)}</Badge>
              </button>
              {open && <Place job={j} ctx={ctx} manage={manage} qty={qty} busy={busy} onQty={onQty} onPlace={onPlace} />}
            </li>
          );
        })}
        {found.length === 0 && jobs.length > 0 && <li className="py-4 text-sm text-ink-3">No part matches “{q}”.</li>}
      </ul>
      {found.length > shown.length && <Button variant="ghost" size="sm" onClick={() => setAll(true)}>Show all {found.length}</Button>}
    </Card>
  );
}

function Place({ job, ctx, manage, qty, busy, onQty, onPlace }: {
  job: PlanJob; ctx: PlanContext; manage: boolean; qty: string; busy: boolean; onQty: (v: string) => void; onPlace: (job: PlanJob, spot: Spot) => void;
}) {
  const part = ctx.parts[job.fgItemId];
  const count = Number(qty), valid = Number.isInteger(count) && count > 0;
  const spots = useMemo(() => (valid && part.secPerPart ? bestSpots(ctx, part, count, job.due).slice(0, 3) : []), [ctx, part, count, valid, job.due]);
  const code = new Map(ctx.machines.map((m) => [m.id, m.code]));
  return (
    <div className="space-y-3 border-t border-line p-3 text-sm">
      <p className="text-ink-2">{part.name}<br /><span className="text-ink-3">Mould {part.mould}{part.minTonnage ? `, ${part.minTonnage} T or bigger` : ""}. Colour {part.colour}. PO {job.po}{job.orders > 1 ? ` and ${job.orders - 1} more` : ""}.</span></p>
      {!part.secPerPart ? <p role="alert" className="rounded-[10px] bg-warn-bg p-2.5 text-warn-ink">{whyNot(part, ctx.machines)}</p> : (
        <>
          {manage && <label className="block text-[13px] font-semibold">Quantity to make<input value={qty} onChange={(e) => onQty(e.target.value)} inputMode="numeric" aria-invalid={!valid || undefined} className={inputCls} /></label>}
          {valid ? <p className="text-ink-2">{n(count)} × {part.secPerPart.toFixed(2)} s at 85% efficiency = <b className="font-semibold">{fmtDuration(mouldingMin(count, part.secPerPart))}</b>, plus the mould change.</p>
            : <p className="text-danger-ink">Enter a whole number above 0.</p>}
          {valid && spots.length === 0 && <p className="rounded-[10px] bg-warn-bg p-2.5 text-warn-ink">{whyNot(part, ctx.machines)}</p>}
          {spots.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-[13px] font-semibold">Best machines for it</h3>
              <ul className="space-y-2">
                {spots.map((s, i) => (
                  <li key={s.machineId} className="rounded-[10px] border border-line bg-surface p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{code.get(s.machineId)}{s.home && <span className="font-normal text-ink-3"> usual machine</span>}</span>
                      {manage && <Button size="sm" variant={i === 0 ? "primary" : "secondary"} disabled={busy} onClick={() => onPlace(job, s)} aria-label={`Plan ${part.code} on ${code.get(s.machineId)}`}>Plan it</Button>}
                    </div>
                    <p className="mt-1 text-[13px] text-ink-2">{fmtMoment(s.start)} to {fmtMoment(s.end)}</p>
                    <p className="text-[13px] text-ink-3">{s.setupMin === 0 ? "No mould change" : s.setupMin === 15 ? "Same mould, 15 min colour purge" : `Mould change ${fmtDuration(s.setupMin)}`}{s.late && <span className="font-semibold text-danger-ink">. Finishes late</span>}</p>
                  </li>
                ))}
              </ul>
              {manage && <p className="text-[13px] text-ink-3">Or tap a time on the board to put it there.</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
