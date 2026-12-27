"use client";

import { Explain } from "@/components/info-tip";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Truck, X } from "lucide-react";
import { Flash } from "@/components/flash";
import { SidePanel } from "@/components/side-panel";
import { Badge } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { removeRuns, suggestPlan, type PlanContext, type PlanRun, type ReadyAt, type Suggestion } from "@/lib/machine-plan";
import { carried, freeStock, materialTotals, mostParts, newShorts, planNeeds, runReadyAt, shortFor, stopped, waitText, type MaterialTotal, type Short } from "@/lib/plan-materials";
import { deliveryFates, type DeliveryFate } from "@/lib/plan-orders";
import { DAY, dayStart, dueEnd, fmtDate, fmtDay, fmtDuration, fmtTime, HOUR, MIN, plantDay } from "@/lib/plant-time";
import type { NewJob, PlanBoardData, PlanJob, PlanPoWeek } from "@/server/services/planning";
import { savePlanAction } from "@/app/(app)/planning/actions";
import { runLabel } from "@/lib/job-materials";
import type { Send } from "./panels";

/**
 * Suggest plan: a ready-made plan for the orders no job covers yet, shown on a timeline beside what is already planned, so the planner
 * sees what it adds before adding it. Nothing is saved until "Add … to the plan".
 */
type Kind = "ok" | "late" | "overdue";
type Show = Kind | "all" | "unplanned";
type Placed = Suggestion & { id: string; spot: NonNullable<Suggestion["spot"]> };
const WORST: Kind[] = ["overdue", "late", "ok"];

const EVER = 8e15; // no start yet: with every accepted delivery in
const n = (x: number) => x.toLocaleString("en-IN");
const HATCH = "repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 45%, transparent) 0 2px, transparent 2px 6px)";
const BAR: Record<Kind | "old", string> = {
  ok: "border-ok-ink/50 bg-ok-bg text-ok-ink", late: "border-warn-ink/50 bg-warn-bg text-warn-ink",
  overdue: "border-danger-ink/50 bg-danger-bg text-danger-ink", old: "border-line bg-surface-sunken text-ink-3",
};
const WITHIN = [["all", "All orders"], ["3", "Due in 3 days"], ["7", "Due in 7 days"], ["30", "Due in 30 days"]] as const;

