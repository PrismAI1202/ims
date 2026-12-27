"use client";

import { Explain, ExplainField } from "@/components/info-tip";
import { useState } from "react";
import { Flash, inputCls } from "@/components/flash";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { extraParts, mouldingMin, oeeOf, PLAN_OEE, partsLeft, secOn, soonest, type PlanContext, type PlanRun } from "@/lib/machine-plan";
import { dueEnd, fmtDate, fmtDuration, fmtMoment, fromInput, MIN, plantDay, toInput } from "@/lib/plant-time";
import { ordersOf, type Cover } from "@/lib/plan-orders";
import type { JobOutcome } from "@/server/services/job-run";
import type { PlanPoWeek } from "@/server/services/planning";
import { blockAction, changeTimeAction, moveAction, planOeeAction, removeAction, updateAction, type PlanResult } from "@/app/(app)/planning/actions";
import { runLabel } from "@/lib/job-materials";
import type { JobNeeds } from "@/lib/plan-materials";
import { ShortList, WaitList } from "./short-list";
import { ALL, deliveryOption, OrdersFor, pickedFor, STOCK } from "./orders-for";

export type Send = (action: () => Promise<PlanResult>, done?: () => void) => void;
interface Base { ctx: PlanContext; send: Send; busy: boolean; error: string | null; onClose: () => void }
const n = (x: number) => x.toLocaleString("en-IN");
const label = "block text-[13px] font-semibold";
const MIN_OEE = 30; // as settings.ts MIN_OEE_PCT (a server module)

