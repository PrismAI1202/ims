import Link from "next/link";
import { db } from "@/server/db";
import { jobChanges, jobFeed, type JobLine } from "@/server/services/job-run";
import { boughtParts, type BoughtPart } from "@/server/services/lot-use";
import { Form } from "@/components/form";
import { Amendment } from "@/components/amendment";
import { SeeAmendments } from "@/components/see-amendments";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, ProgressBar } from "@/components/ui";
import { ShortList, WaitList } from "@/components/planning/short-list";
import { JobChange } from "@/components/production/job-change";
import { JobOutcome } from "@/components/production/job-outcome";
import { suggestBooking } from "@/lib/booking-suggestion";
import { notGivenText, shiftAt, STATUS } from "@/lib/production-day";
import { fmtMoment, HOUR, toInput } from "@/lib/plant-time";
import { addPartsAction, doneAction, editJobAction, moreTimeAction, notDoneAction, reopenAction, startAction, undoBookingAction, undoStartAction } from "./actions";
import { actionButton } from "@/components/action-button";
import { JOB_STATE, type JobState } from "@/lib/job-materials";
import { StartJob } from "@/components/production/start-job";
import { FollowParts } from "@/components/production/follow-parts";
import { TakeBack } from "@/components/production/take-back";

const n = (x: number) => x.toLocaleString("en-IN");
const label = "block text-[13px] font-semibold [&_input]:font-normal [&_select]:font-normal";
const REASONS = ["Machine down", "No material", "Mould problem", "No operator", "Quality problem", "Power cut", "Slow cycle"];

/** The job's material, first thing in its panel: how far it is, and the way to its MR slips. */
function JobMaterial({ state, href }: { state?: JobState; href: string }) {
  const [text, button] = !state ? ["For assembly, packing, or extra", "Request material"] : state === "ask" ? ["Not asked for yet", "Generate MR"] : state === "more" ? ["The planner added parts: ask for the difference", "Generate MR"] : [null, "See MR slips"];
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-1"><h3 className="font-semibold">Material</h3>{text ? <p className="text-[13px] text-ink-3">{text}</p> : state && <Badge tone={JOB_STATE[state].tone}>{JOB_STATE[state].label}</Badge>}</div>
      <Link href={href} scroll={false} className={actionButton("soft")}>{button}</Link>
    </Card>
  );
}

