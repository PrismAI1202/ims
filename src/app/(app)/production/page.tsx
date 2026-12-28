import { CrumbTail } from "@/components/breadcrumbs";
import Link from "next/link";
import { db } from "@/server/db";
import { requireView } from "@/server/auth/guard";
import { isBlend, type BomLineKind } from "@/server/services/bom-math";
import { can, canView } from "@/server/auth/permissions";
import { productionPlan } from "@/server/services/job-run";
import { DOWNTIME_LABEL } from "@/server/services/oee";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { SearchBar } from "@/components/search-bar";
import { CreateButton, CreatePanel, CreateProvider } from "@/components/new-panel";
import { asksForMaterial, ProductionFrame } from "@/components/production/production-frame";
import { JobRequestPanel } from "@/components/requests/job-request-panel";
import { findRun, jobMaterials, loadPlan } from "@/server/services/job-materials";
import { MachinePlan } from "@/components/production/machine-plan";
import { Card, DataTable, PageHeader, StatTile } from "@/components/ui";
import { TONE_CLASS } from "@/components/ui/tones";
import { Chips } from "@/components/ui/nav";
import { RANGES, shiftAt, type Range } from "@/lib/production-day";
import { fmtDay, fmtTime, plantDay } from "@/lib/plant-time";
import { href, matches } from "@/lib/url";
import { startAction, extraWorkAction, logStopAction, undoBookingAction } from "./actions";
import { TakeBack } from "@/components/production/take-back";
import { Assembly } from "./assembly";
import { JobPanel } from "./job-panel";

export const instant = false;

const LOT_ROWS = 4;
const n = (x: number) => x.toLocaleString("en-IN");

// "RM-PP 95% + MB-BLK 5% · regrind up to 25%": what the operator should be loading into the hopper.
function blendOf(lines: { kind: BomLineKind; pct: { toNumber(): number } | null; item: { code: string } }[], alternates: { kind: string; maxPct: { toNumber(): number } | null }[]) {
  const blend = lines.filter((l) => isBlend(l.kind)).map((l) => `${l.item.code} ${l.pct?.toNumber() ?? 0}%`).join(" + ");
  const regrind = alternates.filter((a) => a.kind === "REGRIND").reduce((a, x) => a + (x.maxPct?.toNumber() ?? 0), 0);
  return regrind > 0 ? `${blend} · regrind up to ${regrind}%` : blend;
}

type Search = { error?: string; ok?: string; q?: string; open?: string; view?: string; range?: string; job?: string; /** The job whose MR slip is open. */ mr?: string };

/** Production: the Planner's jobs for today, to book production on and mark done or not done. What was made before is under History. */
export default async function ProductionPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("production");
  const sp = await searchParams, q = sp.q?.trim() || undefined, now = new Date();
  const assembly = sp.view === "assembly", history = sp.view === "history" || (!!q && !sp.view), range: Range = sp.range && sp.range in RANGES ? (sp.range as Range) : "today";
  const canLog = can(user, "downtime.log");
  const plan = await loadPlan(db, now);
  const [machines, moulds, material] = await Promise.all([
    db.machine.findMany({ where: { active: true }, orderBy: { code: "asc" } }), db.mould.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    asksForMaterial(user) ? jobMaterials(plan) : null,
  ]);
  const slip = assembly && material ? await findRun(plan, material.jobs, sp.mr) : undefined;
  return (
    <CreateProvider defaultOpen={(sp.open === "extra" && "extra") || (sp.open === "stop" && "downtime")}>
      <ProductionFrame user={user} open={assembly ? "assembly" : history ? "history" : "plan"} jobs={material?.jobs} plan={plan}>
        <CrumbTail items={[{ label: assembly ? "Assembly" : history ? "History" : "Plan", tab: true }]} />
        <PageHeader title={assembly ? "Assembly" : history ? "Production history" : "Scheduled Production"} subtitle={assembly ? "Finish parts once the store has given what is added to them. QA checks them next" : history ? "What was made, and when machines stopped" : "Book production, and say if each job is done"}
          right={<div className="flex flex-wrap justify-end gap-2">{canLog && <CreateButton id="downtime" label="Log a stop" level="soft" />}<CreateButton id="extra" label="Work not on the plan" level="soft" /></div>} />
        <Flash error={sp.error} ok={sp.ok} />
        <div className="empty:hidden">
        <CreatePanel id="extra"><ExtraWork machines={machines} shift={shiftAt(now.getTime())} /></CreatePanel>
        {canLog && <CreatePanel id="downtime"><StopForm machines={machines} moulds={moulds} today={plantDay(now.getTime())} shift={shiftAt(now.getTime())} /></CreatePanel>}
        </div>
        {assembly ? <><Assembly canAsk={!!material} />{slip && <JobRequestPanel job={slip} today={material!.today} back="/production?view=assembly" demandLink={canView(user, "demand")} />}</> : history ? <History q={q} canBook={can(user, "production.book")} /> : <Plan range={range} open={sp.job} mr={sp.mr} now={now} plan={plan} material={material} demandLink={canView(user, "demand")} canStart={can(user, "production.book")} />}
      </ProductionFrame>
    </CreateProvider>
  );
}

