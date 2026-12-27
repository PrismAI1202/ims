"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronRight, Search } from "lucide-react";
import { inputCls } from "@/components/flash";
import { Badge, Card } from "@/components/ui";
import { MultiSelect } from "@/components/ui/multi-select";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { bestSpots, fastestSec, mouldingMin, whyNot, type PlanContext, type Spot } from "@/lib/machine-plan";
import { mostParts, planNeeds, readyAt, shortFor, stopped, type Free, type PlanMaterials } from "@/lib/plan-materials";
import { coverPart, ordersOf } from "@/lib/plan-orders";
import { fmtDate, fmtDay, fmtDuration, fmtMoment, MIN, DAY, dueEnd, plantDay } from "@/lib/plant-time";
import { matches } from "@/lib/url";
import type { PlanJob, PlanPoWeek } from "@/server/services/planning";
import { whatToAsk } from "@/lib/buy-ask";
import { AskMaterial } from "./ask-material";
import { ShortList, WaitList } from "./short-list";
import { ALL, deliveryOption, OrdersFor, pickedFor, poName, STOCK } from "./orders-for";

const n = (x: number) => x.toLocaleString("en-IN");
const SHOWN = 30;
const NEW = "new"; // the job being planned, not on the plan yet

const RANGES = [{ key: "all", label: "Any date" }, { key: "7", label: "Due in 7 days" }, { key: "15", label: "Due in 15 days" }, { key: "30", label: "Due in 30 days" }, { key: "custom", label: "Pick dates" }] as const;
type Range = (typeof RANGES)[number]["key"];
const addDays = (day: string, k: number) => new Date(Date.parse(`${day}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);

export interface PlanFilterState {
  q: string; setQ: (v: string) => void; cust: string[]; setCust: (v: string[]) => void; part: string[]; setPart: (v: string[]) => void;
  range: Range; setRange: (v: Range) => void; from: string; setFrom: (v: string) => void; to: string; setTo: (v: string) => void;
  customers: string[]; partOptions: { id: string; label: string }[];
  found: { j: PlanJob; next?: PlanPoWeek }[]; filtering: boolean; clear: () => void; today: string; weekOk: (w: PlanPoWeek) => boolean;
}

/** The planner's filters for the parts to plan: customer, part, search, and the days a delivery falls due in. */
export function usePlanFilters(jobs: PlanJob[], ctx: PlanContext, poWeeks: Record<string, PlanPoWeek[]>, stock: Record<string, number>): PlanFilterState {
  const [q, setQ] = useState(""), [cust, setCust] = useState<string[]>([]), [part, setPart] = useState<string[]>([]);
  const [range, setRange] = useState<Range>("all");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const today = plantDay(ctx.now);
  const customers = useMemo(() => [...new Set(jobs.flatMap((j) => (poWeeks[j.fgItemId] ?? []).map((w) => w.customer)))].sort(), [jobs, poWeeks]);
  const partOptions = useMemo(() => jobs.filter((j) => ctx.parts[j.fgItemId] && (cust.length === 0 || (poWeeks[j.fgItemId] ?? []).some((w) => cust.includes(w.customer))))
    .map((j) => ({ id: j.fgItemId, label: `${ctx.parts[j.fgItemId].code}  ${ctx.parts[j.fgItemId].name}` })).sort((a, b) => a.label.localeCompare(b.label)), [jobs, ctx, poWeeks, cust]);
  // a delivery counts when it is the chosen customer's and falls in the chosen days; late ones count towards "7 days" and the like
  const hi = range === "custom" ? to : range === "all" ? "" : addDays(today, Number(range));
  const lo = range === "custom" ? from : "";
  const weekOk = (w: PlanPoWeek) => (cust.length === 0 || cust.includes(w.customer)) && (!hi || w.due <= hi) && (!lo || w.due >= lo);
  const filtering = cust.length > 0 || part.length > 0 || range !== "all" || q.trim() !== "";
  // With a customer or days chosen, a part shows only what those deliveries still need: their quantity, customer, PO and first due date.
  const byWeek = cust.length > 0 || range !== "all";
  const found = jobs.flatMap((j) => {
    if (part.length > 0 && !part.includes(j.fgItemId)) return [];
    if (!matches(q, ctx.parts[j.fgItemId]?.code, ctx.parts[j.fgItemId]?.name, ctx.parts[j.fgItemId]?.mould, j.customer, j.po)) return [];
    if (!byWeek) return [{ j, next: (poWeeks[j.fgItemId] ?? [])[0] as PlanPoWeek | undefined }];
    const mine = coverPart(ctx, j.fgItemId, poWeeks[j.fgItemId], stock[j.fgItemId]).lines.filter((l) => l.left > 0 && weekOk(l.delivery));
    if (mine.length === 0) return [];
    const first = mine[0].delivery;
    return [{ j: { ...j, qty: Math.ceil(mine.reduce((a, l) => a + l.left, 0)), due: first.due, demandLineId: first.id, customer: first.customer, po: first.poNo, orders: mine.length, overdue: first.due < today }, next: first as PlanPoWeek | undefined }];
  });
  const clear = () => { setQ(""); setCust([]); setPart([]); setRange("all"); setFrom(""); setTo(""); };
  return { q, setQ, cust, setCust, part, setPart, range, setRange, from, setFrom, to, setTo, customers, partOptions, found, filtering, clear, today, weekOk };
}

/** In the planning page's top row: search plus customer, part and delivery-day dropdowns. */
export function PlanFilters({ f, total }: { f: PlanFilterState; total: number }) {
  const lbl = "flex items-center gap-2 text-[13px] font-semibold", field = cn(inputCls, "mt-0 font-normal");
  return (
    <div className="min-w-0 flex-1 basis-[34rem] space-y-2">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))]">
        <label className="relative block min-w-0"><span className="sr-only">Search</span>
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input value={f.q} onChange={(e) => f.setQ(e.target.value)} placeholder="Part, mould, customer or PO" className={cn(field, "pl-9")} />
        </label>
        <MultiSelect hideLabel label="Customer" all="All customers" noun="customers" options={f.customers.map((c) => ({ value: c, label: c }))} value={f.cust}
          onChange={(v) => { f.setCust(v); f.setPart([]); }} />
        <MultiSelect hideLabel label="Part" all={`All parts (${f.partOptions.length})`} noun="parts" options={f.partOptions.map((o) => ({ value: o.id, label: o.label }))} value={f.part} onChange={f.setPart} />
        <select aria-label="Delivery due" value={f.range} onChange={(e) => f.setRange(e.target.value as Range)} className={field}>
          {RANGES.map((r) => <option key={r.key} value={r.key}>{r.key === "all" ? "Any delivery date" : r.label}</option>)}
        </select>
      </div>
      {f.range === "custom" && (
        <div className="flex flex-wrap gap-3">
          <label className={lbl}>From<input type="date" value={f.from} max={f.to || undefined} onChange={(e) => f.setFrom(e.target.value)} className={field} /></label>
          <label className={lbl}>To<input type="date" value={f.to} min={f.from || undefined} onChange={(e) => f.setTo(e.target.value)} className={field} /></label>
        </div>
      )}
      {f.filtering && <p className="text-[13px] text-ink-3">Showing {f.found.length} of {total} parts to plan. Late deliveries count towards the days. <button type="button" onClick={f.clear} className="cursor-pointer font-semibold text-accent hover:underline">Clear filters</button></p>}
    </div>
  );
}

/** A panel that floats beside the card, kept on the screen by measuring it once drawn. It stays open while the pointer is on it. */
function Float({ left, anchor, width, label, onEnter, onLeave, children }: { left: number; anchor: number; width: number; label: string; onEnter: () => void; onLeave: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(anchor);
  useLayoutEffect(() => { setTop(Math.max(8, Math.min(anchor, window.innerHeight - (box.current?.offsetHeight ?? 0) - 8))); }, [anchor, children]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={box} role="group" aria-label={label} onMouseEnter={onEnter} onMouseLeave={onLeave} style={{ left: Math.max(8, Math.min(left, window.innerWidth - width - 8)), top, width }}
      className="fixed z-50 max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-[10px] border border-line bg-surface p-2 text-[13px] shadow-lg">{children}</div>, document.body);
}

interface PoGroup { key: string; customer: string; poNo: string | null; first: string; deliveries: number; open: number; toPlan: number; lines: { w: PlanPoWeek; left: number }[] }
const L1 = 304, L2 = 320;

/**
 * Hover a part and see everyone who needs it: each customer with their POs. Hover a PO and its deliveries open further right, each with
 * what is still to plan. Pick a delivery to plan just that one. `mine` are the customers chosen in the filter; the rest are listed after.
 */
function NeedFlyout({ id, rect, ctx, weeks, stock, cust, today, onEnter, onLeave, onPickDelivery }: {
  id: string; rect: DOMRect; ctx: PlanContext; weeks: PlanPoWeek[]; stock?: number; cust: string[]; today: string; onEnter: () => void; onLeave: () => void; onPickDelivery: (deliveryId: string, left: number) => void;
}) {
  const [po, setPo] = useState<{ key: string; top: number } | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, PoGroup>();
    for (const l of coverPart(ctx, id, weeks, stock).lines) {
      const w = l.delivery, g = m.get(w.poKey) ?? { key: w.poKey, customer: w.customer, poNo: w.poNo, first: w.due, deliveries: 0, open: 0, toPlan: 0, lines: [] };
      g.deliveries++; g.open += w.open; g.toPlan += Math.ceil(l.left); g.lines.push({ w, left: Math.ceil(l.left) });
      m.set(w.poKey, g);
    }
    return [...m.values()].sort((a, b) => a.first.localeCompare(b.first));
  }, [ctx, id, weeks, stock]);
  const mine = cust.length ? groups.filter((g) => cust.includes(g.customer)) : groups, others = cust.length ? groups.filter((g) => !cust.includes(g.customer)) : [];
  const customers = new Set(groups.map((g) => g.customer)).size, active = groups.find((g) => g.key === po?.key);
  const row = (g: PoGroup) => (
    <li key={g.key}>
      <button type="button" onMouseEnter={(e) => setPo({ key: g.key, top: e.currentTarget.getBoundingClientRect().top })} onFocus={(e) => setPo({ key: g.key, top: e.currentTarget.getBoundingClientRect().top })}
        className={cn("flex w-full cursor-default items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left", po?.key === g.key ? "bg-primary-soft" : "hover:bg-surface-sunken")}>
        <span className="min-w-0"><span className="block truncate font-semibold">{g.customer}</span>
          <span className="block truncate text-ink-3">{poName(g)}, {g.deliveries} deliver{g.deliveries === 1 ? "y" : "ies"}, first {fmtDate(g.first)}</span></span>
        <span className="flex flex-none items-center gap-1 tabular-nums text-ink-2">{g.toPlan > 0 ? `${n(g.toPlan)} to plan` : "covered"}<ChevronRight size={14} aria-hidden className="text-ink-3" /></span>
      </button>
    </li>
  );
  return (
    <>
      <Float left={rect.right + 8} anchor={rect.top} width={L1} label="Customers and POs that need this part" onEnter={onEnter} onLeave={onLeave}>
        <p className="px-2 pb-1 font-semibold">{ctx.parts[id]?.name} <span className="font-normal text-ink-3">needed by {customers} customer{customers === 1 ? "" : "s"}, {groups.length} PO{groups.length === 1 ? "" : "s"}</span></p>
        {others.length > 0 && <p className="px-2 pt-1 text-xs font-semibold uppercase tracking-wide text-ink-3">Chosen customers</p>}
        <ul>{mine.map(row)}</ul>
        {others.length > 0 && <><p className="px-2 pt-2 text-xs font-semibold uppercase tracking-wide text-ink-3">Also needed by other customers</p><ul>{others.map(row)}</ul></>}
      </Float>
      {active && po && (
        <Float left={rect.right + 8 + L1 + 8} anchor={po.top} width={L2} label={`Deliveries of ${poName(active)}`} onEnter={onEnter} onLeave={onLeave}>
          <p className="px-2 pb-1 font-semibold">{active.customer}, {poName(active)}</p>
          <ul className="divide-y divide-line">
            {active.lines.map(({ w, left }) => (
              <li key={w.id}>
                <button type="button" disabled={left <= 0} onClick={() => onPickDelivery(w.id, left)} title={left > 0 ? "Plan just this delivery" : undefined}
                  className={cn("flex w-full items-baseline justify-between gap-3 rounded-md px-2 py-1.5 text-left", left > 0 ? "cursor-pointer hover:bg-primary-soft" : "cursor-default opacity-70")}>
                  <span className="min-w-0"><span className={cn("block font-semibold", w.due < today && "text-danger-ink")}>{fmtDate(w.due)}{w.due < today ? " (overdue)" : ""}</span>
                    <span className="block text-ink-3">{w.of > 1 ? `Delivery ${w.nth} of ${w.of}` : "One delivery"}, {n(w.open)} still to send</span></span>
                  <span className="flex-none text-right tabular-nums">{left > 0 ? <><b className="font-semibold">{n(left)}</b><span className="block text-xs text-primary-ink">Plan this one</span></> : <span className="text-ink-3">covered</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </Float>
      )}
    </>
  );
}

/** Who a card is for, said plainly: the one customer and PO, or how many when it is several. */
function who(j: PlanJob, weeks: PlanPoWeek[] = [], cust: string[]) {
  const mine = cust.length ? weeks.filter((w) => cust.includes(w.customer)) : weeks;
  const customers = [...new Set(mine.map((w) => w.customer))], pos = new Set(mine.map((w) => w.poKey)).size;
  if (customers.length <= 1) return `${customers[0] ?? j.customer}, ${pos <= 1 ? poName({ poNo: j.po }) : `${pos} POs`}`;
  return `${customers.length} customers, ${pos} POs`;
}
/** When a customer is chosen, say the part is also wanted by others. */
function others(weeks: PlanPoWeek[] = [], cust: string[]) {
  if (!cust.length) return "";
  const rest = new Set(weeks.filter((w) => !cust.includes(w.customer)).map((w) => w.customer)).size;
  return rest ? `Also needed by ${rest} other customer${rest === 1 ? "" : "s"}` : "";
}

/** The parts still to plan, earliest due first. A picked one opens to its quantity, how long it takes, and the best machines for it. */
export function JobList({ jobs, found, filtering, cust, onClear, today, weekOk, ctx, poWeeks, stock, demandLink, manage, picked, qty, what, busy, onPick, onQty, onWhat, onPlace, onPreview, free, materials, noBom }: {
  noBom: number; // parts ordered that have no BOM yet, so they aren't in `jobs`
  free: Free; materials: PlanMaterials; // stock and accepted deliveries no planned job needs, and what each part takes
  jobs: PlanJob[]; found: { j: PlanJob; next?: PlanPoWeek }[]; filtering: boolean; cust: string[]; onClear: () => void; today: string; weekOk: (w: PlanPoWeek) => boolean;
  ctx: PlanContext; poWeeks: Record<string, PlanPoWeek[]>; stock: Record<string, number>; demandLink: boolean; manage: boolean; picked: string | null; qty: string; what: string; busy: boolean;
  onPick: (id: string | null) => void; onQty: (v: string) => void; onWhat: (what: string, qty?: number) => void; onPlace: (job: PlanJob, spot: Spot) => void; onPreview: (spot: Spot | null) => void;
}) {
  const [all, setAll] = useState(false);
  const [tip, setTip] = useState<{ id: string; rect: DOMRect } | null>(null);
  const closing = useRef<number>(0);
  const keepTip = () => window.clearTimeout(closing.current);
  const dropTip = () => { window.clearTimeout(closing.current); closing.current = window.setTimeout(() => setTip(null), 200); }; // time to move the pointer onto the panel
  useEffect(() => () => window.clearTimeout(closing.current), []);
  const shown = all ? found : found.slice(0, SHOWN);
  const pickedJob = picked ? found.find((f) => f.j.fgItemId === picked)?.j ?? jobs.find((j) => j.fgItemId === picked) : undefined, pickedPart = pickedJob ? ctx.parts[pickedJob.fgItemId] : undefined;
  if (pickedJob && pickedPart) {
    const due = pickedJob.due, late = due < today;
    // One part at a time, with the whole height of the column: the list steps aside until the planner goes back.
    return (
      <div className="min-h-0 min-w-0">
        <Card className="flex min-w-0 flex-col gap-2 lg:h-full lg:overflow-y-auto">
          <button type="button" onClick={() => onPick(null)} className="-ml-1 flex w-fit cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-accent hover:underline">
            <ArrowLeft size={16} aria-hidden />All parts to plan <span className="font-normal text-ink-3">{jobs.length}</span>
          </button>
          <div className="@container flex-none rounded-[10px] border border-primary bg-primary-soft/40">
            <div className="px-3 py-2.5">
              <span className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[17px] font-semibold">{pickedPart.name}</span>
                <span className="flex-none whitespace-nowrap"><Badge tone={late ? "danger" : "neutral"}>{late ? "Overdue, due" : "Due"} {fmtDate(due)}</Badge></span>
              </span>
              <span className="mt-0.5 block text-[13px] text-ink-3">{pickedPart.code} · Mould {pickedPart.mould}{pickedPart.minTonnage ? `, ${pickedPart.minTonnage} T or bigger` : ""} · {pickedPart.colour}</span>
              <span className="block truncate text-[13px] text-ink-2">{n(pickedJob.qty)} pcs to plan, for {who(pickedJob, poWeeks[pickedJob.fgItemId], cust)}</span>
            </div>
            <Place jobs={jobs} job={pickedJob} ctx={ctx} weeks={poWeeks[pickedJob.fgItemId]} stock={stock[pickedJob.fgItemId]} demandLink={demandLink} manage={manage} qty={qty} what={what} busy={busy} free={free} materials={materials} weekOk={weekOk} onQty={onQty} onWhat={onWhat} onPlace={onPlace} onPreview={onPreview} />
          </div>
        </Card>
      </div>
    );
  }
  return (
    // Beside the timeline the list takes the screen's height and scrolls inside; with nothing to plan it sits above it, as tall as its text.
    <div className="min-h-0 min-w-0">
    <Card className={cn("flex min-w-0 flex-col gap-3", jobs.length > 0 && "lg:h-full")}>
      <div>
        <h2 className="text-[17px] font-semibold">To plan <span className="font-normal text-ink-3">{found.length === jobs.length ? jobs.length : `${found.length} of ${jobs.length}`}</span></h2>
        <p className="text-[13px] text-ink-3">{jobs.length ? "Ordered, and not covered by stock or the plan. Earliest due first." : noBom ? "Everything with a BOM is covered by stock or the plan." : "Every open order is covered by stock or the plan."}</p>
        {noBom > 0 && <p className="mt-1 text-[13px] font-semibold text-danger-ink">{noBom === 1 ? "1 ordered part has no finished BOM, so it can't be planned yet." : `${noBom} ordered parts have no finished BOM, so they can't be planned yet.`} <Link href="/bom" className="text-accent hover:underline">Open BOMs</Link></p>}
      </div>
      <ul className="@container -mx-1 min-h-0 space-y-2 overflow-y-auto px-1 pb-1" aria-label="Parts to plan">
        {shown.map(({ j, next }) => {
          const part = ctx.parts[j.fgItemId], open = picked === j.fgItemId, due = next?.due ?? j.due, late = due < today;
          if (!part) return null;
          const can = mostParts(j.fgItemId, j.qty, free, materials), stops = can < j.qty ? shortFor(j.fgItemId, j.qty, free, materials).filter((x) => x.stops) : [];
          const from = stops.length ? null : readyAt(j.fgItemId, j.qty, free, materials, ctx.now);
          return (
            <li key={j.fgItemId} className={cn("rounded-[10px] border", open ? "border-primary bg-primary-soft/40" : "border-line")}>
              <button type="button" aria-expanded={open} onClick={() => { keepTip(); setTip(null); onPick(open ? null : j.fgItemId); }} className="block w-full cursor-pointer rounded-[10px] p-3 text-left"
                onMouseEnter={(e) => { keepTip(); setTip({ id: j.fgItemId, rect: e.currentTarget.getBoundingClientRect() }); }} onMouseLeave={dropTip}
                onFocus={(e) => { keepTip(); setTip({ id: j.fgItemId, rect: e.currentTarget.getBoundingClientRect() }); }} onBlur={dropTip}>
                {/* narrow: stacked with the date at the top right; wide: name and customers, quantity, date in columns */}
                <span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 @min-[34rem]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_7rem]">
                  <span className="truncate font-semibold">{part.name}</span>
                  <span className="whitespace-nowrap text-right @min-[34rem]:col-start-3 @min-[34rem]:row-span-2"><Badge tone={late ? "danger" : "neutral"}>{late ? "Overdue, due" : "Due"} {fmtDate(due)}</Badge></span>
                  <span className="col-span-2 mt-0.5 truncate text-[13px] text-ink-2 @min-[34rem]:col-span-1 @min-[34rem]:col-start-2 @min-[34rem]:row-span-2 @min-[34rem]:row-start-1 @min-[34rem]:mt-0 @min-[34rem]:text-sm">{n(j.qty)} pcs{fastestSec(part) ? `, about ${fmtDuration(mouldingMin(j.qty, fastestSec(part)!, ctx.oee))}` : ""}</span>
                  <span className="col-span-2 truncate text-[13px] text-ink-3 @min-[34rem]:col-span-1 @min-[34rem]:col-start-1 @min-[34rem]:row-start-2">{who(j, poWeeks[j.fgItemId], cust)}</span>
                </span>
                {stops.length > 0 && <span className="mt-0.5 block truncate text-[13px] font-medium text-danger-ink">{can > 0 ? `Material for only ${n(can)} of ${n(j.qty)}` : "No material to start"}: {stops.map((x) => x.code).join(", ")}</span>}
                {from !== null && from > ctx.now && <span className="mt-0.5 block truncate text-[13px] font-medium text-warn-ink">Can start from {fmtDay(from)}, once its material is in</span>}
                {others(poWeeks[j.fgItemId], cust) && <span className="block truncate text-[13px] font-medium text-primary-ink">{others(poWeeks[j.fgItemId], cust)}</span>}
              </button>
            </li>
          );
        })}
        {found.length === 0 && jobs.length > 0 && filtering && <li className="py-4 text-sm text-ink-3">No part matches these filters. <button type="button" onClick={onClear} className="cursor-pointer font-semibold text-accent hover:underline">Clear filters</button></li>}
      </ul>
      {tip && poWeeks[tip.id] && ctx.parts[tip.id] && !picked && (
        <NeedFlyout id={tip.id} rect={tip.rect} ctx={ctx} weeks={poWeeks[tip.id]} stock={stock[tip.id]} cust={cust} today={today} onEnter={keepTip} onLeave={dropTip}
          onPickDelivery={(delivery, left) => { setTip(null); onPick(tip.id); onWhat(delivery, left); }} />
      )}
      {found.length > shown.length && <Button variant="ghost" size="sm" onClick={() => setAll(true)}>Show all {found.length}</Button>}
    </Card>
    </div>
  );
}