/** One planned job: add what was made, say if it is done, or change it. */
export async function JobPanel({ job, range, closeHref, now, asks }: { job: JobLine; range: string; closeHref: string; now: number; /** For someone who asks for material: how far this job's is (none once its moulding is over), and where its slips open. */ asks?: { state?: JobState; href: string } }) {
  const started = job.start <= now, over = !job.closedAt && job.end <= now, left = Math.max(0, job.qty - job.made), noMaterial = notGivenText(job.material, "book");
  const [feed, machines, mould, bought] = job.closedAt ? [null, [], null, []] : await Promise.all([
    started ? jobFeed(job.id) : null, db.machine.findMany({ where: { active: true }, orderBy: { code: "asc" } }), db.mould.findFirst({ where: { code: job.mould }, select: { minTonnage: true } }),
    started ? boughtParts(job.id) : [],
  ]);
  // Once the job runs (or its planned time is over), offer the parts still to book, ready filled, to check and correct. Shots and material follow the parts (FollowParts).
  // The lots are the ones the last booking used, while they are still at the machine. What was booked before is never offered again.
  const last = feed ? await lastBooking(job.id) : null, ended = job.end <= now;
  const lotsFirst = feed?.feed.map((m) => ({ ...m, lots: lastFirst(m.lots, last?.lots.get(m.itemId)) })) ?? [];
  const sug = feed && (job.status !== "notStarted" || last) && left > 0 && !job.never
    ? suggestBooking({ left, cavities: feed.cavities, partWeightG: feed.partWeightG, runnerWeightG: feed.runnerWeightG, feed: lotsFirst }) : null;
  const fill = sug && { ...sug, shift: shiftAt(ended ? job.end - 1 : now) };
  const entries = await db.productionBooking.findMany({ where: { planSlotId: job.id }, orderBy: { producedAt: "desc" }, select: { id: true, bookingNumber: true, producedAt: true, shift: true, goodParts: true, rejectParts: true } });
  const changes = await jobChanges(job.id);
  const hidden = <><input type="hidden" name="job" value={job.id} /><input type="hidden" name="range" value={range} /></>;
  return (
    <SidePanel narrow title={`${job.machine}: ${job.part}`} subtitle={`${job.run}, ${job.name}`} closeHref={closeHref}>
      {asks && <JobMaterial {...asks} />}
      <SeeAmendments title={`Amendments to ${job.run}`} count={changes.length}>
        {changes.map((c) => <Amendment key={c.id} title={c.what} by={c.who} at={fmtMoment(c.at)} reason={c.reason} />)}
      </SeeAmendments>
      <datalist id="why">{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p><b className="font-display text-2xl font-bold tabular-nums">{n(job.made)}</b> <span className="text-ink-2">of {n(job.qty)} made</span></p>
          <Badge tone={STATUS[job.status].tone}>{STATUS[job.status].label}</Badge>
        </div>
        <ProgressBar value={Math.min(job.made, job.qty)} max={job.qty} />
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {job.never ? <><dt className="text-ink-3">Time</dt><dd>Never started</dd></> : <><dt className="text-ink-3">{started ? "Planned start" : "Starts"}</dt><dd>{fmtMoment(job.start)}</dd>{(job.startedAt || (started && job.made > 0)) && <><dt className="text-ink-3">Started</dt><dd>{job.startedAt ? `${fmtMoment(job.startedAt)}${job.startedBy ? ` by ${job.startedBy}` : ""}` : "Time not recorded"}</dd></>}<dt className="text-ink-3">{job.closedAt ? "Ended" : "Finishes"}</dt><dd>{fmtMoment(job.end)}</dd></>}
          <dt className="text-ink-3">For PO</dt><dd>{job.po === "stock" ? "Stock" : job.po}</dd>
          <dt className="text-ink-3">Mould</dt><dd>{job.mould}</dd>
          {job.note && <><dt className="text-ink-3">Reason</dt><dd>{job.note}</dd></>}
        </dl>
        {job.closedAt && <Form action={reopenAction}>{hidden}<button className={btnSecondaryCls}>Open again</button></Form>}
        {(job.status === "notStarted" || job.status === "waiting") && (
          <div className="space-y-1.5">
            <StartJob job={job} range={range} action={startAction} early={job.status === "waiting"} />
            <p className="text-[13px] text-ink-3">{notGivenText(job.material) ?? (job.status === "notStarted" ? over ? "Its planned time has passed. Press it when work on the machine begins: it runs from then, and later jobs on this machine wait." : "Press it when work on the machine begins, mould change included." : "It is planned for later. If it is starting early, the plan moves up and the planner is told.")}</p>
          </div>
        )}
        {job.startedAt && job.made === 0 && !job.closedAt && <Form action={undoStartAction}>{hidden}<button className="min-h-10 cursor-pointer text-[13px] font-semibold text-accent">Started by mistake? Take it back</button></Form>}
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

      {!job.closedAt && started && (noMaterial ? (
        <Card className="space-y-1">
          <h3 className="font-semibold">Book production</h3>
          <p role="note" className="text-sm text-warn-ink">{noMaterial}</p>
        </Card>
      ) : feed ? (
        <Card>
          <Form action={addPartsAction} className="space-y-3">
            {hidden}<input type="hidden" name="bomId" value={feed.bomId} /><input type="hidden" name="machineId" value={job.machineId} />
            <h3 className="font-semibold">Book production</h3>
            {sug && (
              <p role="note" className="rounded-[10px] bg-info-bg p-2.5 text-[13px] text-info-ink">
                <b>Filled in from the plan.</b> The job was planned for {n(job.qty)} parts{job.made > 0 ? ` and ${n(job.made)} are booked, so this is the other ${n(left)}` : ""}. The material is what the store gave this machine.
                {" "}{ended ? "If rejects, a stop or a different lot made it go otherwise, change the numbers before you save." : "The job is still running: if fewer are made so far, change Good parts, and the shots and material follow."}
              </p>
            )}
            {last && left <= 0 && (
              <p role="note" className="rounded-[10px] bg-info-bg p-2.5 text-[13px] text-info-ink">
                <b>All {n(job.qty)} planned parts are booked</b>, the last {n(last.good)} in shift {last.shift}, {last.at}. Book here only if more were made since.
              </p>
            )}
            {sug && <FollowParts cavities={feed.cavities} partWeightG={feed.partWeightG} runnerWeightG={feed.runnerWeightG} feed={lotsFirst.map(({ itemId, regrind, pct, lots }) => ({ itemId, regrind, pct, lots }))} />}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className={label}>Good parts<input name="goodParts" type="number" inputMode="numeric" min="0" step="1" required defaultValue={fill?.good} className={inputCls} /></label>
              <label className={label}>Rejected<input name="rejectParts" type="number" inputMode="numeric" min="0" step="1" defaultValue={0} className={inputCls} /></label>
              <label className={label}>Shots<input name="shots" type="number" inputMode="numeric" min="1" step="1" required defaultValue={fill?.shots} className={inputCls} /></label>
              <label className={label}>Shift<select name="shift" defaultValue={fill?.shift ?? shiftAt(now)} className={inputCls}><option>A</option><option>B</option><option>C</option></select></label>
            </div>
            <div className="space-y-2">
              <p className="text-[13px] font-semibold">Material used <span className="font-normal text-ink-3">(scan or pick the lot)</span></p>
              {feed.feed.map((m, i) => <LotRow key={m.itemId} i={i} name={m.name} code={m.code} lots={m.lots} uom={m.uom} note={m.regrind ? "only if used" : undefined} initial={fill?.lots[m.itemId]} />)}
              <details><summary className="cursor-pointer text-[13px] font-semibold text-accent">Used more than one lot?</summary><div className="space-y-2 pt-2">{[0, 1, 2].map((k) => <LotRow key={k} i={feed.feed.length + k} name="Another lot" lots={feed.feed.flatMap((m) => m.lots)} uom="Qty" />)}</div></details>
              {bought.length > 0 && <BoughtParts parts={bought} left={left} />}
            </div>
            <details><summary className="cursor-pointer text-[13px] font-semibold text-accent">Runner weight and note</summary>
              <div className="grid gap-3 pt-2 sm:grid-cols-2">
                <label className={label}>Runner weighed (kg)<input name="runnerKg" type="number" step="any" min="0" placeholder="Worked out from the mould" className={inputCls} /></label>
                <label className={label}>Note<input name="note" className={inputCls} /></label>
              </div>
            </details>
            <button className={btnCls}>Book production</button>
          </Form>
        </Card>
      ) : <Card><p className="text-sm text-ink-2">This part has no BOM, so production can&apos;t be booked. Ask an admin to add one.</p></Card>)}

      {/* A started job: Done, Needs more time and Not done are one question. One that hasn't started is changed or called off below, by its reason. */}
      {!job.closedAt && started && (
        <Card>
          <JobOutcome job={job.id} range={range} left={left} over={over} defaultEnd={toInput(Math.max(job.end, now) + 2 * HOUR)}
            done={doneAction} notDone={notDoneAction} moreTime={moreTimeAction} />
        </Card>
      )}
      {!job.closedAt && !over && (
        <Card>
          <JobChange job={job.id} range={range} machineId={job.machineId} start={job.made === 0 ? toInput(job.start) : null} qty={job.qty} made={job.made} canDrop={!started} change={editJobAction} notDone={notDoneAction}
            machines={machines.map((m) => { const small = !!mould?.minTonnage && (m.tonnage ?? 0) < mould.minTonnage; return { id: m.id, small, label: `${m.code}, ${m.tonnage ?? "?"} T${small ? " (too small)" : ""}` }; })} />
        </Card>
      )}
    </SidePanel>
  );
}

const lastFirst = (lots: string[], last: string | undefined) => (last && lots.includes(last) ? [last, ...lots.filter((l) => l !== last)] : lots);

/** The job's last booking, and the first lot it used of each material. */
async function lastBooking(jobId: string) {
  const b = await db.productionBooking.findFirst({
    where: { planSlotId: jobId }, orderBy: { producedAt: "desc" },
    select: { goodParts: true, shift: true, producedAt: true, lotUses: { select: { lot: { select: { lotNumber: true, itemId: true } } } } },
  });
  if (!b) return null;
  const lots = new Map<string, string>();
  for (const u of b.lotUses) if (!lots.has(u.lot.itemId)) lots.set(u.lot.itemId, u.lot.lotNumber);
  return { good: b.goodParts, shift: b.shift, at: fmtMoment(b.producedAt.getTime()), lots };
}

/** Bought-out parts moulded in: nobody scans their packs, so this says what will be booked and warns when the store gave too few. */
function BoughtParts({ parts, left }: { parts: BoughtPart[]; left: number }) {
  return (
    <div className="space-y-1 border-t border-line pt-2">
      <p className="text-[13px] font-semibold">Bought-out parts <span className="font-normal text-ink-3">(booked for you from the lots the store gave this job)</span></p>
      {parts.map((p) => {
        const need = p.perPart * left, short = Math.round((need - p.atMachine) * 1000) / 1000;
        return (
          <p key={p.itemId} className="text-[13px] text-ink-2">
            {p.name} ({p.code}): {n(p.perPart)} in each part, {n(p.atMachine)} at the machine
            {short > 0 && <span className="block font-semibold text-warn-ink">{n(short)} too few for the {n(left)} parts left to make. Ask the store for them.</span>}
          </p>
        );
      })}
    </div>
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
