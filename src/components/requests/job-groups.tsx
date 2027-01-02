"use client";

import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { num } from "@/components/partners/format";
import { canAsk, urgencyOf, type Urgency } from "@/lib/ask-plan";
import { JOB_STATE, toCome } from "@/lib/job-materials";
import { dueEnd, fmtDate, fmtMoment } from "@/lib/plant-time";
import type { JobRow } from "@/server/services/job-materials";
import { amount, inTime, LOOK } from "./wording";

const ORDER: Urgency[] = ["now", "soon", "later", "waiting", "given"];
const box = "size-[22px] flex-none cursor-pointer accent-primary";

/** Every planned job under how soon it needs its material, with what it needs on the row. `show` opens the folded groups a link asked for. */
export function JobGroups({ jobs, now, show, ticked, onTick, open }: {
  jobs: JobRow[]; now: number; show?: string; ticked: ReadonlySet<string>; onTick: (ids: string[], on: boolean) => void; open: (id: string) => string;
}) {
  const groups = ORDER.map((key) => ({ key, rows: jobs.filter((j) => urgencyOf(j, now) === key) })).filter((g) => g.rows.length > 0);
  return (
    <section className="space-y-3" aria-labelledby="jobs">
      <div>
        <h2 id="jobs" className="font-display text-lg font-bold">All jobs, most urgent first</h2>
        <p className="text-sm text-ink-2">Tick jobs to ask for several at once, or open one to change its quantities.</p>
      </div>
      {groups.map(({ key, rows }, i) => {
        const pickable = rows.filter(canAsk).map((j) => j.id), on = pickable.filter((id) => ticked.has(id)).length;
        return (
          <details key={key} open={key === "now" || key === "soon" || i === 0 || show === "all" || show === key} className={cn("group overflow-hidden rounded-[10px] border border-l-4 border-line bg-surface", LOOK[key].edge)}>
            <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-2 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
              <ChevronDown size={18} aria-hidden className="-rotate-90 transition-transform group-open:rotate-0 motion-reduce:transition-none" />
              <h3 className="font-semibold">{LOOK[key].title}</h3><span className="text-sm font-semibold text-ink-3">{rows.length}</span><span className="hidden text-[13px] text-ink-3 sm:inline">{LOOK[key].hint}</span>
            </summary>
            {pickable.length > 1 && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 border-t border-line bg-surface-sunken px-4 text-[13px] font-semibold">
                <input type="checkbox" className={box} checked={on === pickable.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < pickable.length; }} onChange={(e) => onTick(pickable, e.target.checked)} />
                Pick all {pickable.length}
              </label>
            )}
            <ul className="divide-y divide-line border-t border-line">
              {rows.map((j) => <Row key={j.id} job={j} now={now} ticked={ticked.has(j.id)} onTick={onTick} href={open(j.id)} />)}
            </ul>
          </details>
        );
      })}
    </section>
  );
}

function Row({ job: j, now, ticked, onTick, href }: { job: JobRow; now: number; ticked: boolean; onTick: (ids: string[], on: boolean) => void; href: string }) {
  const ask = canAsk(j), due = j.orders[0]?.shares[0]?.delivery.due;
  const materials = j.lines.map((l) => ({ l, qty: ask ? l.ask : j.state === "given" ? l.given : toCome(l) })).filter((m) => m.qty > 0);
  return (
    <li className={cn("flex items-stretch", ticked && "bg-primary-soft")}>
      {ask && <label className="flex w-13 flex-none cursor-pointer items-start justify-center pt-3.5"><input type="checkbox" className={box} checked={ticked} onChange={(e) => onTick([j.id], e.target.checked)} aria-label={`Pick ${j.machine}, ${j.part.name}, ${fmtMoment(j.start)}`} /></label>}
      <Link href={href} scroll={false} prefetch={false} className={cn("grid min-w-0 flex-1 gap-x-6 gap-y-2 py-3 pr-4 text-sm hover:bg-surface-sunken focus-visible:-outline-offset-2 md:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1.3fr)_9rem_1rem]", !ask && "pl-4")}>
        <span className="flex flex-col">
          <span><b className="font-semibold">{j.machine}</b> <span className="text-ink-2">{j.missed ? "not started" : j.running ? `ends ${inTime(j.end, now)}` : `starts ${inTime(j.start, now)}`}</span></span>
          <span className="text-[13px] text-ink-3">{j.missed ? `Planned for ${fmtMoment(j.start)}` : j.running ? `Until ${fmtMoment(j.end)}` : fmtMoment(j.start)}</span>
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">{j.part.name} <span className="font-normal text-ink-3">{j.run}</span></span>
          <span className="text-[13px] text-ink-2">{num(j.qty)} parts, {j.pos.length ? j.po : "for stock"}{due && <>, <span className={cn("whitespace-nowrap", j.end > dueEnd(due) && "font-semibold text-danger-ink")}>due {fmtDate(due)}</span></>}</span>
        </span>
        <span className="text-[13px] text-ink-2">
          {j.state === "more" && <b className="font-semibold text-warn-ink">{num(j.change)} parts added. </b>}
          {j.sentTo && <b className="font-semibold text-warn-ink">Moved from {j.sentTo}. </b>}
          {materials.map(({ l, qty }, i) => <span key={l.line.itemId}>{i > 0 && ", "}{l.line.name} <b className="whitespace-nowrap font-semibold text-ink">{amount(qty, l.line.uom)}</b></span>)}
        </span>
        <span className="flex flex-wrap content-start gap-1 md:flex-col md:items-start">
          <Badge tone={JOB_STATE[j.state].tone}>{JOB_STATE[j.state].label}</Badge>
          {j.state !== "given" && j.short.length > 0 && <Badge tone="danger">Short of {j.short.length === 1 ? j.short[0].code : `${j.short.length} items`}</Badge>}
        </span>
        <ChevronRight size={18} aria-hidden className="hidden self-center text-ink-3 md:block" />
      </Link>
    </li>
  );
}