/** One run: what it is, how its time adds up, and changing it. Everything the mouse can do on the board can be done here. */
export function RunPanel({ run, needs, outcome, poWeeks, cover, late, clash, manage, demandLink, ctx, send, busy, error, onClose }: Base & { run: PlanRun; needs?: JobNeeds; outcome?: JobOutcome; poWeeks: PlanPoWeek[]; cover?: Cover<PlanPoWeek>; late: string | null; clash?: string; manage: boolean; demandLink: boolean }) {
  const part = run.fgItemId ? ctx.parts[run.fgItemId] : undefined;
  const machine = ctx.machines.find((m) => m.id === run.machineId);
  const [qty, setQty] = useState(String(run.qty ?? "")), [what, setWhat] = useState(run.forStock ? STOCK : run.demandLineId ?? ALL);
  const [machineId, setMachine] = useState(run.machineId), [start, setStart] = useState(toInput(run.start));
  const done = run.end <= ctx.now, running = !done && run.start < ctx.now;
  // The OEE this job allows for: the machine runs quantity x time per part / OEE, so stops, start-up and rejects fit in.
  const plantPct = Math.round((ctx.oee ?? PLAN_OEE) * 100), jobPct = Math.round(oeeOf(run, ctx) * 100);
  const [oee, setOee] = useState(String(jobPct));
  const sec = part ? secOn(part, run.machineId) : null;
  const oeeNum = Number(oee), oeeOk = Number.isInteger(oeeNum) && oeeNum >= MIN_OEE && oeeNum <= 100;
  const title = (run.kind === "JOB" && run.runNo ? `${runLabel(run.runNo)}: ` : "") + (run.kind === "JOB" ? part?.code ?? "Job" : run.kind === "PM" ? "Maintenance" : "Trial");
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
        {needs && !done && needs.short.length > 0 && <ShortList planned short={needs.short} />}
        {needs && !done && <WaitList waits={needs.waits} />}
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
            {run.kind === "JOB" && <><dt className="text-ink-3">Mould change <Explain word="Mould change" /></dt><dd>{run.setupMin ? fmtDuration(run.setupMin) : "None, the mould is already in"}</dd></>}
            {run.kind === "JOB" && <><dt className="text-ink-3">Moulding <Explain word="Moulding" /></dt><dd>{fmtDuration((run.end - run.start) / MIN - run.setupMin)}{run.qty ? ` for ${n(run.qty)} pcs` : ""}
              {run.qty ? <span className="ml-1.5 rounded bg-info-bg px-1.5 py-0.5 text-xs font-semibold text-info-ink">at {jobPct}% OEE</span> : null}
              {run.qty && sec ? <span className="block text-xs text-ink-3">Time for {n(run.qty + extraParts(run.qty, jobPct / 100))} pcs at full speed: {n(extraParts(run.qty, jobPct / 100))} extra for stops, start-up and rejects.</span> : null}
            </dd></>}
            <dt className="text-ink-3">Finishes</dt><dd className="font-semibold">{fmtMoment(run.end)}</dd>
            {part && <><dt className="text-ink-3">Mould</dt><dd>{part.mould}</dd><dt className="text-ink-3">Colour</dt><dd>{part.colour}</dd></>}
            {outcome && <><dt className="text-ink-3">Made <Explain word="Made" /></dt><dd className="font-semibold">{n(outcome.made)} of {n(run.qty ?? 0)}</dd></>}
            {outcome?.note && <><dt className="text-ink-3">Reason</dt><dd>{outcome.note}</dd></>}
            {run.note && <><dt className="text-ink-3">Note</dt><dd>{run.note}</dd></>}
          </dl>
        </Card>
        {manage && !done && run.kind === "JOB" && (
          <Card>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(() => { const g = pickedFor(what); return updateAction(run.id, count, g.demandLineId, g.forStock, oeeNum === plantPct ? null : oeeNum); }, onClose); }}>
              <h3 className="font-semibold">Change the quantity, OEE or what it is for</h3>
              <label className={label}>Quantity<input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" className={inputCls} /></label>
              <div className="rounded-lg border border-info-ink/20 bg-info-bg p-3">
                <ExplainField word="OEE for this job"><label className={label}>OEE for this job
                  <span className="relative mt-1 block max-w-32">
                    <input value={oee} onChange={(e) => setOee(e.target.value)} type="number" min={MIN_OEE} max="100" step="1" inputMode="numeric" className={`${inputCls} mt-0 pr-8`} />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-ink-3">%</span>
                  </span>
                </label></ExplainField>
                <p className="mt-1.5 text-[13px] text-ink-2">
                  {!oeeOk ? `Enter a whole % from ${MIN_OEE} to 100.`
                    : !(Number.isInteger(count) && count > 0) || !sec ? "The machine runs quantity × time per part ÷ OEE, so stops, start-up and rejects fit in."
                    : <>The machine runs <b>{fmtDuration(mouldingMin(count, sec, oeeNum / 100))}</b>: time for {n(count + extraParts(count, oeeNum / 100))} pcs at full speed, so <b>{n(extraParts(count, oeeNum / 100))} extra</b> for stops, start-up and rejects.</>}
                </p>
                <p className="mt-1 text-xs text-ink-3">{oeeNum === plantPct ? `The plant's planning OEE (${plantPct}%).` : `The plant plans at ${plantPct}%.`} Lower it to allow more extra on a difficult part.</p>
              </div>
              <label className={label}>What is it for?
                <select value={what} onChange={(e) => setWhat(e.target.value)} className={inputCls}>
                  <option value={ALL}>The orders due first</option>
                  {run.demandLineId && !poWeeks.some((w) => w.id === run.demandLineId) && <option value={run.demandLineId}>Current PO (delivered)</option>}
                  {poWeeks.map((w) => <option key={w.id} value={w.id}>{deliveryOption(w, w.open, "to send")}</option>)}
                  <option value={STOCK}>For stock, no PO</option>
                </select>
              </label>
              <Button type="submit" loading={busy} disabled={!(Number.isInteger(count) && count > 0) || !oeeOk}>Save changes</Button>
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
  const [pct, setPct] = useState(String(Math.round((ctx.oee ?? PLAN_OEE) * 100)));
  return (
    <SidePanel narrow title="Mould change and OEE" subtitle="How the plan times every job" onClose={onClose}>
      <Card>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(() => changeTimeAction(Number(min)), onClose); }}>
          <Flash error={error ?? undefined} />
          <ExplainField word="Minutes per mould change"><label className={label}>Minutes per mould change<input type="number" required min="0" max="1440" step="1" value={min} onChange={(e) => setMin(e.target.value)} className={inputCls} /></label></ExplainField>
          <p className="text-sm text-ink-3">Used for every mould without its own time. A big mould can have its own, under Moulds &amp; Machines, Mould settings. Jobs that haven’t started are worked out again when you save.</p>
          <Button type="submit" loading={busy}>Save</Button>
        </form>
      </Card>
      <Card className="mt-4">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(() => planOeeAction(Number(pct)), onClose); }}>
          <h3 className="font-semibold">Planning OEE</h3>
          <label className={label}>OEE the plan allows for
            <span className="relative mt-1 block max-w-32">
              <input type="number" required min={MIN_OEE} max="100" step="1" value={pct} onChange={(e) => setPct(e.target.value)} className={`${inputCls} mt-0 pr-8`} />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-ink-3">%</span>
            </span>
          </label>
          <p className="text-sm text-ink-3">A job runs quantity × time per part ÷ this, so stops, start-up and rejects fit in: at 85%, 100 parts get the time of 118. A job can have its own on its panel. Jobs that haven’t started are worked out again when you save.</p>
          <Button type="submit" loading={busy}>Save</Button>
        </form>
      </Card>
    </SidePanel>
  );
}

