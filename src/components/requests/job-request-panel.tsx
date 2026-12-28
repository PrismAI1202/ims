import { num } from "@/components/partners/format";
import { OrdersFor } from "@/components/planning/orders-for";
import { SidePanel } from "@/components/side-panel";
import { Card } from "@/components/ui";
import { fmtMoment } from "@/lib/plant-time";
import { storeItems, type JobRow } from "@/server/services/job-materials";
import { RunMaterials } from "./run-materials";

/** One run's material: its MR slips, and the next one filled in from its BOM. Opens over Material requests and over Scheduled Production; `back` is where closing and saving go. */
export async function JobRequestPanel({ job, today, back, edit, demandLink }: { job: JobRow; today: string; back: string; edit?: string; demandLink: boolean }) {
  const items = await storeItems();
  return (
    <SidePanel narrow title={`${job.run}: ${job.part.name}`} subtitle={`${job.part.code}, mould ${job.part.mould}`} closeHref={back}>
      <Card className="space-y-1.5 text-sm">
        <p><b className="font-semibold">{job.machine}</b>, {job.ended ? `ended ${fmtMoment(job.end)}` : job.missed ? `not started, planned for ${fmtMoment(job.start)}` : job.running ? `running now, until ${fmtMoment(job.end)}` : `${fmtMoment(job.start)} to ${fmtMoment(job.end)}`}</p>
        <p>{num(job.qty)} {job.qty === 1 ? "part" : "parts"}{!job.ended && " planned"}, for {job.po}</p>
        {job.sentTo && <p className="font-semibold text-warn-ink">The planner moved this job. Its material was asked for at {job.sentTo}.</p>}
        {job.change !== 0 && !job.ended && <p className="font-semibold text-warn-ink">The planner {job.change > 0 ? `added ${num(job.change)} parts` : `took off ${num(-job.change)} parts`} since you asked. {job.change < 0 ? "Give back what is left over." : job.state === "more" ? "Ask for the difference below." : "What you asked for covers it."}</p>}
      </Card>
      <RunMaterials key={`${job.id}:${job.qty}:${edit ?? ""}:${job.requests.map((r) => [r.id, r.status, ...r.lines.map((l) => `${l.itemId}${l.qty}/${l.issued}`)]).join()}`} job={job} back={back} items={items} edit={edit} />
      {!job.ended && !job.missed && (
        <Card className="space-y-3">
          <h3 className="font-semibold">Customer orders it is for</h3>
          <OrdersFor orders={job.orders} spare={job.spare} today={today} demandLink={demandLink} />
        </Card>
      )}
    </SidePanel>
  );
}
