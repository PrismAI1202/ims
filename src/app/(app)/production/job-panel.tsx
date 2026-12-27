import { db } from "@/server/db";
import { jobFeed, type JobLine } from "@/server/services/job-run";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, ProgressBar } from "@/components/ui";
import { ShortList, WaitList } from "@/components/planning/short-list";
import { WeightInput } from "@/components/weight-input";
import { JobOutcome } from "@/components/production/job-outcome";
import { suggestBooking } from "@/lib/booking-suggestion";
import { shiftAt, STATUS } from "@/lib/production-day";
import { fmtMoment, HOUR, toInput } from "@/lib/plant-time";
import { addPartsAction, doneAction, editJobAction, moreTimeAction, notDoneAction, reopenAction, undoBookingAction } from "./actions";
import { TakeBack } from "@/components/production/take-back";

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
  // Otherwise (still running, or opened again with every part booked) the job's last booking is the best guess: same lots, same numbers.
  const last = feed && !sug ? await lastBooking(job.id, feed.feed.map((m) => m.itemId)) : null;
  const fill = sug ? { good: sug.good, rejects: 0, shots: sug.shots, shift: shiftAt(job.end - 1), lots: sug.lots, extra: [] as { lot: string; qty: number }[] }
    : last ? { ...last, shift: shiftAt(now) } : null;
  const entries = await db.productionBooking.findMany({ where: { planSlotId: job.id }, orderBy: { producedAt: "desc" }, select: { id: true, bookingNumber: true, producedAt: true, shift: true, goodParts: true, rejectParts: true } });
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

      {/* What was booked on this job, each with Take back for an entry made by mistake (twice, or on the wrong job). */}
      {entries.length > 0 && (
        <Card className="space-y-2">
          <h3 className="font-semibold">Parts booked on this job</h3>
          <ul className="divide-y divide-line">
            {entries.map((e) => (
              <li key={e.id} className="space-y-1.5 py-2">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                  <span className="font-mono text-[13px]">{e.bookingNumber}</span>
                  <span className="text-ink-3">{fmtMoment(e.producedAt.getTime())} · shift {e.shift}</span>
                  <span className="ml-auto tabular-nums"><b>{n(e.goodParts)}</b> good{e.rejectParts ? `, ${n(e.rejectParts)} rejected` : ""}</span>
                </div>
                <TakeBack action={undoBookingAction} bookingId={e.id} number={e.bookingNumber} fields={{ job: job.id, range }} />
              </li>
            ))}
          </ul>
          {entries.length > 1 && <p className="text-xs text-ink-3">Booked the same parts twice? Take back the extra entry. It can be taken back until QA checks the parts or the store moves them.</p>}
        </Card>
      )}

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
            {last && (
              <p role="note" className="rounded-[10px] bg-info-bg p-2.5 text-[13px] text-info-ink">
                <b>Filled in from the last booking</b> of this job ({n(last.good)} good, shift {last.shift0}, {last.at}). Saving adds these parts{left <= 0 ? `, and all ${n(job.qty)} planned are already booked` : ""}: change the numbers to what was made since.
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className={label}>Good parts<input name="goodParts" type="number" inputMode="numeric" min="0" step="1" required defaultValue={fill?.good} className={inputCls} /></label>
              <label className={label}>Rejected<input name="rejectParts" type="number" inputMode="numeric" min="0" step="1" defaultValue={fill?.rejects ?? 0} className={inputCls} /></label>
              <label className={label}>Shots<input name="shots" type="number" inputMode="numeric" min="1" step="1" required defaultValue={fill?.shots} className={inputCls} /></label>
              <label className={label}>Shift<select name="shift" defaultValue={fill?.shift ?? shiftAt(now)} className={inputCls}><option>A</option><option>B</option><option>C</option></select></label>
            </div>
            <div className="space-y-2">
              <p className="text-[13px] font-semibold">Material used <span className="font-normal text-ink-3">(scan or pick the lot)</span></p>
              {feed.feed.map((m, i) => <LotRow key={m.itemId} i={i} name={m.name} code={m.code} lots={m.lots} uom={m.uom} note={m.regrind ? "only if used" : undefined} initial={fill?.lots[m.itemId]} />)}
              <details open={!!fill?.extra.length}><summary className="cursor-pointer text-[13px] font-semibold text-accent">Used more than one lot?</summary><div className="space-y-2 pt-2">{[0, 1, 2].map((k) => <LotRow key={k} i={feed.feed.length + k} name="Another lot" lots={feed.feed.flatMap((m) => m.lots)} uom="Qty" initial={fill?.extra[k]} />)}</div></details>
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

      {/* A started job: Done, Needs more time and Not done are one question. One that hasn't started can only be called off. */}
      {!job.closedAt && started && (
        <Card>
          <JobOutcome job={job.id} range={range} left={left} over={over} defaultEnd={toInput(Math.max(job.end, now) + 2 * HOUR)}
            done={doneAction} notDone={notDoneAction} moreTime={moreTimeAction} />
        </Card>
      )}
      {!job.closedAt && !started && (
        <Card>
          <Form action={notDoneAction} className="space-y-3">
            {hidden}
            <h3 className="font-semibold">Can&apos;t run this job?</h3>
            <Reason>Reason</Reason>
            <button className={btnSecondaryCls}>Not done</button>
          </Form>
        </Card>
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

/** The job's last booking as form defaults: parts, shots and the lots used, the first lot of each BOM material on its own row and the rest below. */
async function lastBooking(jobId: string, feedItems: string[]) {
  const b = await db.productionBooking.findFirst({
    where: { planSlotId: jobId }, orderBy: { producedAt: "desc" },
    select: { goodParts: true, rejectParts: true, shots: true, shift: true, producedAt: true, lotUses: { select: { qty: true, lot: { select: { lotNumber: true, itemId: true } } } } },
  });
  if (!b) return null;
  const lots: Record<string, { lot: string; qty: number }> = {};
  const extra: { lot: string; qty: number }[] = [];
  for (const u of b.lotUses) {
    const row = { lot: u.lot.lotNumber, qty: Number(u.qty) };
    if (feedItems.includes(u.lot.itemId) && !lots[u.lot.itemId]) lots[u.lot.itemId] = row; else extra.push(row);
  }
  return { good: b.goodParts, rejects: b.rejectParts, shots: b.shots, shift0: b.shift, at: fmtMoment(b.producedAt.getTime()), lots, extra: extra.slice(0, 3) };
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
