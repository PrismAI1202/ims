import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Badge, Card, ProgressBar } from "@/components/ui";
import { num } from "@/components/partners/format";
import { JOB_STATE, type JobState } from "@/lib/job-materials";
import type { LeadMachine } from "@/lib/lead-home";
import { fmtDuration, fmtMoment } from "@/lib/plant-time";
import { canView } from "@/server/auth/permissions";
import { leadHomeData } from "./lead-data";
import type { HomeProps } from "./types";

// Every machine, now and next: how far the running job is, what follows it, and whether its material was asked for.

export async function LeadMachines({ user }: HomeProps): Promise<React.ReactNode> {
  const { machines } = await leadHomeData();
  return <LeadMachinesView machines={machines} planLink={canView(user, "planning")} askLink={canView(user, "requests")} />;
}

/** "Material: not asked", opening the job on Material requests. */
function Material({ id, state, short = 0, link }: { id: string; state: JobState; short?: number; link: boolean }) {
  const badges = <><Badge tone={JOB_STATE[state].tone}>Material: {JOB_STATE[state].label.toLowerCase()}</Badge>{short > 0 && state !== "given" && <Badge tone="danger">Store is short</Badge>}</>;
  return link ? <Link href={`/requests?show=all&job=${id}`} className="inline-flex min-h-8 flex-wrap items-center gap-1.5 hover:underline">{badges}</Link> : <span className="inline-flex flex-wrap gap-1.5">{badges}</span>;
}

export function LeadMachinesView({ machines, planLink, askLink }: { machines: LeadMachine[]; planLink: boolean; askLink: boolean }) {
  const busy = machines.filter((m) => m.now || m.next), idle = machines.filter((m) => !m.now && !m.next);
  return (
    <Card className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">Machines</h2>
        {planLink && <Link href="/planning" className="flex items-center gap-0.5 text-[13px] font-semibold text-accent">Open plan <ChevronRight size={14} aria-hidden /></Link>}
      </div>
      {busy.length === 0 && <p className="py-2 text-sm text-ink-3">No jobs on the machine plan for the next 7 days. The planner adds them on Planning.</p>}
      <ul className="divide-y divide-line" aria-label="Machines">
        {busy.map(({ id, code, now, next }) => (
          <li key={id} className="grid gap-x-6 gap-y-3 py-3 text-sm md:grid-cols-[4rem_minmax(0,1fr)_minmax(0,1fr)]">
            <span className="text-base font-semibold">{code}</span>
            <div className="min-w-0 space-y-1">
              {!now ? <p className="text-ink-3">Nothing running</p> : (
                <>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="font-semibold">{now.part}</span>{now.behind && <Badge tone="danger">Behind</Badge>}{now.notStarted && <Badge tone="warn">Not started</Badge>}{now.state && <Material id={now.id} state={now.state} link={askLink} />}</p>
                  {now.kind === "JOB" && (
                    <>
                      <ProgressBar value={now.booked} max={now.qty} color={now.behind ? "var(--danger)" : undefined} />
                      <p className="text-[13px] text-ink-2"><b className="font-semibold">{num(now.booked)}</b> of {num(now.qty)} booked{now.behind && `, ${num(now.due)} were due by the last shift`}</p>
                    </>
                  )}
                  <p className="text-[13px] text-ink-3">{now.po && `For ${now.po}, until `}{!now.po && "Until "}{fmtMoment(now.end)}</p>
                </>
              )}
            </div>
            <div className={`min-w-0 space-y-1 border-t border-line pt-3 md:block md:border-l md:border-t-0 md:pl-6 md:pt-0 ${next ? "" : "hidden"}`}>
              {!next ? <p className="text-ink-3">Nothing planned next</p> : (
                <>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1"><span><span className="text-ink-3">Next: </span><span className="font-semibold">{next.part}</span></span>{next.state && <Material id={next.id} state={next.state} short={next.short} link={askLink} />}</p>
                  <p className="text-[13px] text-ink-2">{fmtMoment(next.start)}{next.qty > 0 && `, ${num(next.qty)} parts`}{next.setupMin > 0 && `, after ${fmtDuration(next.setupMin)} of set-up`}</p>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {idle.length > 0 && <p className="border-t border-line pt-3 text-[13px] text-ink-3">Nothing planned for 7 days: {idle.map((m) => m.code).join(", ")}</p>}
    </Card>
  );
}
