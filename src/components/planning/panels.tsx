"use client";

import { useMemo, useState } from "react";
import { Flash, inputCls } from "@/components/flash";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { partsLeft, removeRuns, soonest, suggestPlan, type PlanContext, type PlanRun } from "@/lib/machine-plan";
import { DAY, dueEnd, fmtDate, fmtDuration, fmtMoment, fromInput, MIN, plantDay, toInput } from "@/lib/plant-time";
import { ordersOf, type Cover } from "@/lib/plan-orders";
import type { JobOutcome } from "@/server/services/job-run";
import type { NewJob, PlanBoardData, PlanPoWeek } from "@/server/services/planning";
import { blockAction, changeTimeAction, moveAction, removeAction, savePlanAction, updateAction, type PlanResult } from "@/app/(app)/planning/actions";
import { ALL, deliveryOption, OrdersFor, pickedFor, STOCK } from "./orders-for";

export type Send = (action: () => Promise<PlanResult>, done?: () => void) => void;
interface Base { ctx: PlanContext; send: Send; busy: boolean; error: string | null; onClose: () => void }
const n = (x: number) => x.toLocaleString("en-IN");
const label = "block text-[13px] font-semibold";

/** One run: what it is, how its time adds up, and changing it. Everything the mouse can do on the board can be done here. */
export function RunPanel({ run, outcome, poWeeks, cover, late, clash, manage, demandLink, ctx, send, busy, error, onClose }: Base & { run: PlanRun; outcome?: JobOutcome; poWeeks: PlanPoWeek[]; cover?: Cover<PlanPoWeek>; late: string | null; clash?: string; manage: boolean; demandLink: boolean }) {
  const part = run.fgItemId ? ctx.parts[run.fgItemId] : undefined;
  const machine = ctx.machines.find((m) => m.id === run.machineId);
  const [qty, setQty] = useState(String(run.qty ?? "")), [what, setWhat] = useState(run.forStock ? STOCK : run.demandLineId ?? ALL);
  const [machineId, setMachine] = useState(run.machineId), [start, setStart] = useState(toInput(run.start));
  const done = run.end <= ctx.now, running = !done && run.start < ctx.now;
  const title = run.kind === "JOB" ? part?.code ?? "Job" : run.kind === "PM" ? "Maintenance" : "Trial";
  const at = fromInput(start), count = Number(qty);
  const left = partsLeft(run, ctx.now), orders = cover ? ordersOf(cover, run.id) : [];
  return (
    <SidePanel narrow title={title} subtitle={`${machine?.code ?? "Retired machine"}${part ? `, ${part.name}` : ""}`} onClose={onClose}>
      <div className="space-y-4">
        <Flash error={error ?? undefined} />
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={outcome?.result === "NOT_DONE" ? "danger" : outcome?.result === "DONE" ? "ok" : running ? "info" : "neutral"}>{outcome?.result === "NOT_DONE" ? "Not done" : outcome?.result === "DONE" ? "Done" : done ? "Time over" : running ? "Running now" : "Waiting"}</Badge>
          {late && <Badge tone="danger">Due {fmtDate(late)}, finishes late</Badge>}
          {clash && <Badge tone="danger">Mould {part?.mould} is also on {clash} then</Badge>}
          {manage && !done && <Button size="sm" variant="danger-outline" className="ml-auto" loading={busy} onClick={() => send(() => removeAction(run.id), onClose)}>Take off the plan</Button>}
        </div>
        {run.kind === "JOB" && (
          <Card className="space-y-3">
            <div>
              <h3 className="font-semibold">What it’s for</h3>
              {!done && cover && <p className="text-[13px] text-ink-3">
                {running ? `Making ${n(run.qty ?? 0)} pcs, about ${n(left)} still to make. ` : `Making ${n(run.qty ?? 0)} pcs. `}
                {run.forStock ? "" : !run.demandLineId ? "No PO is picked, so they go to the orders due first."
                  : !orders.some((o) => o.shares.some((s) => s.delivery.id === run.demandLineId)) && "The delivery picked for it is already covered, so they go to the orders due first."}
              </p>}
            </div>
            {done ? <p className="text-sm text-ink-2">The time planned for this job is over. Its parts count as stock once production is booked and QC has passed them.</p>
              : cover && <OrdersFor forStock={run.forStock} orders={orders} spare={cover.spare.get(run.id) ?? 0} today={plantDay(ctx.now)} demandLink={demandLink} mine={running ? "Still to come" : "This job"} late={(due) => run.end > dueEnd(due)} />}
          </Card>
        )}
        <Card className="text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-ink-3">Starts</dt><dd>{fmtMoment(run.start)}</dd>
            {run.kind === "JOB" && <><dt className="text-ink-3">Mould change</dt><dd>{run.setupMin ? fmtDuration(run.setupMin) : "None, the mould is already in"}</dd></>}
            {run.kind === "JOB" && <><dt className="text-ink-3">Moulding</dt><dd>{fmtDuration((run.end - run.start) / MIN - run.setupMin)}{run.qty ? ` for ${n(run.qty)} pcs` : ""}</dd></>}
            <dt className="text-ink-3">Finishes</dt><dd className="font-semibold">{fmtMoment(run.end)}</dd>
            {part && <><dt className="text-ink-3">Mould</dt><dd>{part.mould}</dd><dt className="text-ink-3">Colour</dt><dd>{part.colour}</dd></>}
            {outcome && <><dt className="text-ink-3">Made</dt><dd className="font-semibold">{n(outcome.made)} of {n(run.qty ?? 0)}</dd></>}
            {outcome?.note && <><dt className="text-ink-3">Reason</dt><dd>{outcome.note}</dd></>}
            {run.note && <><dt className="text-ink-3">Note</dt><dd>{run.note}</dd></>}
          </dl>
        </Card>
        {manage && !done && run.kind === "JOB" && (
          <Card>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(() => { const g = pickedFor(what); return updateAction(run.id, count, g.demandLineId, g.forStock); }, onClose); }}>
              <h3 className="font-semibold">Change the quantity or what it is for</h3>
              <label className={label}>Quantity<input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" className={inputCls} /></label>
              <label className={label}>What is it for?
                <select value={what} onChange={(e) => setWhat(e.target.value)} className={inputCls}>
                  <option value={ALL}>The orders due first</option>
                  {run.demandLineId && !poWeeks.some((w) => w.id === run.demandLineId) && <option value={run.demandLineId}>Current PO (delivered)</option>}
                  {poWeeks.map((w) => <option key={w.id} value={w.id}>{deliveryOption(w, w.open, "to send")}</option>)}
                  <option value={STOCK}>For stock, no PO</option>
                </select>
              </label>
              <Button type="submit" loading={busy} disabled={!(Number.isInteger(count) && count > 0)}>Save changes</Button>
            </form>
          </Card>
        )}
        {manage && !done && (
          <Card>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (at !== null) send(() => moveAction(run.id, machineId, at), onClose); }}>
              <h3 className="font-semibold">Move it</h3>
              {running && <p className="text-[13px] text-ink-3">The plan says this has started. Move it if it hasn’t.</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={label}>Machine<MachineSelect ctx={ctx} value={machineId} onChange={setMachine} min={part?.minTonnage ?? null} /></label>
                <label className={label}>Start<input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} /></label>
              </div>
              <Button type="submit" variant="secondary" loading={busy} disabled={at === null}>Move</Button>
            </form>
          </Card>
        )}
      </div>
    </SidePanel>
  );
}