async function Plan({ range, open, mr, now, plan, material, demandLink, canStart }: {
  canStart: boolean;
  range: Range; open?: string; mr?: string; now: Date; plan: Awaited<ReturnType<typeof loadPlan>>; /** Null for someone who doesn't ask for material. */ material: Awaited<ReturnType<typeof jobMaterials>> | null; demandLink: boolean;
}) {
  const { jobs, today, unanswered, missed, idle } = await productionPlan(range, db, now, plan);
  const base = href("/production", { range: range === "today" ? undefined : range }), job = jobs.find((j) => j.id === open);
  const asks = Object.fromEntries((material?.jobs ?? []).map((j) => [j.id, j.state])), slip = material ? await findRun(plan, material.jobs, mr) : undefined;
  // The slip opened from a job's panel goes back to that panel. Once its moulding is over, assembly and packing still take material.
  const jobHref = `${base}${base.includes("?") ? "&" : "?"}job=${job?.id}`;
  const canAskFor = !!material && !!job && ((!job.closedAt && !!asks[job.id]) || (job.end <= now.getTime() && (job.made > 0 || !job.closedAt)));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatTile n={today.running + today.behind} label="Running now" className={TONE_CLASS.info} />
        <StatTile n={today.notStarted} label="Not started on time" className={TONE_CLASS[today.notStarted ? "warn" : "neutral"]} />
        <StatTile n={today.behind} label="Behind the plan" className={TONE_CLASS[today.behind ? "danger" : "neutral"]} />
        <StatTile n={today.done} label="Done today" className={TONE_CLASS[today.done ? "ok" : "neutral"]} />
        <StatTile n={today.notDone} label="Not done today" className={TONE_CLASS[today.notDone ? "warn" : "neutral"]} />
      </div>
      <Chips label="Days shown" items={(Object.keys(RANGES) as Range[]).map((r) => ({ href: href("/production", { range: r === "today" ? undefined : r }), label: RANGES[r], active: r === range }))} />
      {unanswered > 0 && (range === "past"
        ? <p className="text-sm text-ink-2">{n(unanswered)} of these jobs {unanswered === 1 ? "needs" : "need"} an answer. Book the production, then say if each one is done.</p>
        : <p className="text-sm text-ink-2">{n(unanswered)} past job{unanswered === 1 ? " is" : "s are"} not marked done or not done. <Link href="/production?range=past" scroll={false} className="font-semibold text-accent">See them</Link></p>)}
      {missed > 0 && range !== "past" && <p className="text-sm text-ink-2">{n(missed)} job{missed === 1 ? "" : "s"} from before today {missed === 1 ? "wasn't" : "weren't"} started. <Link href="/production?range=past" scroll={false} className="font-semibold text-accent">See {missed === 1 ? "it" : "them"}</Link></p>}
      <MachinePlan key={range} jobs={jobs} range={range} now={now.getTime()} base={base} idle={idle} asks={asks} start={canStart ? startAction : undefined} />
      {slip && <JobRequestPanel job={slip} today={material!.today} back={job ? jobHref : base} demandLink={demandLink} />}
      {job && !slip && <JobPanel key={job.id} job={job} range={range} closeHref={base} now={now.getTime()} asks={canAskFor ? { state: job.closedAt ? undefined : asks[job.id], href: `${jobHref}&mr=${job.id}` } : undefined} />}
      {((open && !job) || (mr && !slip)) && <p role="status" className="text-sm text-ink-3">That job is not in this list any more. <Link href={base} scroll={false} className="font-semibold text-accent">Close</Link></p>}
    </div>
  );
}

