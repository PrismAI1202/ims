import Link from "next/link";
import { ChevronDown, Play } from "lucide-react";
import type { PoRow, WeekCell } from "@/server/services/po-tracker";
import type { PoState } from "@/lib/po-progress";
import { Badge, Mono } from "@/components/ui";
import { cn } from "@/components/ui/cn";

// PO tracker: one row per customer PO with a stage bar; open it for each part's delivery weeks. Server-rendered (<details>), so a
// list of hundreds of POs costs no JavaScript.

export const STAGES = [
  { key: "delivered", label: "Delivered", color: "var(--ok)" },
  { key: "packed", label: "Packed", color: "#0F5C5C" },
  { key: "qcPassed", label: "QC passed", color: "var(--primary)" },
  { key: "waitingQc", label: "Waiting QC", color: "#E0A851" },
  { key: "planned", label: "On the plan", color: "var(--primary-soft, #DBE6FF)" },
  { key: "notPlanned", label: "Not planned", color: "var(--surface-sunken, #ECEEF1)" },
] as const;
type StageKey = (typeof STAGES)[number]["key"];

const STATUS: Record<PoState, { label: string; tone: "danger" | "warn" | "ok" | "info" | "neutral" }> = {
  overdue: { label: "Overdue", tone: "danger" }, "at-risk": { label: "At risk", tone: "warn" }, "on-track": { label: "On track", tone: "info" },
  "not-started": { label: "Not started", tone: "neutral" }, delivered: { label: "Delivered", tone: "ok" },
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
const n = (x: number) => x.toLocaleString("en-IN");

/** A bar split by stage, widths by quantity. */
function StageBar({ parts, total, className }: { parts: Record<StageKey, number>; total: number; className?: string }) {
  return (
    <span aria-hidden className={cn("flex h-2.5 overflow-hidden rounded-[5px] bg-surface-sunken", className)}>
      {STAGES.map((s) => parts[s.key] > 0 && (
        <span key={s.key} style={{ width: `${(parts[s.key] / Math.max(total, 1)) * 100}%`, background: s.color }}
          className={s.key === "planned" ? "border-y border-primary/60" : undefined} />
      ))}
    </span>
  );
}

export function StageLegend() {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
      {STAGES.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className={cn("inline-block size-3 rounded-[3px]", s.key === "planned" && "border border-primary/60")} style={{ background: s.color }} />{s.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1"><Play size={11} className="text-ok-ink" aria-hidden /> moulding now</span>
    </span>
  );
}

/** One delivery week of one part: the bar and, in words, where it stands. */
function Week({ w, today }: { w: WeekCell; today: string }) {
  const done = w.delivered >= w.qty;
  const late = !done && w.dueDate < today;
  const lines: [string, string][] = [];
  if (done) lines.push(["text-ok-ink font-semibold", "✓ Delivered"]);
  else {
    if (w.delivered) lines.push(["text-ok-ink", `${n(w.delivered)} delivered`]);
    if (w.packed) lines.push(["text-ink-2", `${n(w.packed)} packed`]);
    if (w.qcPassed) lines.push(["text-ink-2", `${n(w.qcPassed)} QC passed`]);
    if (w.waitingQc) lines.push(["text-warn-ink", `${n(w.waitingQc)} waiting QC`]);
    if (w.planned) lines.push([w.readyBy && w.readyBy > w.dueDate ? "text-danger-ink font-semibold" : "text-info-ink", `${n(w.planned)} planned · ready ${day(w.readyBy!)}`]);
    if (w.notPlanned) lines.push(["text-ink-3", `${n(w.notPlanned)} not planned`]);
  }
  return (
    <div className={cn("min-w-[9.5rem] space-y-1 rounded-lg border p-2", late ? "border-danger-ink bg-danger-bg/40" : "border-line bg-surface")}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className={cn("font-semibold", late ? "text-danger-ink" : "text-ink-2")}>{day(w.dueDate)}{w.type === "SPOT" && " · spot"}</span>
        <Mono className="text-ink-3">{n(w.qty)}</Mono>
      </div>
      <StageBar parts={w} total={w.qty} />
      <ul className="space-y-0.5 text-[11px] leading-tight">
        {lines.map(([cls, t]) => <li key={t} className={cls}>{t}</li>)}
        {!done && w.linked > 0 && <li className="text-ink-3">{w.linked >= w.toDo ? "All" : n(w.linked)} from plan days for this PO</li>}
        {w.mouldingNow.length > 0 && <li className="flex items-center gap-1 font-semibold text-ok-ink"><Play size={10} aria-hidden /> Moulding now on {w.mouldingNow.join(", ")}</li>}
      </ul>
    </div>
  );
}

export function PoTrackerList({ rows, today, page, pageSize, pageHref }: {
  rows: PoRow[]; today: string; page: number; pageSize: number; pageHref: (page: number) => string;
}) {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const shown = rows.slice((page - 1) * pageSize, page * pageSize);
  if (rows.length === 0) return <p className="rounded-[14px] bg-surface p-6 text-center text-sm text-ink-3">No POs match. Try another filter, or log one with New Customer PO.</p>;
  return (
    <div className="space-y-2">
      <ul className="space-y-2" aria-label="Customer POs">
        {shown.map((po) => {
          const pct = po.qty ? Math.floor((po.delivered / po.qty) * 100) : 0; // down: 3,996 of 4,000 is not "100%"
          const dates = [...new Set(po.parts.flatMap((p) => p.weeks.map((w) => w.dueDate)))].sort();
          return (
            <li key={po.key}>
              <details className="group rounded-[14px] border border-line bg-surface">
                <summary className="grid cursor-pointer list-none grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 p-3 md:grid-cols-[minmax(14rem,1.2fr)_minmax(12rem,2fr)_auto] [&::-webkit-details-marker]:hidden">
                  <span className="flex min-w-0 items-center gap-2">
                    <ChevronDown size={16} aria-hidden className="flex-none text-ink-3 transition-transform group-open:rotate-180" />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <Mono className="font-semibold">{po.poNumber ?? "No PO number"}</Mono>
                        <Badge tone={STATUS[po.status].tone}>{STATUS[po.status].label}</Badge>
                        {po.mouldingNow.length > 0 && <span className="inline-flex items-center gap-1 text-xs font-semibold text-ok-ink"><Play size={11} aria-hidden /> {po.mouldingNow.join(", ")}</span>}
                      </span>
                      <span className="block truncate text-xs text-ink-3">
                        {po.customer} · {po.parts.length} part{po.parts.length === 1 ? "" : "s"} · {n(po.qty)} pcs
                        {po.nextDue ? ` · next due ${day(po.nextDue)}` : ` · last due ${day(po.lastDue)}`}
                      </span>
                    </span>
                  </span>
                  <span className="order-3 col-span-2 md:order-none md:col-span-1">
                    <StageBar parts={po} total={po.qty} className="h-3" />
                    <span className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-ink-3">
                      {STAGES.filter((s) => po[s.key] > 0).map((s) => <span key={s.key}>{n(po[s.key])} {s.label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}</span>)}
                    </span>
                  </span>
                  <span className="text-right"><span className="block font-display text-xl font-extrabold leading-none">{pct}%</span><span className="text-[11px] text-ink-3">delivered</span></span>
                </summary>
                <div className="space-y-2 border-t border-line p-3">
                  {(po.poDate || po.notes || po.forecast > 0) && (
                    <p className="text-xs text-ink-3">
                      {po.poDate && <>PO date {day(po.poDate)}</>}{po.notes && <> · {po.notes}</>}{po.forecast > 0 && <> · tentative next month {n(po.forecast)} pcs (material planning only)</>}
                    </p>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full border-separate border-spacing-x-1.5 border-spacing-y-1.5 text-sm">
                      <thead><tr className="text-left text-xs text-ink-3"><th className="sticky left-0 z-10 bg-surface pr-2 font-semibold">Part</th>{dates.map((d) => <th key={d} className="font-semibold">Due {day(d)}</th>)}</tr></thead>
                      <tbody>
                        {po.parts.map((p) => (
                          <tr key={p.fgItemId} className="align-top">
                            <td className="sticky left-0 z-10 min-w-[11rem] bg-surface pr-2">
                              <Mono className="font-semibold">{p.code}</Mono>
                              <span className="block max-w-[14rem] truncate text-xs text-ink-3">{p.name}</span>
                              <span className="block text-xs text-ink-3">{n(p.delivered)} of {n(p.qty)} delivered{p.forecast ? ` · ${n(p.forecast)} tentative` : ""}</span>
                            </td>
                            {dates.map((d) => {
                              const w = p.weeks.find((x) => x.dueDate === d);
                              return <td key={d}>{w ? <Week w={w} today={today} /> : null}</td>;
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm">
          <span className="text-ink-3">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, rows.length)} of {n(rows.length)} POs</span>
          <span className="flex gap-2">
            {page > 1 && <Link href={pageHref(page - 1)} scroll={false} className="font-semibold text-accent">← Previous</Link>}
            {page < pages && <Link href={pageHref(page + 1)} scroll={false} className="font-semibold text-accent">Next →</Link>}
          </span>
        </nav>
      )}
    </div>
  );
}
