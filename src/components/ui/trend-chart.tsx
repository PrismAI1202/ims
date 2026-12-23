"use client";

import { useEffect, useId, useRef, useState } from "react";

// A value per period (day, week, month) as a line, drawn like the price graph (components/partners/price-chart.tsx): same line, dots,
// gridlines, end label, cursor and read-out. A period with no value breaks the line. Tapping or arrowing to a period selects it.

export interface TrendBand { from: number; to: number; label: string }
export interface TrendLine { at: number; label: string; color: string }

const PAD = { l: 8, r: 52, t: 16, b: 24 };
const COLOR = "#1d4ed8"; // the price graph's first colour

export function TrendChart({ labels, values, selected, onSelect, format, max = 1, ticks = [0, 0.5, 1], band, line, label, unit = "period" }: {
  labels: string[]; values: (number | null)[]; selected: number; onSelect: (i: number) => void; format: (v: number | null) => string; unit?: string;
  max?: number; ticks?: number[]; band?: TrendBand; line?: TrendLine; label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const help = useId();
  const [W, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    o.observe(box.current);
    return () => o.disconnect();
  }, []);
  const H = 190, n = labels.length;
  const x = (i: number) => PAD.l + (n <= 1 ? 0.5 : i / (n - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - (Math.min(v, max) / max) * (H - PAD.t - PAD.b);

  // One path, lifted at every gap, so a period with nothing booked doesn't look like zero.
  let d = "", pen = false;
  values.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i)} ${y(v)}`; pen = true; });
  const last = values.map((v, i) => [v, i] as const).filter(([v]) => v !== null).pop();
  const every = Math.max(1, Math.ceil(n / Math.floor((W - PAD.l - PAD.r) / 44))); // x labels that fit
  const at = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    return Math.min(n - 1, Math.max(0, Math.round(((((clientX - r.left) / r.width) * W - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1))));
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    onSelect(Math.min(n - 1, Math.max(0, selected + (e.key === "ArrowLeft" ? -1 : 1))));
  };
  const cur = hover ?? selected;

  return (
    <div className="space-y-1.5">
      <div ref={box} className="relative">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} aria-describedby={help} className="block w-full cursor-pointer touch-pan-y"
          aria-label={`${label}: ${labels.map((l, i) => `${l} ${format(values[i])}`).join(", ")}`}
          onPointerMove={(e) => setHover(at(e.clientX))} onPointerLeave={() => setHover(null)} onPointerDown={(e) => onSelect(at(e.clientX))} onKeyDown={key}>
          {band && <rect x={PAD.l} width={W - PAD.l - PAD.r} y={y(band.to)} height={y(band.from) - y(band.to)} fill="var(--surface-sunken)" />}
          {ticks.map((v) => (
            <g key={v}><line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={PAD.l} y={y(v) - 4} fontSize="11" fill="var(--ink-3)">{format(v)}</text></g>
          ))}
          {line && <g><line x1={PAD.l} x2={W - PAD.r} y1={y(line.at)} y2={y(line.at)} stroke={line.color} strokeWidth="1.5" strokeDasharray="5 4" />
            <text x={W - PAD.r} y={y(line.at) - 4} fontSize="11" fontWeight="700" textAnchor="end" fill={line.color}>{line.label}</text></g>}
          {labels.map((l, i) => (i % every === 0 || i === selected) && (
            <text key={l} x={x(i)} y={H - 7} fontSize="11" textAnchor="middle" fontWeight={i === selected ? 700 : 400} fill={i === selected ? "var(--ink)" : "var(--ink-3)"}>{l}</text>
          ))}
          <line x1={x(cur)} x2={x(cur)} y1={PAD.t} y2={H - PAD.b} stroke="var(--ink-3)" strokeWidth="1" />
          <path d={d} fill="none" stroke={COLOR} strokeWidth="2" strokeLinejoin="round" />
          {values.map((v, i) => v !== null && (
            <circle key={i} cx={x(i)} cy={y(v)} r={i === selected ? 5 : 3.5} fill={i === selected ? COLOR : "var(--surface)"} stroke={COLOR} strokeWidth="2" />
          ))}
          {last && <text x={W - PAD.r + 7} y={y(last[0]!) + 4} fontSize="13" fontWeight="600" fill="var(--ink)">{format(last[0])}</text>}
        </svg>
        <div role="status" className="pointer-events-none absolute top-0 z-10 w-max rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs shadow-md"
          style={x(cur) > W / 2 ? { right: `${100 - (x(cur) / W) * 100 + 1.5}%` } : { left: `${(x(cur) / W) * 100 + 1.5}%` }}>
          <span className="block text-ink-3">{labels[cur]}</span>
          <b className="font-mono text-sm">{values[cur] === null ? "Nothing booked" : format(values[cur])}</b>
        </div>
      </div>
      <p id={help} className="text-xs text-ink-3">Tap a point or use the arrow keys to see that {unit} above.{band ? ` Shaded band = ${band.label}.` : ""} A gap is a period with nothing booked.</p>
    </div>
  );
}