function Place({ job, jobs, free, materials, ctx, weeks, stock, demandLink, manage, qty, what, busy, weekOk, onQty, onWhat, onPlace, onPreview }: {
  jobs: PlanJob[]; free: Free; materials: PlanMaterials; job: PlanJob; weekOk: (w: PlanPoWeek) => boolean; ctx: PlanContext; weeks?: PlanPoWeek[]; stock?: number; demandLink: boolean; manage: boolean; qty: string; what: string; busy: boolean; onQty: (v: string) => void; onWhat: (what: string, qty?: number) => void; onPlace: (job: PlanJob, spot: Spot) => void; onPreview: (spot: Spot | null) => void;
}) {
  const part = ctx.parts[job.fgItemId];
  useEffect(() => () => onPreview(null), [onPreview]); // the preview goes with the part
  const count = Number(qty), valid = Number.isInteger(count) && count > 0;
  // what still has to be planned, delivery by delivery: the choices for what the job is for
  const open = useMemo(() => coverPart(ctx, job.fgItemId, weeks, stock).lines.filter((l) => l.left > 0 && (weekOk(l.delivery) || l.delivery.id === what)), [ctx, job, weeks, stock, weekOk, what]);
  const due = what === STOCK ? null : open.find((l) => l.delivery.id === what)?.delivery.due ?? job.due;
  // Not before its material is in: now, or the day after the last delivery it needs.
  const from = valid ? readyAt(job.fgItemId, count, free, materials, ctx.now) ?? ctx.now : ctx.now, waiting = from > ctx.now;
  const sec = fastestSec(part);
  const spots = useMemo(() => (valid && sec ? bestSpots(ctx, part, count, due, from).slice(0, 3) : []), [ctx, part, count, valid, due, from, sec]);
  const waits = useMemo(() => (waiting ? planNeeds([...ctx.runs, { id: NEW, machineId: "", kind: "JOB", start: from, end: from + 1, setupMin: 0, qty: count, fgItemId: job.fgItemId }], materials, ctx.now).get(NEW)?.waits ?? [] : []), [ctx, materials, job, count, from, waiting]);
  const short = valid ? shortFor(job.fgItemId, count, free, materials) : [], stop = stopped(short), most = stop ? mostParts(job.fgItemId, count, free, materials) : count;
  const cover = useMemo(() => (valid ? coverPart(ctx, job.fgItemId, weeks, stock, { id: NEW, qty: count, ...pickedFor(what, job.demandLineId) }) : null), [ctx, job, weeks, stock, count, valid, what]);
  // For a request to the store: the customer POs it is for, and the day before the job has to start to finish in time (material counts from the day after it comes).
  const forPos = what === STOCK ? [] : [...new Set(open.filter((l) => what === ALL || l.delivery.id === what).map((l) => poName(l.delivery)))];
  const wantedBy = plantDay(Math.max(ctx.now, dueEnd(due ?? job.due) - (sec ? mouldingMin(count, sec, ctx.oee) : 0) * MIN - DAY));
  const choose = (v: string) => onWhat(v, v === STOCK ? undefined : v === ALL ? job.qty : Math.ceil(open.find((l) => l.delivery.id === v)?.left ?? job.qty));
  const code = new Map(ctx.machines.map((m) => [m.id, m.code]));
  return (
    <div className="space-y-3 border-t border-line p-3 text-sm">
      {!sec ? <p role="alert" className="rounded-[10px] bg-warn-bg p-2.5 text-warn-ink">{whyNot(part, ctx.machines)}</p> : (
        // Side by side where there is room, so the whole part shows without scrolling.
        <div className="grid gap-3 @min-[36rem]:grid-cols-2 @min-[36rem]:gap-4">
          <div className="min-w-0 space-y-3">
          {manage && (
            <label className="block text-[13px] font-semibold">What is it for?
              <select value={what} onChange={(e) => choose(e.target.value)} className={cn(inputCls, "font-normal")}>
                <option value={ALL}>{open.length > 1 ? `All ${open.length} deliveries, ${n(job.qty)} to make` : "The open order"}</option>
                {open.length > 1 && open.map((l) => <option key={l.delivery.id} value={l.delivery.id}>{deliveryOption(l.delivery, Math.ceil(l.left), "to make")}</option>)}
                <option value={STOCK}>For stock, no PO</option>
              </select>
            </label>
          )}
          {manage && <label className="block text-[13px] font-semibold">Quantity to make<input value={qty} onChange={(e) => onQty(e.target.value)} inputMode="numeric" aria-invalid={!valid || undefined} className={inputCls} /></label>}
          {valid ? <p className="text-ink-2">{n(count)} parts at {Math.round(3600 / sec).toLocaleString("en-IN")} an hour, at {Math.round((ctx.oee ?? 0.85) * 100)}% OEE = <b className="font-semibold">{fmtDuration(mouldingMin(count, sec, ctx.oee))}</b>{Object.keys(part.times ?? {}).length > 0 ? " on the fastest machine" : ""}, plus the mould change.</p>
            : <p className="text-danger-ink">Enter a whole number above 0.</p>}
          {short.length > 0 && <ShortList short={short} links={manage}>
            <div className="flex flex-wrap items-center gap-2">
            {manage && <AskMaterial key={job.fgItemId} asks={whatToAsk(job.fgItemId, count, jobs, free, materials)} part={{ id: job.fgItemId, code: part.code, name: part.name }} parts={count} poNumbers={forPos} neededBy={wantedBy} today={plantDay(ctx.now)} />}
            {stop && manage && most > 0 && <Button size="sm" variant="secondary" onClick={() => onQty(String(most))}>Make {n(most)} instead</Button>}
            </div>
          </ShortList>}
          {!stop && <WaitList waits={waits} from={from} />}
          </div>
          <div className="min-w-0">
          {valid && spots.length === 0 && <p className="rounded-[10px] bg-warn-bg p-2.5 text-warn-ink">{whyNot(part, ctx.machines)}</p>}
          {spots.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-[13px] font-semibold">Best machines for it</h3>
              <ul className="space-y-2">
                {spots.map((s, i) => (
                  <li key={s.machineId} className="rounded-[10px] border border-line bg-surface px-2.5 py-2 hover:border-primary focus-within:border-primary"
                    onMouseEnter={() => onPreview(s)} onMouseLeave={() => onPreview(null)} onFocus={() => onPreview(s)} onBlur={() => onPreview(null)}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{code.get(s.machineId)}{s.home && <span className="font-normal text-ink-3"> usual machine</span>}</span>
                      {manage && <Button size="sm" variant={i === 0 ? "primary" : "secondary"} disabled={busy || stop} title={stop ? "Not enough material" : undefined} onClick={() => onPlace(job, s)} aria-label={`Plan ${part.code} on ${code.get(s.machineId)}`}>Plan it</Button>}
                    </div>
                    <p className="mt-0.5 text-[13px] text-ink-2">{fmtMoment(s.start)} to {fmtMoment(s.end)}</p>
                    <p className="text-[13px] text-ink-3">{s.setupMin === 0 ? "No mould change" : s.setupMin === 15 ? "Same mould, 15 min colour purge" : `Mould change ${fmtDuration(s.setupMin)}`}{s.late && <span className="font-semibold text-danger-ink">. Finishes late</span>}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          </div>
        </div>
      )}
      {cover && (
        <details className="border-t border-line pt-3">
          <summary className="cursor-pointer font-semibold">{what === STOCK ? "For stock" : "Orders it covers"}<span className="font-normal text-ink-3"> · {ordersOf(cover, NEW).reduce((a, o) => a + o.shares.length, 0)} deliveries, tap to see</span></summary>
          <div className="pt-2"><OrdersFor forStock={what === STOCK} orders={ordersOf(cover, NEW)} spare={cover.spare.get(NEW) ?? 0} today={plantDay(ctx.now)} demandLink={demandLink} /></div>
        </details>
      )}
    </div>
  );
}