const moment = (d: Date) => `${fmtDay(d.getTime())}, ${fmtTime(d.getTime())}`;

async function History({ q, canBook }: { q?: string; canBook: boolean }) {
  const [booked, stops] = await Promise.all([
    db.productionBooking.findMany({ orderBy: { producedAt: "desc" }, take: 200, include: { bom: { include: { fgItem: true } }, machine: true } }),
    db.downtime.findMany({ orderBy: { createdAt: "desc" }, take: 30, include: { machine: true } }),
  ]);
  const rows = booked.filter((b) => matches(q, b.bookingNumber, b.bom.fgItem.code, b.bom.fgItem.name, b.machine.code, `shift ${b.shift}`, b.note));
  return (
    <div className="space-y-4">
      <SearchBar q={q} keep={{ view: "history" }} placeholder="Search entry, part or machine" clearHref="/production?view=history" />
      <h2 className="font-semibold">Parts made</h2>
      {rows.length === 0 ? <Card><p className="text-sm text-ink-3">{q ? "Nothing matches that search." : "No production booked yet."}</p></Card> : (
        <DataTable scroll>
          <thead><tr><th>Entry</th><th>When</th><th>Machine</th><th>Part</th><th>Shift</th><th className="text-right">Good</th><th className="text-right">Rejected</th><th className="text-right">Shots</th><th className="text-right">Runner (kg)</th><th>Note</th>{canBook && <th><span className="sr-only">Take back</span></th>}</tr></thead>
          <tbody>
            {rows.map((b) => {
              const all = b.goodParts + b.rejectParts, rej = all ? (b.rejectParts / all) * 100 : 0;
              return (
                <tr key={b.id}>
                  <td className="font-semibold">{b.bookingNumber}</td><td data-sort={b.producedAt.toISOString()}>{moment(b.producedAt)}</td><td>{b.machine.code}</td><td title={b.bom.fgItem.name}>{b.bom.fgItem.code}</td><td>{b.shift}</td>
                  <td className="text-right" data-sort={b.goodParts}>{n(b.goodParts)}</td>
                  <td className={`text-right ${rej > 5 ? "font-semibold text-danger" : ""}`} data-sort={b.rejectParts}>{n(b.rejectParts)} ({rej.toFixed(1)}%)</td>
                  <td className="text-right" data-sort={b.shots}>{n(b.shots)}</td><td className="text-right" data-sort={Number(b.runnerKg)}>{Number(b.runnerKg)}</td><td>{b.note ?? "—"}</td>
                  {canBook && <td data-sort=""><TakeBack action={undoBookingAction} bookingId={b.id} number={b.bookingNumber} fields={{ from: "history" }} /></td>}
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
      <h2 className="font-semibold">Machine stops</h2>
      {stops.length === 0 ? <Card><p className="text-sm text-ink-3">No stops logged yet.</p></Card> : (
        <DataTable scroll>
          <thead><tr><th>Machine</th><th>Date</th><th>Shift</th><th>Reason</th><th className="text-right">Minutes</th><th>Note</th></tr></thead>
          <tbody>{stops.map((d) => <tr key={d.id}><td className="font-semibold">{d.machine.code}</td><td>{d.day.toISOString().slice(0, 10)}</td><td>{d.shift}</td><td>{DOWNTIME_LABEL[d.reason]}</td><td className="text-right">{n(d.minutes)}</td><td>{d.note ?? "—"}</td></tr>)}</tbody>
        </DataTable>
      )}
    </div>
  );
}

const label = "text-[13px]";
const ShiftSelect = ({ shift }: { shift: string }) => <label className={label}>Shift<select name="shift" defaultValue={shift} className={inputCls}><option>A</option><option>B</option><option>C</option></select></label>;

/** Parts made without a planned job: the same entry, with the reason it isn't on the plan. */
async function ExtraWork({ machines, shift }: { machines: { id: string; code: string }[]; shift: string }) {
  const [boms, bins] = await Promise.all([
    db.bom.findMany({ include: { fgItem: true, mould: true, lines: { include: { item: true } }, alternates: true }, orderBy: { fgItem: { code: "asc" } } }),
    db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }),
  ]);
  if (boms.length === 0) return <p className="rounded-xl bg-warn-bg p-3 text-sm text-warn-ink">No BOMs yet. Ask an admin to add one under BOMs.</p>;
  return (
    <Card>
      <h2 className="mb-1 font-semibold">Add work that is not on the plan</h2>
      <p className="mb-3 text-[13px] text-ink-3">For a planned job, open it in the list below instead.</p>
      <Form action={extraWorkAction} className="grid gap-3 md:grid-cols-4">
        <label className={`${label} md:col-span-2`}>Part
          <select name="bomId" required className={inputCls}>{boms.map((b) => <option key={b.id} value={b.id}>{b.fgItem.code} · {b.mould.code} ({b.mould.cavities} cav) · {blendOf(b.lines, b.alternates)}</option>)}</select>
        </label>
        <label className={label}>Machine<select name="machineId" required className={inputCls}>{machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}</select></label>
        <ShiftSelect shift={shift} />
        <label className={label}>Good parts<input name="goodParts" type="number" min="0" step="1" required className={inputCls} /></label>
        <label className={label}>Rejected parts<input name="rejectParts" type="number" min="0" step="1" defaultValue={0} className={inputCls} /></label>
        <label className={label}>Shots<input name="shots" type="number" min="1" step="1" required className={inputCls} /></label>
        <label className={label}>Runner weighed (kg)<input name="runnerKg" type="number" step="any" min="0" placeholder="Worked out from the mould" className={inputCls} /></label>
        <div className="space-y-2 md:col-span-4">
          <div className="text-[13px] font-semibold">Material lots used <span className="font-normal text-ink-3">(scan the lot tag of every resin, masterbatch and regrind)</span></div>
          {Array.from({ length: LOT_ROWS }, (_, i) => (
            <div key={i} className="grid gap-2 md:grid-cols-4">
              <input name={`lot_${i}`} placeholder="Lot tag" autoComplete="off" className={`${inputCls} md:col-span-3`} aria-label={`Material lot ${i + 1}`} />
              <input name={`lotqty_${i}`} type="number" min="0" step="any" placeholder="Quantity used" className={inputCls} aria-label={`Quantity used ${i + 1}`} />
            </div>
          ))}
        </div>
        <label className={label}>Regrind bin<select name="regrindBin" className={inputCls}><option value="">First storage bin</option>{bins.map((b) => <option key={b.id} value={b.code}>{b.code}</option>)}</select></label>
        <label className={`${label} md:col-span-3`}>Why is it not on the plan?<input name="note" required maxLength={300} className={inputCls} /></label>
        <div className="md:col-span-4"><button className={`${btnCls} w-full md:w-auto`}>Book production</button></div>
      </Form>
    </Card>
  );
}

function StopForm({ machines, moulds, today, shift }: { machines: { id: string; code: string }[]; moulds: { id: string; code: string }[]; today: string; shift: string }) {
  return (
    <Card>
      <h2 className="mb-3 font-semibold">Log a machine stop</h2>
      <Form action={logStopAction} className="grid gap-3 md:grid-cols-4">
        <label className={label}>Machine<select name="machineId" required className={inputCls}>{machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}</select></label>
        <label className={label}>Mould (optional)<select name="mouldId" className={inputCls}><option value="">—</option>{moulds.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}</select></label>
        <label className={label}>Date<input name="day" type="date" required defaultValue={today} max={today} className={inputCls} /></label>
        <ShiftSelect shift={shift} />
        <label className={`${label} md:col-span-2`}>Reason<select name="reason" required className={inputCls}>{Object.entries(DOWNTIME_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={label}>Stopped for (min)<input name="minutes" type="number" min="1" step="1" required className={inputCls} /></label>
        <label className={label}>Note<input name="note" className={inputCls} /></label>
        <div className="md:col-span-4"><button className={`${btnCls} w-full md:w-auto`}>Log stop</button></div>
      </Form>
    </Card>
  );
}