function MachineSelect({ ctx, value, onChange, min }: { ctx: PlanContext; value: string; onChange: (v: string) => void; min: number | null }) {
  return (
    <select value={value} required onChange={(e) => onChange(e.target.value)} className={inputCls}>
      <option value="" disabled>Choose a machine</option>
      {ctx.machines.map((m) => { const small = !!min && (m.tonnage ?? 0) < min; return <option key={m.id} value={m.id} disabled={small}>{m.code}, {m.tonnage ?? "?"} T{small ? " (too small)" : ""}</option>; })}
    </select>
  );
}

export function BlockPanel({ ctx, send, busy, error, onClose }: Base) {
  const [machineId, setMachine] = useState(""), [start, setStart] = useState(toInput(soonest(ctx.now))), [hours, setHours] = useState("4"), [kind, setKind] = useState("PM"), [note, setNote] = useState("");
  const at = fromInput(start);
  return (
    <SidePanel narrow title="Block a machine" subtitle="For maintenance or a mould trial. Jobs planned then move after it." onClose={onClose}>
      <Card>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (at !== null) send(() => blockAction({ machineId, start: at, hours: Number(hours), kind, note }), onClose); }}>
          <Flash error={error ?? undefined} />
          <label className={label}>Machine<MachineSelect ctx={ctx} value={machineId} onChange={setMachine} min={null} /></label>
          <label className={label}>For<select value={kind} onChange={(e) => setKind(e.target.value)} className={inputCls}><option value="PM">Maintenance</option><option value="TRIAL">Trial</option></select></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>Start<input type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} /></label>
            <label className={label}>Hours<input type="number" required min="0.25" step="0.25" value={hours} onChange={(e) => setHours(e.target.value)} className={inputCls} /></label>
          </div>
          <label className={label}>Note <span className="font-normal text-ink-3">(optional)</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className={inputCls} /></label>
          <Button type="submit" loading={busy}>Block time</Button>
        </form>
      </Card>
    </SidePanel>
  );
}

