"use client";

import { useEffect, useId, useRef, useState } from "react";
import { priceAt, rupees, type PricePoint } from "@/lib/price-history";
import { cn } from "@/components/ui/cn";
import { day, dayYear } from "./format";

// A price over time. Stepped, because a price holds until the next one starts. One line, or several suppliers of the same item side by
// side (at most four; each keeps its colour when others are switched off). Values are also in the table under the graph.

export interface ChartSeries { id: string; name: string; points: PricePoint[] }
// Checked for colour-blind separation on white, in this order.
const COLORS = ["#1d4ed8", "#eb6834", "#1baf7a", "#4a3aa7"];
export const MAX_SERIES = COLORS.length;

const RANGES = [["3 months", 91], ["6 months", 182], ["1 year", 365], ["All", 0]] as const;
const DAY = 86_400_000;
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const PAD = { l: 8, r: 74, t: 14, b: 26 };

/** Round gridline values covering the prices, with some room so a small change still shows as a step, not a cliff. */
function ticksFor(lo: number, hi: number) {
  const span = Math.max(hi - lo, hi * 0.04, 0.0004), raw = (span * 1.3) / 3, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const from = Math.max(0, Math.floor((lo - span * 0.1) / step) * step), out: number[] = [];
  for (let v = from; v < hi + span * 0.1 + step; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

export function PriceChart({ series, today, unit, mini = false }: { series: ChartSeries[]; today: string; unit?: string; mini?: boolean }) {
  const [range, setRange] = useState(mini ? 0 : 365);
  const [on, setOn] = useState<string[]>(() => series.slice(0, 1).map((s) => s.id));
  const [cursor, setCursor] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const help = useId();
  // Drawn at its real width, so the labels keep their size on a phone.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    o.observe(box.current);
    return () => o.disconnect();
  }, []);
  const H = mini ? 110 : 230;

  const all = series.slice(0, MAX_SERIES).map((s, i) => ({ ...s, color: COLORS[i] }));
  const shown = all.filter((s) => on.includes(s.id) && s.points.length > 0);
  if (!all.some((s) => s.points.length)) return <p className="rounded-[10px] bg-surface-sunken p-3 text-sm text-ink-3">No price on record yet.</p>;

  // The axis runs to today, or to the last approved price that has not started yet.
  const end = Math.max(at(today), ...shown.flatMap((s) => s.points.map((p) => at(p.date))));
  const first = Math.min(end - 30 * DAY, ...shown.flatMap((s) => s.points.map((p) => at(p.date))));
  const start = range ? end - range * DAY : first;
  const visible = shown.map((s) => {
    const inside = s.points.filter((p) => at(p.date) >= start), carried = priceAt(s.points, isoOf(start));
    const pts = carried !== null && inside[0]?.date !== isoOf(start) ? [{ date: isoOf(start), price: carried, source: "approved" as const, carried: true }, ...inside] : inside;
    return { ...s, pts: pts as (PricePoint & { carried?: boolean })[] };
  }).filter((s) => s.pts.length);
  const values = visible.flatMap((s) => s.pts.map((p) => p.price));
  const ticks = values.length ? ticksFor(Math.min(...values), Math.max(...values)) : [0, 1];
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const x = (t: number) => PAD.l + ((t - start) / Math.max(end - start, DAY)) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - ((v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const path = (pts: PricePoint[]) => pts.map((p, i) => (i ? `H${x(at(p.date))}V${y(p.price)}` : `M${x(at(p.date))} ${y(p.price)}`)).join("") + `H${x(end)}`;

  const move = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    const t = start + (((clientX - r.left) / r.width) * W - PAD.l) / (W - PAD.l - PAD.r) * (end - start);
    setCursor(Math.round(Math.min(end, Math.max(start, t)) / DAY) * DAY);
  };
  // With the keyboard, the cursor jumps from one price change to the next.
  const stops = [...new Set([...visible.flatMap((s) => s.pts.map((p) => at(p.date))), end])].sort((a, b) => a - b);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return setCursor(null);
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const c = cursor ?? end;
    setCursor(e.key === "ArrowLeft" ? stops.findLast((s) => s < c) ?? stops[0] : stops.find((s) => s > c) ?? end);
  };
  const months = Math.max(1, Math.round((end - start) / (30.4 * DAY) / (W < 420 ? 4 : 5)));
  const xTicks: number[] = [];
  for (let d = new Date(start), t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); t <= end; d = new Date(t), t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1)) xTicks.push(t);
  const read = cursor === null ? null : visible.map((s) => ({ id: s.id, name: s.name, color: s.color, price: priceAt(s.points, isoOf(cursor)), from: s.points.findLast((p) => at(p.date) <= cursor) }));
  const long = end - start > 400 * DAY;

  // End labels that would sit on top of each other are pushed apart.
  const ends = visible.map((s) => ({ id: s.id, v: s.pts[s.pts.length - 1].price, ly: y(s.pts[s.pts.length - 1].price) })).sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < ends.length; i++) ends[i].ly = Math.max(ends[i].ly, ends[i - 1].ly + 15);

  return (
    <div className="space-y-2">
      {!mini && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Period">
          {RANGES.map(([label, d]) => (
            <button key={label} type="button" aria-pressed={range === d} onClick={() => setRange(d)}
              className={cn("min-h-9 rounded-full border px-3 text-sm font-medium", range === d ? "border-primary bg-primary-soft" : "border-border-strong bg-surface")}>{label}</button>
          ))}
        </div>
      )}
      <div ref={box} className="relative">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} aria-describedby={help} className="block w-full touch-pan-y"
          aria-label={visible.map((s) => `${s.name}: ${s.pts.map((p) => `${rupees(p.price)} from ${dayYear(p.date)}`).join(", ")}`).join(". ")}
          onPointerMove={(e) => move(e.clientX)} onPointerDown={(e) => move(e.clientX)} onPointerLeave={() => setCursor(null)} onKeyDown={key} onBlur={() => setCursor(null)}>
          {ticks.map((v) => (
            <g key={v}><line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--line)" />{!mini && <text x={PAD.l} y={y(v) - 4} fontSize="11" fill="var(--ink-3)">{rupees(v)}</text>}</g>
          ))}
          {xTicks.map((t) => <text key={t} x={x(t)} y={H - 8} fontSize="11" textAnchor="middle" fill="var(--ink-3)">{day(isoOf(t)).slice(2)}{long ? ` ${isoOf(t).slice(2, 4)}` : ""}</text>)}
          {visible.map((s) => (
            <g key={s.id}>
              <path d={path(s.pts)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />
              {s.pts.filter((p) => !p.carried).map((p) => (
                // Filled: an approved price. Hollow: read from a past PO.
                <circle key={p.date} cx={x(at(p.date))} cy={y(p.price)} r="4" fill={p.source === "po" ? "var(--surface)" : s.color} stroke={p.source === "po" ? s.color : "var(--surface)"} strokeWidth="2" />
              ))}
            </g>
          ))}
          {ends.map((e) => <text key={e.id} x={W - PAD.r + 7} y={e.ly + 4} fontSize="13" fontWeight="600" fill="var(--ink)">{rupees(e.v)}</text>)}
          {cursor !== null && <line x1={x(cursor)} x2={x(cursor)} y1={PAD.t} y2={H - PAD.b} stroke="var(--ink-3)" strokeWidth="1" />}
        </svg>
        {read && (
          <div role="status" className="pointer-events-none absolute top-0 z-10 w-max max-w-56 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs shadow-md"
            style={x(cursor!) > W / 2 ? { right: `${100 - (x(cursor!) / W) * 100 + 1.5}%` } : { left: `${(x(cursor!) / W) * 100 + 1.5}%` }}>
            <span className="block text-ink-3">{dayYear(isoOf(cursor!))}</span>
            {read.map((r) => (
              <span key={r.id} className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-3 flex-none" style={{ background: r.color }} /><b className="font-mono text-sm">{r.price === null ? "No price" : rupees(r.price)}</b>
                <span className="truncate text-ink-3">{read.length > 1 ? r.name : r.from?.label ?? ""}</span></span>
            ))}
          </div>
        )}
      </div>
      <p id={help} className={mini ? "sr-only" : "text-xs text-ink-3"}>
        {unit ? `₹ per ${unit}. ` : ""}Each price holds until the next one.{visible.some((s) => s.pts.some((p) => p.source === "po")) ? " Hollow dots are prices read from past POs." : ""}
      </p>
      {!mini && all.length > 1 && (
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <legend className="sr-only">Suppliers on the graph</legend>
          <span className="text-ink-3">Compare</span>
          {all.map((s) => (
            <label key={s.id} className="flex min-h-10 cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={on.includes(s.id)} disabled={on.length === 1 && on.includes(s.id)} className="size-4"
                onChange={() => setOn((o) => (o.includes(s.id) ? o.filter((i) => i !== s.id) : [...o, s.id]))} />
              <span aria-hidden className="h-0.5 w-4" style={{ background: s.color }} />{s.name}
            </label>
          ))}
          {series.length > MAX_SERIES && <span className="text-xs text-ink-3">Showing {MAX_SERIES} of {series.length} suppliers</span>}
        </fieldset>
      )}
    </div>
  );
}
