import { db } from "@/server/db";
import { jobFeed, type JobLine } from "@/server/services/job-run";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, ProgressBar } from "@/components/ui";
import { ShortList, WaitList } from "@/components/planning/short-list";
import { WeightInput } from "@/components/weight-input";
import { suggestBooking } from "@/lib/booking-suggestion";
import { shiftAt, STATUS } from "@/lib/production-day";
import { fmtMoment, HOUR, toInput } from "@/lib/plant-time";
import { addPartsAction, doneAction, editJobAction, moreTimeAction, notDoneAction, reopenAction } from "./actions";

const n = (x: number) => x.toLocaleString("en-IN");
const label = "block text-[13px] font-semibold [&_input]:font-normal [&_select]:font-normal";
const fold = "cursor-pointer font-semibold";
const REASONS = ["Machine down", "No material", "Mould problem", "No operator", "Quality problem", "Power cut", "Slow cycle"];
const Reason = ({ children }: { children: React.ReactNode }) => (
  <label className={label}>{children}<input name="reason" list="why" maxLength={300} autoComplete="off" placeholder="Pick one or type" className={inputCls} /></label>
);

/** One planned job: add what was made, say if it is done, or change it. */
export async function JobPanel({ job, range, closeHref, now }: { job: JobLine; range: string; closeHref: string; now: number }) {
  const started = job.start <= now, over = job.status === "over", left = Math.max(0, job.qty - job.made);
  const [feed, machines, mould] = job.closedAt ? [null, [], null] : await Promise.all([
    started ? jobFeed(job.id) : null, db.machine.findMany({ where: { active: true }, orderBy: { code: "asc" } }), db.mould.findFirst({ where: { code: job.mould }, select: { minTonnage: true } }),
  ]);
  // Once the planned time is over, the plan says what the job should have made: offer it ready filled, to check and correct.
  const sug = feed && job.end <= now && left > 0 && !job.never
    ? suggestBooking({ left, cavities: feed.cavities, partWeightG: feed.partWeightG, runnerWeightG: feed.runnerWeightG, feed: feed.feed }) : null;
  const hidden = <><input type="hidden" name="job" value={job.id} /><input type="hidden" name="range" value={range} /></>;
  return (
    <SidePanel narrow title={`${job.machine}: ${job.part}`} subtitle={job.name} closeHref={closeHref}>
      <datalist id="why">{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p><b className="font-display text-2xl font-bold tabular-nums">{n(job.made)}</b> <span className="text-ink-2">of {n(job.qty)} made</span></p>
          <Badge tone={STATUS[job.status].tone}>{STATUS[job.status].label}</Badge>
        </div>
        <ProgressBar value={Math.min(job.made, job.qty)} max={job.qty} />
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {job.never ? <><dt className="text-ink-3">Time</dt><dd>Never started</dd></> : <><dt className="text-ink-3">Starts</dt><dd>{fmtMoment(job.start)}</dd><dt className="text-ink-3">{job.closedAt ? "Ended" : "Finishes"}</dt><dd>{fmtMoment(job.end)}</dd></>}
          <dt className="text-ink-3">For PO</dt><dd>{job.po === "stock" ? "Stock" : job.po}</dd>
          <dt className="text-ink-3">Mould</dt><dd>{job.mould}</dd>
          {job.note && <><dt className="text-ink-3">Reason</dt><dd>{job.note}</dd></>}
        </dl>
        {job.closedAt && <Form action={reopenAction}>{hidden}<button className={btnSecondaryCls}>Open again</button></Form>}
      </Card>

      {job.needs && job.needs.short.length > 0 && <ShortList planned short={job.needs.short} />}
      {job.needs && <WaitList waits={job.needs.waits} />}

      {!job.closedAt && started && (feed ? (
        <Card>
          <Form action={addPartsAction} className="space-y-3">
            {hidden}<input type="hidden" name="bomId" value={feed.bomId} /><input type="hidden" name="machineId" value={job.machineId} />
            <h3 className="font-semibold">Add parts made</h3>
            {sug && (
              <p role="note" className="rounded-[10px] bg-info-bg p-2.5 text-[13px] text-info-ink">
                <b>Filled in from the plan.</b> The job was planned for {n(job.qty)} parts{job.made > 0 ? ` and ${n(job.made)} are booked, so this is the other ${n(left)}` : ""}. The material is what the store gave this machine.
                {" "}If rejects, a stop or a different lot made it go otherwise, change the numbers before you save.
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className={label}>Good parts<input name="goodParts" type="number" inputMode="numeric" min="0" step="1" required defaultValue={sug?.good} className={inputCls} /></label>
              <label className={label}>Rejected<input name="rejectParts" type="number" inputMode="numeric" min="0" step="1" defaultValue={0} className={inputCls} /></label>
              <label className={label}>Shots<input name="shots" type="number" inputMode="numeric" min="1" step="1" required defaultValue={sug?.shots} className={inputCls} /></label>
              <label className={label}>Shift<select name="shift" defaultValue={shiftAt(sug ? job.end - 1 : now)} className={inputCls}><option>A</option><option>B</option><option>C</option></select></label>
            </div>
            <div className="space-y-2">
              <p className="text-[13px] font-semibold">Material used <span className="font-normal text-ink-3">(scan or pick the lot)</span></p>
              {feed.feed.map((m, i) => <LotRow key={m.itemId} i={i} name={m.name} code={m.code} lots={m.lots} uom={m.uom} note={m.regrind ? "only if used" : undefined} initial={sug?.lots[m.itemId]} />)}
              <details><summary className="cursor-pointer text-[13px] font-semibold text-accent">Used more than one lot?</summary><div className="space-y-2 pt-2">{[0, 1, 2].map((k) => <LotRow key={k} i={feed.feed.length + k} name="Another lot" lots={feed.feed.flatMap((m) => m.lots)} uom="Qty" />)}</div></details>
            </div>
            <details><summary className="cursor-pointer text-[13px] font-semibold text-accent">Runner weight and note</summary>
              <div className="grid gap-3 pt-2 sm:grid-cols-2">
                <div className={label}>Runner weighed (kg)<WeightInput name="runnerKg" placeholder="Worked out from the mould" className={inputCls} /></div>
                <label className={label}>Note<input name="note" className={inputCls} /></label>
              </div>
            </details>
            <button className={btnCls}>Save parts</button>
          </Form>
        </Card>
      ) : <Card><p className="text-sm text-ink-2">This part has no BOM, so parts can&apos;t be added. Ask an admin to add one.</p></Card>)}

      {!job.closedAt && (
        <Card>
          <Form action={doneAction} intents={{ notDone: notDoneAction }} className="space-y-3">
            {hidden}
            <h3 className="font-semibold">{started ? "Is the job finished?" : "Can't run this job?"}</h3>
            {started && left > 0 && <p className="text-[13px] text-ink-3">{n(left)} parts are still to make. If you close it now, say why. They go back to the planner.</p>}
            {(left > 0 || !started) && <Reason>Reason</Reason>}
            <div className="flex flex-wrap gap-2">
              {started && <button className={btnCls}>Done</button>}
              <button name="intent" value="notDone" className={btnSecondaryCls}>Not done</button>
            </div>
          </Form>
        </Card>
      )}

      {!job.closedAt && started && (
        <Card><details open={over}><summary className={fold}>Needs more time?</summary>
          <Form action={moreTimeAction} className="space-y-3 pt-3">
            {hidden}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>New finish<input type="datetime-local" name="end" required defaultValue={toInput(Math.max(job.end, now) + 2 * HOUR)} className={inputCls} /></label>
              <Reason>Reason</Reason>
            </div>
            <button className={btnSecondaryCls}>Give more time</button>
          </Form>
        </details></Card>
      )}

      {!job.closedAt && !over && (
        <Card><details open={!started}><summary className={fold}>Change machine, {job.made === 0 ? "start or quantity" : "or quantity"}</summary>
          <Form action={editJobAction} className="space-y-3 pt-3">
            {hidden}
            {job.made > 0 && <p className="text-[13px] text-ink-3">If you pick another machine, the {n(job.made)} parts made stay here and the rest moves.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>Machine
                <select name="machineId" defaultValue={job.machineId} className={inputCls}>
                  {machines.map((m) => { const small = !!mould?.minTonnage && (m.tonnage ?? 0) < mould.minTonnage; return <option key={m.id} value={m.id} disabled={small}>{m.code}, {m.tonnage ?? "?"} T{small ? " (too small)" : ""}</option>; })}
                </select>
              </label>
              <label className={label}>Quantity<input name="qty" type="number" inputMode="numeric" min="1" step="1" required defaultValue={job.qty} className={inputCls} /></label>
              {job.made === 0 && <label className={label}>Start<input type="datetime-local" name="start" required defaultValue={toInput(job.start)} className={inputCls} /></label>}
              <Reason>Reason</Reason>
            </div>
            <button className={btnSecondaryCls}>Save change</button>
            <p className="text-[13px] text-ink-3">The plan changes at once, and the planner sees it with your reason.</p>
          </Form>
        </details></Card>
      )}
    </SidePanel>
  );
}

function LotRow({ i, name, code, lots, uom, note, initial }: { i: number; name: string; code?: string; lots: string[]; uom: string; note?: string; initial?: { lot: string; qty: number } }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-end gap-2">
      {code && <input type="hidden" name={`lotof_${i}`} value={code} />}
      <label className="block min-w-0 text-[13px]">{name}{note && <span className="text-ink-3"> ({note})</span>}<input name={`lot_${i}`} list={`lots-${i}`} placeholder="Lot tag" autoComplete="off" defaultValue={initial?.lot} className={inputCls} /></label>
      <label className="block text-[13px]">{uom}<input name={`lotqty_${i}`} type="number" inputMode="decimal" min="0" step="any" aria-label={`Quantity used, ${name}`} defaultValue={initial?.qty} className={inputCls} /></label>
      <datalist id={`lots-${i}`}>{[...new Set(lots)].map((l) => <option key={l} value={l} />)}</datalist>
    </div>
  );
}
