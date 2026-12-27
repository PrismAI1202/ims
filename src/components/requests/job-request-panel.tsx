import Link from "next/link";
import { btnSecondaryCls } from "@/components/flash";
import { Form } from "@/components/form";
import { num } from "@/components/partners/format";
import { OrdersFor } from "@/components/planning/orders-for";
import { AskPanel } from "@/components/requests/ask-panel";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, Mono } from "@/components/ui";
import { fmtMoment } from "@/lib/plant-time";
import type { JobRow } from "@/server/services/job-materials";
import { askStore, cancelAsk } from "@/app/(app)/requests/actions";
import { REQUEST_STATUS as STATUS } from "./wording";

/** One planned job's material: what was asked for, and the next MR slip filled in from its BOM. Opens over Material requests and over the Production plan; `back` is where closing and saving go. */
export function JobRequestPanel({ job, today, back, extraHref, demandLink }: { job: JobRow; today: string; back: string; extraHref: string; demandLink: boolean }) {
  return (
    <SidePanel narrow title={job.part.name} subtitle={`${job.part.code}, mould ${job.part.mould}`} closeHref={back}>
      <Card className="space-y-1.5 text-sm">
        <p><b className="font-semibold">{job.machine}</b>, {job.running ? `running now, until ${fmtMoment(job.end)}` : `${fmtMoment(job.start)} to ${fmtMoment(job.end)}`}</p>
        <p>{num(job.qty)} parts planned, for {job.po}</p>
        {job.extras.length > 0 && (
          <ul className="divide-y divide-line border-t border-line pt-1" aria-label="Extra requests">
            {job.extras.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="flex flex-wrap items-center gap-2"><Mono className="font-semibold">{r.number}</Mono><Badge tone="info">Extra</Badge><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge><span className="text-[13px] text-ink-2">{r.reason}</span></span>
                {r.status === "OPEN" && <Form action={cancelAsk}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="from" value={back} /><button className={btnSecondaryCls}>Cancel request</button></Form>}
              </li>
            ))}
          </ul>
        )}
        {job.sentTo && <p className="font-semibold text-warn-ink">The planner moved this job. Its material was asked for at {job.sentTo}.</p>}
        {job.change !== 0 && <p className="font-semibold text-warn-ink">The planner {job.change > 0 ? `added ${num(job.change)} parts` : `took off ${num(-job.change)} parts`} since you asked. {job.change < 0 ? "Give back what is left over." : job.state === "more" ? "Ask for the difference below." : "What you asked for covers it."}</p>}
        {job.requests.length > 0 && (
          <ul className="divide-y divide-line border-t border-line pt-1">
            {job.requests.map((r, i) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="flex items-center gap-2"><Mono className="font-semibold">{r.number}</Mono><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge></span>
                {r.status === "OPEN" && i === job.requests.length - 1 && <Form action={cancelAsk}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="from" value={back} /><button className={btnSecondaryCls}>Cancel request</button></Form>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {job.requests.length > 0 && <p className="text-sm text-ink-2">Lost some, or need more than planned? <Link href={extraHref} scroll={false} className="font-semibold text-accent">Make an extra request</Link></p>}
      <AskPanel key={`${job.id}:${job.requests.length}:${job.qty}`} job={job} action={askStore} from={back} />
      <Card className="space-y-3">
        <h3 className="font-semibold">Customer orders it is for</h3>
        <OrdersFor orders={job.orders} spare={job.spare} today={today} demandLink={demandLink} />
      </Card>
    </SidePanel>
  );
}
