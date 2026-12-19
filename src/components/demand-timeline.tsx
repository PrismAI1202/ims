"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { addDays, daysBetween } from "@/lib/lead-time";
import { dueChips, standingOf, STANDING, type DueChip, type Standing } from "@/lib/demand-standing";
import type { DemandLineRow, TimelineCustomer, TimelinePo } from "@/server/services/demand-view";
import { Form } from "@/components/form";
import type { FormAction } from "@/lib/action-result";

// Customer demand on a scrollable timeline. It opens as one row per customer; a customer opens to its POs, and a PO to its products,
// which are fetched then. One column per day, one chip per due date. Colour says where that day's orders stand (open, part shipped,
// overdue, shipped, or forecast) and the number is what is still to send. A strip above adds up each week, so a heavy week stands out.

const TYPE_NAME = { FIRM: "Firm order", SPOT: "Spot order", FORECAST: "Forecast" } as const;

const DAY_W = 34;      // px per day column
const LABEL_W = 248;   // sticky left column
const LANE_H = 28;     // one chip lane
const CHIP_W = 56;     // chips are this wide, so two on neighbouring days share the row by using another lane

const short = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n));
const monday = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); return addDays(iso, -((d.getUTCDay() + 6) % 7)); };
const dm = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
const monthOf = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

const inr = new Intl.NumberFormat("en-IN");
const full = (n: number) => inr.format(n);

interface Scale { start: string; days: number }

/** One row: a label that stays at the left, and its chips. Chips too close together go on lanes of their own. */
function Row({ label, chips, scale, className = "", onChip, chosenDue, name }: {
  label: React.ReactNode; chips: DueChip[]; scale: Scale; className?: string; name: string; onChip: (due: string) => void; chosenDue?: string | null;
}) {
  const laneEnd: number[] = [];
  const placed = chips.map((c) => {
    const x = Math.max(0, daysBetween(scale.start, c.due)) * DAY_W;
    let lane = laneEnd.findIndex((end) => x >= end);
    if (lane < 0) lane = laneEnd.length;
    laneEnd[lane] = x + CHIP_W + 2;
    return { c, x, lane };
  });
  return (
    <div className={`flex border-b border-line ${className}`} style={{ minHeight: Math.max(laneEnd.length, 1) * LANE_H + 14 }}>
      <div style={{ width: LABEL_W }} className="sticky left-0 z-20 flex flex-none items-center border-r border-line bg-inherit">{label}</div>
      {/* The window starts on a Monday, so one repeating stripe shades every weekend. */}
      <div className="relative flex-none" style={{ width: scale.days * DAY_W, backgroundImage: `repeating-linear-gradient(90deg, transparent 0 ${5 * DAY_W}px, rgb(15 23 42 / 0.035) ${5 * DAY_W}px ${7 * DAY_W}px)` }}>
        {placed.map(({ c, x, lane }) => {
          const st = STANDING[c.standing], pct = Math.round((c.sent / Math.max(c.sent + c.left, 1)) * 100), on = chosenDue === c.due;
          const shows = c.standing === "forecast" ? c.forecast : c.standing === "shipped" ? c.sent : c.left;
          const words = [c.left && `${full(c.left)} to send`, c.sent && `${full(c.sent)} shipped`, c.forecast && `${full(c.forecast)} forecast`].filter(Boolean).join(", ");
          return (
            <button key={c.due} type="button" onClick={() => onChip(c.due)} aria-label={`${name}, due ${dm(c.due)}: ${words}. ${st.label}`} title={`Due ${dm(c.due)}: ${words}`}
              className={`absolute z-[5] flex cursor-pointer items-center justify-center gap-1 rounded-md px-1 font-mono text-[11px] font-bold leading-none shadow-sm ${on ? "outline-2 outline-offset-2 outline-ink" : ""}`}
              style={{ left: x + (DAY_W - CHIP_W) / 2, top: 7 + lane * LANE_H, width: CHIP_W, height: LANE_H - 4, color: st.fg, border: `1.5px ${c.standing === "forecast" ? "dashed" : "solid"} ${st.ring}`, background: c.standing === "part" ? `linear-gradient(90deg, #1E7A46 ${pct}%, ${st.bg} ${pct}%)` : st.bg }}>
              {short(shows)}{c.standing === "shipped" && <span aria-hidden>✓</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Opener({ open, onToggle, indent, children }: { open: boolean; onToggle: () => void; indent: number; children: React.ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} style={{ paddingLeft: 10 + indent * 18 }} className="flex min-h-10 w-full min-w-0 cursor-pointer items-center gap-1.5 py-1.5 pr-2 text-left">
      <ChevronRight size={16} aria-hidden className={`flex-none text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} />
      <span className="min-w-0 flex-1">{children}</span>
    </button>
  );
}
const ToSend = ({ left, more }: { left: number; more?: string }) => <span className="block truncate text-[11px] font-normal text-ink-3">{left > 0 ? <><b className="text-ink-2">{full(left)}</b> to send</> : "Nothing left to send"}{more && `, ${more}`}</span>;

type Chosen = { lines: DemandLineRow[]; from: TimelineCustomer[] };

/** An opened PO: a row for each product. Fetched when it opens, and again when the page gets new data. */
function Products({ po, fresh, query, scale, today, chosen, onChoose }: {
  po: TimelinePo; fresh: TimelineCustomer[]; query: string; scale: Scale; today: string; chosen: Chosen | null; onChoose: (lines: DemandLineRow[] | null) => void;
}) {
  const [lines, setLines] = useState<DemandLineRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/v1/customer-po?view=lines&po=${encodeURIComponent(po.key)}${query && `&${query}`}`, { signal: stop.signal });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        setLines(body); setError(null);
      } catch (e) {
        if (!stop.signal.aborted) setError(e instanceof Error && e.message ? e.message : "Check your connection.");
      }
    })();
    return () => stop.abort();
  }, [po.key, query, fresh, attempt]);

  const products = useMemo(() => [...Map.groupBy(lines ?? [], (l) => l.part)].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })), [lines]);
  const note = "border-b border-line bg-white py-2.5 text-xs";
  if (error) return <div className={note}><span role="alert" className="sticky left-12 text-danger">Couldn&apos;t load the products. {error} <button type="button" onClick={() => setAttempt(attempt + 1)} className="cursor-pointer font-semibold underline">Try again</button></span></div>;
  if (!lines) return <div className={note}><span role="status" className="sticky left-12 text-ink-3">Loading the products…</span></div>;
  if (!lines.length) return <div className={note}><span className="sticky left-12 text-ink-3">Nothing left here. Reload the page.</span></div>;
  return products.map(([part, mine]) => {
    const chips = dueChips(mine, today), picked = chosen?.lines[0], on = picked?.part === part && picked.poKey === po.key ? picked.due : null;
    return (
      <Row key={part} name={`${part} for ${mine[0].customer}`} chips={chips} scale={scale} className="bg-white" chosenDue={on} onChip={(due) => onChoose(on === due ? null : mine.filter((l) => l.due === due))}
        label={<span className="min-w-0 py-1.5 pl-[68px] pr-2"><span className="block truncate font-mono text-[12px] font-semibold">{part}</span><span className="block truncate text-[11px] text-ink-3" title={mine[0].partName}>{mine[0].partName}</span></span>} />
    );
  });
}