export function ChangeTimePanel({ ctx, send, busy, error, onClose }: Base) {
  const [min, setMin] = useState(String(ctx.changeMin));
  return (
    <SidePanel narrow title="Mould change time" subtitle="Taking the old mould out and fitting the new one" onClose={onClose}>
      <Card>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(() => changeTimeAction(Number(min)), onClose); }}>
          <Flash error={error ?? undefined} />
          <label className={label}>Minutes per mould change<input type="number" required min="0" max="1440" step="1" value={min} onChange={(e) => setMin(e.target.value)} className={inputCls} /></label>
          <p className="text-sm text-ink-3">Used for every mould without its own time. A big mould can have its own, under Maintenance, Mould settings. Jobs that haven’t started are worked out again when you save.</p>
          <Button type="submit" loading={busy}>Save</Button>
        </form>
      </Card>
    </SidePanel>
  );
}

/** Proposes a place for every job to plan. Nothing is saved until the planner says so. */
export function SuggestPanel({ data, ctx, send, busy, error, onClose }: Base & { data: PlanBoardData }) {
  const [over, setOver] = useState(false), [within, setWithin] = useState("all"), [skip, setSkip] = useState<Set<string>>(new Set());
  const waiting = ctx.runs.filter((r) => r.kind === "JOB" && r.start >= ctx.now);
  const base = useMemo(() => (over ? removeRuns(ctx, new Set(ctx.runs.filter((r) => r.kind === "JOB" && r.start >= ctx.now).map((r) => r.id))) : ctx), [ctx, over]);
  const until = within === "all" ? "9999" : plantDay(ctx.now + Number(within) * DAY);
  const jobs = (over ? data.fresh : data.jobs).filter((j) => j.due <= until);
  const key = jobs.map((j) => j.fgItemId).join() + [...skip].join();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the jobs and the skipped ones
  const { suggestions } = useMemo(() => suggestPlan(base, jobs.filter((j) => !skip.has(j.fgItemId))), [base, key]);
  const placed = suggestions.filter((s) => s.spot), not = suggestions.filter((s) => !s.spot);
  const code = new Map(ctx.machines.map((m) => [m.id, m.code]));
  const change = placed.reduce((a, s) => a + s.spot!.setupMin, 0), late = placed.filter((s) => s.spot!.late).length;
  // A part whose mould is busy elsewhere has to wait for it: there is one of each mould, so another machine doesn't help.
  const waitsFor = (s: (typeof placed)[number]) => {
    const mould = ctx.parts[s.fgItemId].mouldId;
    return [...base.runs, ...placed.filter((x) => x !== s).map((x) => ({ mouldId: ctx.parts[x.fgItemId].mouldId, fgItemId: x.fgItemId, end: x.spot!.end }))]
      .some((r) => r.mouldId === mould && r.end > ctx.now && r.end <= s.spot!.start && s.spot!.start - r.end < MIN) ? ctx.parts[s.fgItemId].mould : null;
  };
  const save = () => send(() => savePlanAction(placed.map((s): NewJob => ({ machineId: s.spot!.machineId, fgItemId: s.fgItemId, qty: s.qty, start: s.spot!.start, demandLineId: s.demandLineId })), over), onClose);
  return (
    <SidePanel title="Suggested plan" subtitle="Earliest due first, each on the machine that finishes it soonest" onClose={onClose}>
      <div className="space-y-4">
        <Flash error={error ?? undefined} />
        <Card className="grid gap-3 sm:grid-cols-2">
          <label className={label}>Orders due<select value={within} onChange={(e) => setWithin(e.target.value)} className={inputCls}><option value="all">Any time</option><option value="3">In the next 3 days</option><option value="7">In the next 7 days</option><option value="30">In the next 30 days</option></select></label>
          <label className={label}>Jobs already waiting<select value={over ? "over" : "keep"} onChange={(e) => setOver(e.target.value === "over")} className={inputCls}><option value="keep">Keep them where they are</option><option value="over">Take all {waiting.length} off and plan again</option></select></label>
        </Card>
        {placed.length > 0 ? (
          <>
            <p className="text-sm"><b className="font-semibold">{placed.length} job{placed.length === 1 ? "" : "s"}</b>, {fmtDuration(change)} of mould changes, {late ? <b className="font-semibold text-danger-ink">{late} finish after the due date</b> : "all on time"}.</p>
            <div className="overflow-x-auto rounded-[10px] border border-line bg-surface">
              <table className="w-full min-w-[46rem] text-left text-sm">
                <thead className="text-[13px] text-ink-3"><tr className="border-b border-line">{["Part", "Quantity", "Machine", "Mould change", "Start", "Finish", "Due", ""].map((h, i) => <th key={i} className={`px-3 py-2 font-semibold ${i === 1 ? "text-right" : ""}`}>{h || <span className="sr-only">Leave out</span>}</th>)}</tr></thead>
                <tbody>
                  {placed.map((s) => (
                    <tr key={s.fgItemId} className="border-b border-line last:border-0">
                      <td className="px-3 py-2 font-semibold">{ctx.parts[s.fgItemId].code}</td><td className="px-3 py-2 text-right tabular-nums">{n(s.qty)}</td><td className="px-3 py-2">{code.get(s.spot!.machineId)}{waitsFor(s) && <span className="block text-xs text-ink-3">after mould {waitsFor(s)} is free</span>}</td>
                      <td className="px-3 py-2">{s.spot!.setupMin ? fmtDuration(s.spot!.setupMin) : "None"}</td><td className="whitespace-nowrap px-3 py-2">{fmtMoment(s.spot!.start)}</td><td className="whitespace-nowrap px-3 py-2">{fmtMoment(s.spot!.end)}</td>
                      <td className="whitespace-nowrap px-3 py-2">{s.due && fmtDate(s.due)} {s.spot!.late && <Badge tone="danger">Late</Badge>}</td>
                      <td className="px-3 py-2"><button type="button" aria-label={`Leave out ${ctx.parts[s.fgItemId].code}`} onClick={() => setSkip(new Set([...skip, s.fgItemId]))} className="cursor-pointer font-semibold text-accent">Leave out</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : <p className="text-sm text-ink-3">There is nothing to plan for these orders.</p>}
        {not.length > 0 && <Card className="space-y-1 text-sm"><h3 className="font-semibold">{not.length} can’t be planned</h3><ul className="space-y-1">{not.map((s) => <li key={s.fgItemId}><b className="font-semibold">{ctx.parts[s.fgItemId]?.code}</b>: {s.reason}</li>)}</ul></Card>}
        <div className="flex flex-wrap gap-2">
          <Button loading={busy} disabled={placed.length === 0} onClick={save}>Save this plan</Button>
          {skip.size > 0 && <Button variant="ghost" onClick={() => setSkip(new Set())}>Put back {skip.size} left out</Button>}
        </div>
      </div>
    </SidePanel>
  );
}