export function SuggestPanel({ data, ctx, send, busy, error, onClose }: { data: PlanBoardData; ctx: PlanContext; send: Send; busy: boolean; error: string | null; onClose: () => void }) {
  const [over, setOver] = useState(false), [within, setWithin] = useState("all"), [skip, setSkip] = useState<Set<string>>(new Set());
  const [show, setShow] = useState<Show>("all"), [view, setView] = useState<"timeline" | "list">("timeline"), [sel, setSel] = useState<string | null>(null);

  const waiting = ctx.runs.filter((r) => r.kind === "JOB" && r.start >= ctx.now);
  const base = useMemo(() => (over ? removeRuns(ctx, new Set(ctx.runs.filter((r) => r.kind === "JOB" && r.start >= ctx.now).map((r) => r.id))) : ctx), [ctx, over]);
  const until = within === "all" ? "9999" : plantDay(ctx.now + Number(within) * DAY);
  const jobs = (over ? data.fresh : data.jobs).filter((j) => j.due <= until);
  const order = new Map<string, PlanJob>(jobs.map((j) => [j.fgItemId, j]));
  const key = jobs.map((j) => j.fgItemId).join() + [...skip].join();
  // Only parts there is raw material for, in the stores or on an accepted order, earliest due first. The rest are listed with what is missing.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the jobs and the skipped ones
  const { able, noMaterial, readyOf, totals } = useMemo(() => {
    const want = jobs.filter((j) => !skip.has(j.fgItemId)).sort((a, b) => a.due.localeCompare(b.due) || a.fgItemId.localeCompare(b.fgItemId));
    const runs = want.map((j): PlanRun => ({ id: `want:${j.fgItemId}`, machineId: "", kind: "JOB", start: EVER, end: EVER + 1, setupMin: 0, qty: j.qty, fgItemId: j.fgItemId, mouldId: null, demandLineId: null, note: "" }));
    const left = new Set(base.runs.map((r) => r.id)), mat = carried(data.materials, ctx.runs.filter((r) => !left.has(r.id)), runs);
    const shorts = newShorts([...base.runs, ...runs], runs.map((r) => r.id), mat, ctx.now), of = (j: PlanJob) => shorts.get(`want:${j.fgItemId}`);
    const runOf = new Map(runs.map((r) => [r.fgItemId, r])), using = [...base.runs, ...runs.filter((r) => !stopped(shorts.get(r.id)))];
    // A part short of material is still planned for what the material covers, earliest deliveries first; only the rest is left out.
    // Each one takes its share before the next is looked at, so two parts can't count the same stock twice.
    const able = want.filter((j) => !stopped(of(j))), noMaterial: { j: PlanJob; short: Short[]; most: number }[] = [];
    for (const j of want.filter((x) => stopped(of(x)))) {
      const free = freeStock(using, mat, ctx.now), most = mostParts(j.fgItemId, j.qty, free, mat), short = shortFor(j.fgItemId, j.qty, free, mat).filter((x) => x.stops);
      noMaterial.push({ j, short: short.length ? short : of(j)!.filter((x) => x.stops), most });
      if (most <= 0) continue;
      const run = { ...runOf.get(j.fgItemId)!, qty: most };
      runOf.set(j.fgItemId, run); using.push(run); able.push({ ...j, qty: most });
    }
    able.sort((a, b) => a.due.localeCompare(b.due) || a.fgItemId.localeCompare(b.fgItemId));
    // When a part's material is in, once the jobs placed before it have theirs. Its earlier requests count under the name `want:`.
    const alias = new Map<PlanRun, PlanRun>(), named = (r: PlanRun) => (r.id.startsWith("new:s") ? alias.get(r) ?? alias.set(r, { ...r, id: `want:${r.fgItemId}` }).get(r)! : r);
    const readyOf: ReadyAt = (j, placed) => runReadyAt(runOf.get(j.fgItemId)!, freeStock(placed.map(named), mat, ctx.now), mat, ctx.now);
    return { able, readyOf, noMaterial, totals: noMaterial.length ? materialTotals(runs, base.runs, mat, ctx.now) : [] };
  }, [base, key, data.materials]);
  const { suggestions, ctx: after } = useMemo(() => suggestPlan(base, able, readyOf), [base, able, readyOf]);
  const needs = useMemo(() => planNeeds(after.runs, data.materials, after.now), [after, data.materials]);
  const deliveries = (id: string) => [...new Set((needs.get(id)?.waits ?? []).map(waitText))];
  const placed = suggestions.flatMap((s, i): Placed[] => (s.spot ? [{ ...s, spot: s.spot, id: `new:s${i}` }] : [])), not = suggestions.filter((s) => !s.spot);
  const onDelivery = placed.filter((s) => deliveries(s.id).length > 0).length;
  const change = placed.reduce((a, s) => a + s.spot.setupMin, 0);

  const today = plantDay(ctx.now), tomorrow = plantDay(ctx.now + DAY);
  // The cards count customer deliveries over the whole plan, kept jobs and new ones alike, so the total and the overdue ones are the same
  // whichever choice is made above, and only what the choice really changes moves.
  const fates = useMemo(() => deliveryFates<PlanPoWeek>(after, data.poWeeks, data.stock), [after, data]);
  const madeBy = useMemo(() => {
    const m = new Map<string, DeliveryFate<PlanPoWeek>[]>();
    for (const f of fates) for (const id of f.jobs) m.set(id, [...(m.get(id) ?? []), f]);
    return m;
  }, [fates]);
  const count = { all: fates.length, ok: 0, late: 0, overdue: 0, unplanned: 0 };
  for (const f of fates) count[f.fate]++;
  const showing: Show = count[show] > 0 ? show : "all";
  const inShow = (id: string) => showing === "all" || !!madeBy.get(id)?.some((f) => f.fate === showing);
  // A job is as urgent as the worst delivery it makes parts for; that is the delivery its badge talks about.
  const worst = (id: string) => WORST.flatMap((k) => madeBy.get(id)?.find((f) => f.fate === k) ?? [])[0];
  const kindOf = (id: string): Kind => (worst(id)?.fate ?? "ok") as Kind;
  const kept = base.runs.filter((x) => x.kind === "JOB" && x.fgItemId && x.end > ctx.now);
  const when = (ms: number) => `${plantDay(ms) === today ? "Today" : plantDay(ms) === tomorrow ? "Tomorrow" : fmtDay(ms)} ${fmtTime(ms)}`;
  const span = (s: Placed) => `${when(s.spot.start)} to ${plantDay(s.spot.end) === plantDay(s.spot.start) ? fmtTime(s.spot.end) : when(s.spot.end)}`;
  // Why a delivery still has parts no job makes: the first reason that applies to its part.
  const whyNot = (partId: string) => {
    const nm = noMaterial.find((x) => x.j.fgItemId === partId), cant = not.find((s) => s.fgItemId === partId);
    if (skip.has(partId)) return "You left it out";
    if (nm) return `Not enough ${nm.short.map((x) => x.code).join(" and ")}`;
    if (cant) return cant.reason;
    if (!jobs.some((j) => j.fgItemId === partId)) return within === "all" ? "Not in this plan" : "Due after the days chosen above";
    return "Not enough planned";
  };
  const leaveOut = (id: string) => { setSkip(new Set([...skip, id])); if (sel === id) setSel(null); };

  // A part whose mould is busy elsewhere has to wait for it: there is one of each mould, so another machine doesn't help.
  const waitsFor = (s: Placed) => {
    const mould = ctx.parts[s.fgItemId].mouldId;
    return [...base.runs, ...placed.filter((x) => x !== s).map((x) => ({ mouldId: ctx.parts[x.fgItemId].mouldId, end: x.spot.end }))]
      .some((r) => r.mouldId === mould && r.end > ctx.now && r.end <= s.spot.start && s.spot.start - r.end < MIN) ? ctx.parts[s.fgItemId].mould : null;
  };
  const status = (id: string) => {
    const f = worst(id);
    if (!f) return madeBy.has(id) ? <Badge>Part of an order</Badge> : <Badge>For stock</Badge>;
    const d = Math.round((Date.parse(today) - Date.parse(f.delivery.due)) / DAY);
    return <>{f.fate === "overdue" ? <Badge tone="danger">{d} day{d === 1 ? "" : "s"} overdue</Badge>
      : f.fate === "late" ? <Badge tone="warn">{fmtDuration((f.end! - dueEnd(f.delivery.due)) / MIN)} late</Badge> : <Badge tone="ok">On time</Badge>}
      <span className="text-xs text-ink-3">due {fmtDate(f.delivery.due)}</span></>;
  };
  const forWhom = (s: Placed) => { const o = order.get(s.fgItemId); return o ? `for ${o.customer}${o.po ? `, PO ${o.po}` : ""}${o.orders > 1 ? ` and ${o.orders - 1} more ${o.orders > 2 ? "deliveries" : "delivery"}` : ""}` : ""; };

  // Days from today to the last delivery of these parts, so Materials to buy counts every order this plan looks at.
  const lookAheadAll = Math.min(365, Math.max(7, ...jobs.flatMap((j) => data.poWeeks[j.fgItemId] ?? []).map((w) => Math.ceil((Date.parse(w.due) - Date.parse(today)) / DAY) + 1)));
  const save = () => send(() => savePlanAction(placed.map((s): NewJob => ({ machineId: s.spot.machineId, fgItemId: s.fgItemId, qty: s.qty, start: s.spot.start, demandLineId: s.demandLineId })), over), onClose);
  const picked = placed.find((s) => s.fgItemId === sel);
  const W = waiting.length;

  const tiles: [Show, string, string][] = [["all", "Deliveries to make", ""], ["ok", "On time", "text-ok-ink"], ["late", "Will finish late", "text-warn-ink"], ["overdue", "Were due before today", "text-danger-ink"]];

  return (
    <SidePanel full title="Suggested plan" subtitle="Jobs for the orders that are not on the machine plan yet. Look it over, then add it."
      onClose={onClose}
      footer={<>
        <Button loading={busy} disabled={placed.length === 0} onClick={save}>{over ? `Replace the plan with these ${placed.length} jobs` : `Add these ${placed.length} jobs to the plan`}</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        {skip.size > 0 && <Button variant="ghost" onClick={() => setSkip(new Set())}>Put back {skip.size} left out</Button>}
      </>}>
      <Flash error={error ?? undefined} />

      {/* What pressing the button will do, in one sentence. */}
      <p className="rounded-xl border border-primary/30 bg-primary-soft px-4 py-3 text-[15px] leading-relaxed text-primary-ink">
        {placed.length === 0 ? noMaterial.length > 0 ? "None of these orders has enough material to be planned yet. What is missing is listed below." : "There is nothing to add for these orders." : over
          ? <>This takes the <b>{W} jobs that haven’t started</b> off the plan and plans them again together with the new orders: <b>{placed.length} jobs</b> in all. Jobs running now are not touched.</>
          : <>This adds <b>{placed.length} new job{placed.length === 1 ? "" : "s"}</b> to the free time on the machines{W > 0 && <>. The <b>{W} jobs already planned stay where they are</b></>}. Nothing changes until you press the button below.</>}
      </p>

      <div className="grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)]">
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-semibold">Which orders to plan</legend>
          <div className="flex flex-wrap gap-1 rounded-[10px] bg-surface-sunken p-1">
            {WITHIN.map(([v, t]) => (
              <button key={v} type="button" aria-pressed={within === v} onClick={() => setWithin(v)}
                className={cn("min-h-9 cursor-pointer rounded-md px-3 text-sm font-medium text-ink-2", within === v && "bg-surface font-semibold text-ink shadow-sm")}>{t}</button>
            ))}
          </div>
        </fieldset>
        {W > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-semibold">The {W} jobs already on the plan</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {([[false, "Leave them where they are", "New jobs go into the free time around them. Safest: nothing the floor expects moves."],
                [true, "Plan them again", `Take all ${W} off and plan everything together, earliest due first. Can finish more on time, but moves jobs.`]] as const).map(([v, t, d]) => (
                <label key={t} className={cn("flex cursor-pointer gap-2.5 rounded-xl border bg-surface p-3", over === v ? "border-primary ring-2 ring-primary/30" : "border-line hover:border-border-strong")}>
                  <input type="radio" name="over" checked={over === v} onChange={() => { setOver(v); setSel(null); }} className="mt-1 size-4 accent-primary" />
                  <span><span className="block text-sm font-semibold">{t}</span><span className="block text-xs text-ink-3">{d}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </div>

      {placed.length > 0 && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
            <h3 className="mb-1.5 text-[13px] font-semibold">How customer deliveries come out with this plan</h3>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
              {tiles.map(([k, name, tone]) => (
                <button key={k} type="button" aria-pressed={showing === k} onClick={() => setShow(k)} disabled={count[k] === 0 && k !== "all"}
                  className={cn("flex min-h-11 cursor-pointer items-baseline gap-2 rounded-xl border bg-surface px-3.5 py-2 text-left disabled:cursor-default disabled:opacity-50", showing === k ? "border-primary ring-2 ring-primary/30" : "border-line hover:border-border-strong")}>
                  <span className={cn("text-xl font-semibold tabular-nums", tone)}>{count[k]}</span><span className="text-[13px] font-semibold">{name}</span>
                </button>
              ))}
              {count.unplanned > 0 && (
                <button type="button" aria-pressed={showing === "unplanned"} onClick={() => setShow(showing === "unplanned" ? "all" : "unplanned")}
                  className={cn("flex min-h-11 cursor-pointer items-baseline gap-2 rounded-xl border border-dashed bg-surface px-3.5 py-2 text-left", showing === "unplanned" ? "border-primary ring-2 ring-primary/30" : "border-border-strong hover:border-ink-3")}>
                  <span className="text-xl font-semibold tabular-nums">{count.unplanned}</span><span className="text-[13px] font-semibold">Not planned</span>
                </button>
              )}
            </div>
            </div>
            <nav aria-label="View" className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
              {(["timeline", "list"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn("min-h-9 cursor-pointer rounded-md px-3 text-sm font-medium capitalize text-ink-2", view === v && "bg-surface font-semibold text-ink shadow-sm")}>{v}</button>
              ))}
            </nav>
          </div>
          {showing === "unplanned" && <NotPlanned fates={fates.filter((f) => f.fate === "unplanned")} ctx={ctx} why={whyNot} />}
          <p className="text-sm text-ink-2">{showing === "overdue" ? "No plan can make these on time; the plan makes them as early as it can. " : ""}One job can make parts for several deliveries. Earliest due first, each on the machine that finishes it soonest. {fmtDuration(change)} of mould changes in all.</p>

          {view === "timeline" ? (
            <>
              {picked ? (
                <div className="flex min-h-[3.75rem] flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-primary/40 bg-surface px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1"><b className="font-semibold">{ctx.parts[picked.fgItemId].code}</b> <span className="tabular-nums">{n(picked.qty)}</span> pcs <span className="text-ink-3">{ctx.parts[picked.fgItemId].name}</span>
                    <span className="block text-ink-2">On {ctx.machines.find((m) => m.id === picked.spot.machineId)?.code}, {span(picked)}. {picked.spot.setupMin ? `Mould change ${fmtDuration(picked.spot.setupMin)} first.` : "Mould already in."} <span className="text-ink-3">{forWhom(picked)}</span></span>
                    {deliveries(picked.id).length > 0 && <span className="block text-warn-ink">Waits for {deliveries(picked.id).join("; ")}. If it’s late, the job can’t run.</span>}</span>
                  <span className="flex items-center gap-2">{status(picked.id)}</span>
                  <Button variant="ghost" size="sm" onClick={() => leaveOut(picked.fgItemId)}><X size={16} aria-hidden />Leave out</Button>
                </div>
              ) : <p className="flex min-h-[3.75rem] items-center rounded-xl border border-dashed border-line px-4 text-sm text-ink-3">Tap a coloured job to see what it is for, or to leave it out.</p>}
              <Timeline ctx={ctx} old={base.runs} placed={placed} kindOf={kindOf} dim={(id) => !inShow(id)} sel={sel} onSel={setSel} />
            </>
          ) : (
            <div className="space-y-3">
              {ctx.machines.map((m) => ({ m, list: placed.filter((s) => s.spot.machineId === m.id && inShow(s.id)).sort((a, b) => a.spot.start - b.spot.start), old: kept.filter((x) => x.machineId === m.id && inShow(x.id)) })).filter((g) => g.list.length + g.old.length > 0).map(({ m, list, old }) => (
                <section key={m.id} className="overflow-hidden rounded-[10px] border border-line bg-surface">
                  <h3 className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line bg-surface-sunken px-3 py-2 text-sm">
                    <span><b className="font-semibold">{m.code}</b>{m.tonnage ? <span className="text-ink-3"> {m.tonnage} T</span> : null}, {list.length} new job{list.length === 1 ? "" : "s"}{old.length > 0 && `, ${old.length} already on the plan`}</span>
                    <span className="text-xs text-ink-3">busy until {when(Math.max(...list.map((s) => s.spot.end), ...old.map((x) => x.end)))}</span>
                  </h3>
                  <ul className="divide-y divide-line">
                    {old.map((x) => (
                      <li key={x.id} className="grid items-center gap-x-4 gap-y-1 bg-surface-sunken/50 px-3 py-2.5 text-sm md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1fr)_2.5rem]">
                        <span className="min-w-0"><b className="font-semibold">{ctx.parts[x.fgItemId!]?.code}</b> <span className="tabular-nums">{n(x.qty ?? 0)}</span> <span className="text-ink-3">pcs</span>
                          <span className="block truncate text-xs text-ink-3">{ctx.parts[x.fgItemId!]?.name}</span></span>
                        <span>{when(x.start)} to {when(x.end)}<span className="block text-xs text-ink-3">Already on the plan, stays as it is</span></span>
                        <span className="flex flex-wrap items-center gap-2">{status(x.id)}</span>
                      </li>
                    ))}
                    {list.map((s) => {
                      const part = ctx.parts[s.fgItemId], wait = waitsFor(s);
                      return (
                        <li key={s.fgItemId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-3 py-2.5 text-sm md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]">
                          <span className="min-w-0"><b className="font-semibold">{part.code}</b> <span className="tabular-nums">{n(s.qty)}</span> <span className="text-ink-3">pcs</span>
                            <span className="block truncate text-xs text-ink-3">{part.name} {forWhom(s)}</span></span>
                          <span className="order-3 col-span-2 md:order-none md:col-span-1">
                            <span className="whitespace-nowrap">{span(s)}</span>
                            <span className="block text-xs text-ink-3">{s.spot.setupMin ? `Mould change ${fmtDuration(s.spot.setupMin)}` : "Mould already in"}{wait ? `, after mould ${wait} is free` : ""}</span>
                            {deliveries(s.id).length > 0 && <span className="block text-xs font-medium text-warn-ink">Waits for {deliveries(s.id).join("; ")}</span>}
                          </span>
                          <span className="order-4 col-span-2 flex flex-wrap items-center gap-2 md:order-none md:col-span-1">{status(s.id)}</span>
                          <button type="button" aria-label={`Leave out ${part.code}`} title="Leave out of this plan" onClick={() => leaveOut(s.fgItemId)}
                            className="flex size-10 cursor-pointer items-center justify-center rounded-lg text-ink-3 hover:bg-surface-sunken hover:text-danger-ink"><X size={18} aria-hidden /></button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
      {onDelivery > 0 && (
        <p className="flex items-start gap-2 rounded-xl bg-warn-bg p-4 text-sm text-warn-ink"><Truck size={18} aria-hidden className="mt-0.5 flex-none" /><span><b className="font-semibold">{onDelivery === 1 ? "1 of these jobs waits" : `${onDelivery} of these jobs wait`} for a delivery,</b> and can’t run if it is late. Planned from the day after the delivery is due.</span></p>
      )}
      {noMaterial.length > 0 && (
        <div className="space-y-2 rounded-xl border border-danger-ink/40 bg-danger-bg p-4 text-sm text-danger-ink">
          <h3 className="font-semibold">Not enough material for {noMaterial.length === 1 ? "1 part" : `${noMaterial.length} parts`}</h3>
          <ul className="space-y-1.5">{noMaterial.map(({ j, short, most }) => (
            <li key={j.fgItemId} className="space-y-1">
              <p><b className="font-semibold">{ctx.parts[j.fgItemId]?.code}</b> {n(j.qty)} pcs still to plan. {most > 0
                ? skip.has(j.fgItemId) ? `There is material for ${n(most)}.` : <>This plan makes <b className="font-semibold">{n(most)}</b>, the earliest deliveries first. The other <b className="font-semibold">{n(j.qty - most)}</b> wait for {names(short)}.</>
                : `None of it can be planned until ${names(short)} ${short.length === 1 ? "comes" : "come"} in.`}</p>
            </li>
          ))}</ul>
          {totals.length > 0 && <Totals rows={totals} runs={base.runs} days={lookAheadAll} />}
        </div>
      )}
      {not.length > 0 && <div className="space-y-1 rounded-xl border border-line bg-surface p-4 text-sm"><h3 className="font-semibold">{not.length} can’t be planned</h3><ul className="space-y-1">{not.map((s) => <li key={s.fgItemId}><b className="font-semibold">{ctx.parts[s.fgItemId]?.code}</b>: {s.reason}</li>)}</ul></div>}
    </SidePanel>
  );
}

const names = (short: Short[]) => short.map((x) => x.code).join(", ").replace(/, ([^,]+)$/, " and $1");

/** Each short material once: what is in the stores, which planned jobs it is kept for, what the parts above need together, and what is still to order. */
function Totals({ rows, runs, days }: { rows: MaterialTotal[]; runs: PlanRun[]; days: number }) {
  const label = new Map(runs.map((r) => [r.id, r.runNo ? runLabel(r.runNo) : "a planned job"])), th = "px-3 py-2 font-medium", td = "px-3 py-2 align-top", num = `${td} whitespace-nowrap text-right tabular-nums`;
  const up = (x: number) => n(Math.ceil(x)), small = "block whitespace-normal text-xs text-ink-3";
  return (
    <div className="space-y-2 pt-1 text-ink">
      <div className="overflow-x-auto rounded-[10px] border border-line bg-surface">
        <table className="w-full min-w-[52rem] text-sm">
          <caption className="sr-only">Materials these parts are short of, all parts together</caption>
          <thead className="bg-surface-sunken text-left text-[13px] text-ink-3"><tr><th className={th}>Material <Explain word="Material" /></th><th className={`${th} text-right`}>In the stores <Explain word="In the stores" /></th><th className={`${th} text-right`}>Kept for planned jobs <Explain word="Kept for planned jobs" /></th><th className={`${th} text-right`}>Needed for these parts <Explain word="Needed for these parts" /></th><th className={`${th} text-right`}>Requested by planner <Explain word="Requested by planner" /></th><th className={`${th} text-right`}>Still to order <Explain word="Still to order" /></th><th className={th}><span className="sr-only">Order</span></th></tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.itemId}>
                <th scope="row" className={`${td} text-left font-semibold`}>{r.code}<span className="block max-w-48 truncate text-xs font-normal text-ink-3">{r.name}</span></th>
                <td className={num}>{n(Math.floor(r.stock))} {r.uom}{r.coming > 0 && <span className={small}>+ {n(Math.floor(r.coming))} coming</span>}</td>
                <td className={num}>{r.kept > 0 ? <>{up(r.kept)} {r.uom}<span className={small}>{r.jobs.map((id) => label.get(id)).join(", ")}</span></> : "—"}</td>
                <td className={num}>{up(r.need)} {r.uom}</td>
                <td className={num}>{r.asked > 0 ? <>{up(r.asked)} {r.uom}<span className={small}>{r.requests.join(", ")}</span></> : "—"}{r.ordered > 0 && <span className={small}>{up(r.ordered)} ordered, not confirmed by the supplier</span>}</td>
                <td className={`${num} font-semibold ${r.toOrder > 0 ? "text-danger-ink" : ""}`}>{r.toOrder > 0 ? `${up(r.toOrder)} ${r.uom}` : "Nothing"}</td>
                <td className={`${td} whitespace-nowrap`}><Link href={r.toOrder > 0 ? `/mrp?horizon=${days}&open=${r.itemId}` : "/mrp?tab=requests"} className="font-semibold text-accent underline underline-offset-2">{r.toOrder > 0 ? `Order ${r.code}` : "See the request"}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[13px] text-ink-2">Material kept for a planned job can’t be used for these parts. Materials to buy can ask for a little more: it adds an allowance for rejects and refills the stock.</p>
    </div>
  );
}

/** The deliveries this plan doesn't make all the parts for, with how many and why. */
function NotPlanned({ fates, ctx, why }: { fates: DeliveryFate<PlanPoWeek>[]; ctx: PlanContext; why: (partId: string) => string }) {
  const rows = [...fates].sort((a, b) => a.delivery.due.localeCompare(b.delivery.due) || (ctx.parts[a.partId]?.code ?? "").localeCompare(ctx.parts[b.partId]?.code ?? ""));
  return (
    <div className="overflow-x-auto rounded-[10px] border border-line bg-surface">
      <table className="w-full min-w-[40rem] text-sm">
        <caption className="sr-only">Deliveries not planned</caption>
        <thead className="bg-surface-sunken text-left text-[13px] text-ink-3"><tr><th className="px-3 py-2 font-medium">Due <Explain word="Due" /></th><th className="px-3 py-2 font-medium">Part <Explain word="Part" /></th><th className="px-3 py-2 font-medium">Customer and PO <Explain word="Customer and PO" /></th><th className="px-3 py-2 text-right font-medium">Not planned <Explain word="Not planned" /></th><th className="px-3 py-2 font-medium">Why <Explain word="Why" /></th></tr></thead>
        <tbody className="divide-y divide-line">
          {rows.map((f) => (
            <tr key={f.delivery.id}>
              <td className="whitespace-nowrap px-3 py-2">{fmtDate(f.delivery.due)}</td>
              <td className="px-3 py-2"><b className="font-semibold">{ctx.parts[f.partId]?.code}</b><span className="block max-w-48 truncate text-xs text-ink-3">{ctx.parts[f.partId]?.name}</span></td>
              <td className="px-3 py-2">{f.delivery.customer}<span className="block text-xs text-ink-3">{f.delivery.poNo ? `PO ${f.delivery.poNo}` : "No PO number"}{f.delivery.of > 1 ? `, delivery ${f.delivery.nth} of ${f.delivery.of}` : ""}</span></td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{n(f.left)}{f.left < f.delivery.open && <span className="block text-xs text-ink-3">of {n(f.delivery.open)}</span>}</td>
              <td className="px-3 py-2 text-ink-2">{why(f.partId)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PX = 44; // one hour on the preview

/** The plan as it would be: one row per machine from now on, what is already planned in grey, the suggested jobs in colour. */
function Timeline({ ctx, old, placed, kindOf, dim, sel, onSel }: {
  ctx: PlanContext; old: PlanRun[]; placed: Placed[]; kindOf: (id: string) => Kind; dim: (id: string) => boolean; sel: string | null; onSel: (id: string | null) => void;
}) {
  const d0 = dayStart(plantDay(ctx.now)), t0 = d0 + Math.floor((ctx.now - d0) / HOUR) * HOUR - HOUR; // a whole plant hour
  const last = Math.max(t0 + DAY, ...placed.map((s) => s.spot.end));
  const t1 = Math.min(t0 + 21 * DAY, Math.ceil(last / HOUR) * HOUR + 2 * HOUR);
  const x = (t: number) => ((Math.min(t1, Math.max(t0, t)) - t0) / HOUR) * PX;
  const days: number[] = [];
  for (let d = dayStart(plantDay(t0)) + DAY; d < t1; d += DAY) days.push(d);
  const ticks: number[] = [];
  for (let t = d0 + 3 * HOUR; t < t1; t += 3 * HOUR) if (t > t0 + HOUR && (t - d0) % DAY !== 0) ticks.push(t);
  const machines = ctx.machines.filter((m) => placed.some((s) => s.spot.machineId === m.id) || old.some((r) => r.machineId === m.id && r.end > t0 && r.start < t1));

  return (
    <div className="space-y-2">
      <div className="max-h-[60dvh] overflow-auto rounded-[10px] border border-line bg-surface" tabIndex={0} role="region" aria-label="Suggested plan on a timeline">
        <div style={{ width: x(t1) + 96 }}>
          <div className="sticky top-0 z-30 flex border-b border-line bg-surface">
            <div className="sticky left-0 z-10 w-24 flex-none border-r border-line bg-surface" />
            <div className="relative h-11 flex-1">
              <span className="absolute left-1.5 top-1 text-[13px] font-semibold text-primary-ink">Today</span>
              {days.map((d) => <span key={d} style={{ left: x(d) }} className="absolute top-0 h-full border-l border-border px-1.5 pt-1 text-[13px] font-semibold text-ink-2">{plantDay(d) === plantDay(ctx.now + DAY) ? "Tomorrow" : fmtDay(d)}</span>)}
              {ticks.map((t) => <span key={t} style={{ left: x(t) }} className="absolute bottom-0.5 -translate-x-1/2 text-xs tabular-nums text-ink-3">{fmtTime(t)}</span>)}
            </div>
          </div>
          {machines.map((m) => (
            <div key={m.id} className="flex border-b border-line last:border-b-0">
              <div className="sticky left-0 z-20 flex w-24 flex-none flex-col justify-center border-r border-line bg-surface px-2.5">
                <span className="text-sm font-semibold">{m.code}</span><span className="text-xs text-ink-3">{m.tonnage ?? "?"} T</span>
              </div>
              <div className="relative h-14 flex-1">
                {days.map((d) => <span key={d} aria-hidden style={{ left: x(d) }} className="pointer-events-none absolute inset-y-0 w-px bg-border" />)}
                {old.filter((r) => r.machineId === m.id && r.end > t0 && r.start < t1 && r.end > r.start).map((r) => (
                  <span key={r.id} title={`Already planned: ${r.fgItemId ? `${ctx.parts[r.fgItemId]?.code ?? ""} ${r.qty ? `${n(r.qty)} pcs` : ""}` : r.note}`}
                    style={{ left: x(r.start), width: Math.max(3, x(r.end) - x(r.start)) }}
                    className={cn("@container absolute inset-y-2 overflow-hidden rounded-md border px-1.5 py-1 text-xs leading-tight", BAR.old, dim(r.id) && "opacity-40")}>
                    <span className="hidden truncate @min-[3rem]:block">{r.fgItemId ? ctx.parts[r.fgItemId]?.code : r.note || "Blocked"}</span>
                  </span>
                ))}
                {placed.filter((s) => s.spot.machineId === m.id).map((s) => {
                  const part = ctx.parts[s.fgItemId], w = Math.max(4, x(s.spot.end) - x(s.spot.start)), setup = (s.spot.setupMin * MIN) / HOUR * PX;
                  return (
                    <button key={s.fgItemId} type="button" onClick={() => onSel(sel === s.fgItemId ? null : s.fgItemId)} aria-pressed={sel === s.fgItemId}
                      aria-label={`${part.code} ${n(s.qty)} pcs, ${fmtDay(s.spot.start)} ${fmtTime(s.spot.start)}`}
                      style={{ left: x(s.spot.start), width: w }}
                      className={cn("@container absolute inset-y-1.5 z-10 flex cursor-pointer overflow-hidden rounded-md border-2 text-left", BAR[kindOf(s.id)], dim(s.id) && "opacity-25", sel === s.fgItemId && "ring-2 ring-primary ring-offset-1")}>
                      {setup > 0 && <span aria-hidden className="h-full flex-none" style={{ width: Math.min(setup, w), background: HATCH }} />}
                      <span className="min-w-0 flex-1 px-1.5 py-0.5 leading-tight">
                        <span className="hidden truncate text-[13px] font-semibold @min-[3rem]:block">{part.code}</span>
                        <span className="hidden truncate text-xs @min-[3rem]:block">{n(s.qty)} pcs</span>
                      </span>
                    </button>
                  );
                })}
                <span aria-hidden style={{ left: x(ctx.now) }} className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-danger" />
              </div>
            </div>
          ))}
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-ink-2" aria-label="What the colours mean">
        {([["ok", "New, on time"], ["late", "New, will finish late"], ["overdue", "New, order already overdue"], ["old", "Already on the plan"]] as const).map(([k, t]) => <li key={k} className="flex items-center gap-1.5"><span aria-hidden className={cn("size-3.5 rounded border", BAR[k])} />{t}</li>)}
        <li className="flex items-center gap-1.5"><span aria-hidden className="h-3.5 w-5 rounded border border-border-strong text-ink-2" style={{ background: HATCH }} />Mould change</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="h-3.5 w-0.5 bg-danger" />Now</li>
      </ul>
    </div>
  );
}