export function DemandTimeline({ customers, query, today, canOpenOrders, canOpenMrp, removeAction, backHref }: {
  customers: TimelineCustomer[]; query: string; // the page's filters, for fetching a PO's products the same way
  today: string; canOpenOrders: boolean; canOpenMrp: boolean;
  removeAction?: FormAction; backHref?: string; // who may take an unshipped line back out (the planner), and where to return
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(customers.length === 1 ? [customers[0].id] : []));
  const [picked, setPicked] = useState<Chosen | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const toggle = (id: string) => setOpen((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  const chosen = picked?.from === customers ? picked : null; // new data from the server: what was picked may be gone
  const choose = useCallback((lines: DemandLineRow[] | null) => { setPicked(lines && { lines, from: customers }); setConfirming(null); }, [customers]);

  // From two weeks back to eight weeks ahead, widened to take in every due date, within a sane cap.
  const { start, days } = useMemo(() => {
    const dues = customers.flatMap((c) => c.chips.map((x) => x.due)).sort();
    const first = dues[0] && dues[0] < addDays(today, -14) ? dues[0] : addDays(today, -14), last = dues.at(-1) ?? today;
    const from = monday(first < addDays(today, -270) ? addDays(today, -270) : first), to = last > addDays(today, 56) ? last : addDays(today, 56);
    return { start: from, days: Math.min(Math.ceil((daysBetween(from, to) + 1) / 7) * 7, 455) };
  }, [customers, today]);
  const scale = useMemo(() => ({ start, days }), [start, days]);
  const dayIso = (i: number) => addDays(start, i);
  const todayCol = daysBetween(start, today);

  // What is still to send in each week (orders), and the forecast on top of it.
  const weeks = useMemo(() => {
    const out = Array.from({ length: days / 7 }, (_, i) => ({ start: addDays(start, i * 7), orders: 0, forecast: 0 }));
    for (const c of customers) for (const x of c.chips) {
      const w = out[Math.floor(daysBetween(start, x.due) / 7)];
      if (w) { w.orders += x.left; w.forecast += x.forecast; }
    }
    return out;
  }, [customers, start, days]);
  const peak = Math.max(1, ...weeks.map((w) => w.orders + w.forecast));

  useEffect(() => { // open with today near the left edge
    scroller.current?.scrollTo({ left: Math.max(0, (todayCol - 8) * DAY_W), behavior: "auto" });
  }, [todayCol]);

  const width = LABEL_W + days * DAY_W;
  const month: { label: string; span: number }[] = [];
  for (let i = 0; i < days; i++) {
    const label = monthOf(dayIso(i));
    if (month.length && month[month.length - 1].label === label) month[month.length - 1].span++; else month.push({ label, span: 1 });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-2" aria-label="Legend">
        {(["open", "part", "overdue", "shipped", "forecast"] as Standing[]).map((k) => (
          <span key={k} className="flex items-center gap-1.5"><span className="inline-block h-3.5 w-6 rounded" style={{ background: k === "part" ? `linear-gradient(90deg, #1E7A46 45%, ${STANDING.part.bg} 45%)` : STANDING[k].bg, border: `1.5px ${k === "forecast" ? "dashed" : "solid"} ${STANDING[k].ring}` }} />{STANDING[k].label}</span>
        ))}
        <span className="text-ink-3">The number is what is still to send.</span>
        {customers.length > 0 && <button type="button" onClick={() => setOpen(open.size ? new Set() : new Set(customers.map((c) => c.id)))} className="min-h-8 cursor-pointer font-semibold text-accent">{open.size ? "Close all" : "Open all customers"}</button>}
      </div>

      <div ref={scroller} role="region" aria-label="Demand timeline, scrolls sideways" tabIndex={0}
        className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-[14px] bg-white focus-visible:outline-2 focus-visible:outline-accent">
        <div style={{ width, minHeight: "100%" }} className="relative">
          {/* Header: months, weeks (with the load in each), then days. Sticky to the top while rows scroll. */}
          <div className="sticky top-0 z-30 bg-white">
            <div className="flex border-b border-line text-[11px] font-semibold text-ink-2">
              <div style={{ width: LABEL_W }} className="sticky left-0 z-40 flex-none bg-white px-3 py-1.5 text-ink-3">Customer, PO, product</div>
              {month.map((m) => <div key={m.label} style={{ width: m.span * DAY_W }} className="flex-none border-l border-line py-1.5"><span className="sticky whitespace-nowrap px-2" style={{ left: LABEL_W }}>{m.label}</span></div>)}
            </div>
            <div className="flex border-b border-line">
              <div style={{ width: LABEL_W }} className="sticky left-0 z-40 flex-none bg-white px-3 py-1 text-[11px] text-ink-3">To send per week</div>
              {weeks.map((w) => {
                const h = (n: number) => Math.round((n / peak) * 20);
                return (
                  <div key={w.start} style={{ width: 7 * DAY_W }} className="flex flex-none items-end gap-px border-l border-line px-1 pt-1" title={`Week of ${dm(w.start)}: ${w.orders.toLocaleString()} to send${w.forecast ? `, ${w.forecast.toLocaleString()} forecast` : ""}`}>
                    <div className="flex h-9 w-full flex-col justify-end">
                      <div className="flex items-end gap-px">
                        <span style={{ height: h(w.orders) }} className="w-1.5 rounded-t-sm bg-[#1D4ED8]" aria-hidden />
                        <span style={{ height: h(w.forecast) }} className="w-1.5 rounded-t-sm border border-dashed border-[#8A8F98] bg-white" aria-hidden />
                        <span className="ml-1 self-end font-mono text-[10px] text-ink-3">{w.orders + w.forecast ? short(w.orders + w.forecast) : ""}</span>
                      </div>
                      <span className="text-[10px] text-ink-3">{dm(w.start)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex border-b border-line text-[10px] text-ink-3">
              <div style={{ width: LABEL_W }} className="sticky left-0 z-40 flex-none bg-white" />
              {Array.from({ length: days }, (_, i) => {
                const iso = dayIso(i); const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
                return (
                  <div key={i} style={{ width: DAY_W }} className={`flex-none py-0.5 text-center ${i === todayCol ? "bg-accent font-bold text-white" : dow === 0 || dow === 6 ? "bg-canvas" : ""}`}>
                    <div>{"SMTWTFS"[dow]}</div><div className="font-mono">{iso.slice(8)}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* The today line runs through every row. */}
          {todayCol >= 0 && todayCol < days && <div aria-hidden className="pointer-events-none absolute bottom-0 top-0 z-10 w-px bg-accent/50" style={{ left: LABEL_W + todayCol * DAY_W + DAY_W / 2 }} />}

          {customers.map((c) => (
            <section key={c.id} aria-label={c.name}>
              <Row name={c.name} chips={c.chips} scale={scale} className="bg-canvas" onChip={() => toggle(c.id)} label={
                <Opener open={open.has(c.id)} onToggle={() => toggle(c.id)} indent={0}>
                  <span className="block truncate text-[13px] font-bold">{c.name}</span><ToSend left={c.left} more={`${c.pos.length} PO${c.pos.length === 1 ? "" : "s"}`} />
                </Opener>} />
              {open.has(c.id) && c.pos.map((po) => (
                <div key={po.key}>
                  <Row name={po.poNumber ?? "No PO number"} chips={po.chips} scale={scale} className="bg-white" onChip={() => toggle(po.key)} label={
                    <Opener open={open.has(po.key)} onToggle={() => toggle(po.key)} indent={1}>
                      <span className="block truncate font-mono text-[12px] font-semibold">{po.poNumber ?? "No PO number"}</span><ToSend left={po.left} more={`${po.parts} product${po.parts === 1 ? "" : "s"}`} />
                    </Opener>} />
                  {open.has(po.key) && <Products po={po} fresh={customers} query={query} scale={scale} today={today} chosen={chosen} onChoose={choose} />}
                </div>
              ))}
            </section>
          ))}
          {customers.length === 0 && <p className="sticky left-0 p-6 text-sm text-ink-3" style={{ width: LABEL_W + 600 }}>No demand matches these filters.</p>}
        </div>
      </div>

      {chosen && (
        <div className="flex flex-none flex-wrap items-center gap-x-6 gap-y-2 rounded-[14px] bg-white p-3.5 text-[13px]" role="status">
          {(() => {
            // every order on that chip's day and part
            const same = chosen.lines, l = same[0];
            return (
              <>
                <span><b>{l.customer}</b> · <span className="font-mono font-semibold">{l.part}</span> <span className="text-ink-3">{l.partName}</span><br /><span className="text-xs text-ink-3">Due {dm(l.due)}{l.poNumber && <>, PO <span className="font-mono">{l.poNumber}</span></>}</span></span>
                {same.map((x) => {
                  const st = standingOf(x, today);
                  return (
                    <span key={x.id} className="flex flex-col">
                      <span><span className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase text-white" style={{ background: st === "forecast" ? "#585C63" : STANDING[st].bg }}>{STANDING[st].label}</span> <span className="text-xs text-ink-2">{TYPE_NAME[x.type]}</span></span>
                      <span className="font-mono text-xs">{x.qty.toLocaleString()} ordered{x.type !== "FORECAST" && <> · {x.shipped.toLocaleString()} shipped · <b>{Math.max(x.qty - x.shipped, 0).toLocaleString()} to send</b></>}</span>
                      {removeAction && x.shipped === 0 && (confirming === x.id ? (
                        <Form action={removeAction} className="mt-1 flex items-center gap-2 text-xs">
                          <input type="hidden" name="id" value={x.id} /><input type="hidden" name="back" value={backHref ?? "/demand"} />
                          <span className="font-semibold text-danger">Remove this line for good?</span>
                          <button className="cursor-pointer rounded-md bg-danger px-2 py-1 font-semibold text-white">Yes, remove</button>
                          <button type="button" onClick={() => setConfirming(null)} className="cursor-pointer font-semibold text-ink-2">Keep</button>
                        </Form>
                      ) : <button type="button" onClick={() => setConfirming(x.id)} className="mt-1 w-fit cursor-pointer text-xs font-semibold text-danger">Remove line</button>)}
                    </span>
                  );
                })}
                <span className="ml-auto flex gap-4">
                  {canOpenOrders && <Link href={`/orders?kind=demand&q=${encodeURIComponent(l.part)}&state=all`} className="font-semibold text-accent">In Orders →</Link>}
                  {canOpenMrp && <Link href="/mrp" className="font-semibold text-accent">Materials to buy →</Link>}
                </span>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}
