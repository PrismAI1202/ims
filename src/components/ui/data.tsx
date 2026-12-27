import { Explain } from "@/components/info-tip";
import Link from "next/link";
import { Lock } from "lucide-react";
import { cn } from "./cn";

export function formatINR(amount: number, { decimals = 2 }: { decimals?: 0 | 2 } = {}): string {
  if (!Number.isFinite(amount)) return "—";
  const r = Number(amount.toFixed(decimals)); // round first, so -0.001 is ₹ 0.00, not −₹ 0.00
  const s = new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(Math.abs(r));
  return `${r < 0 ? "−" : ""}₹ ${s}`;
}

/** Rupees in Indian grouping. The caller decides `canSee` from the `cost.view` permission and must not send the amount
 *  to a browser that cannot see it: pass amount 0 with canSee=false from the server. */
export function Money({ amount, unit, canSee, hiddenLabel = "Hidden", decimals = 2 }: { amount: number; unit?: string; canSee: boolean; hiddenLabel?: string; decimals?: 0 | 2 }) {
  if (!canSee) return <span className="inline-flex items-center gap-1.5 text-sm text-ink-3"><Lock size={16} aria-hidden />{hiddenLabel}</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="font-mono font-semibold tabular-nums">{formatINR(amount, { decimals })}</span>
      {unit && <> <span className="text-sm text-ink-3">{unit}</span></>}
    </span>
  );
}

const BAR = { primary: "bg-primary", ok: "bg-ok-ink", warn: "bg-warn-ink", danger: "bg-danger-ink" } as const;

export function ProgressBar({ value, max, tone = "primary", label }: { value: number; max: number; tone?: keyof typeof BAR; label: string }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-2 overflow-hidden rounded-full bg-surface-sunken">
      <span className={cn("block h-full rounded-full", BAR[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

const NOTE = { ok: "text-ok-ink", warn: "text-warn-ink", danger: "text-danger-ink", neutral: "text-ink-3" } as const;

export function StatTile({ label, value, unit, note, noteTone = "neutral", progress, href }: {
  label: string; value: React.ReactNode; unit?: string; note?: React.ReactNode; noteTone?: keyof typeof NOTE; progress?: { value: number; max: number }; href?: string;
}) {
  const body = (
    <>
      <span className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{label}</span>
      <span className="font-mono text-[28px] font-semibold leading-[34px]">{value}{unit && <small className="ml-1 text-sm font-medium text-ink-3">{unit}</small>}</span>
      {progress && <ProgressBar value={progress.value} max={progress.max} tone={progress.value >= progress.max * 0.9 ? "ok" : progress.value >= progress.max * 0.6 ? "warn" : "danger"} label={label} />}
      {note && <span className={cn("text-[13px] font-semibold", NOTE[noteTone])}>{note}</span>}
    </>
  );
  const cls = "flex min-w-0 flex-col gap-1 rounded-[10px] border border-line bg-surface px-4 py-3";
  return href ? <Link href={href} className={cn(cls, "hover:border-border-strong")}>{body}</Link> : <div className={cn("relative", cls)}>{body}<span className="absolute right-3 top-3 leading-none"><Explain word={label} /></span></div>;
}

export function History({ items }: { items: { id: string; title: React.ReactNode; when: string; who?: string; detail?: string; tone?: "ok" | "bad" | "plain" }[] }) {
  return (
    <ol className="flex flex-col">
      {items.map((it, i) => (
        <li key={it.id} className="relative grid grid-cols-[20px_1fr] gap-3 pb-4">
          {i < items.length - 1 && <span aria-hidden className="absolute bottom-0 left-[9px] top-[22px] w-0.5 bg-line" />}
          <span aria-hidden className={cn("mt-0.5 size-5 rounded-full border-2",
            it.tone === "ok" ? "border-ok-ink bg-ok-ink" : it.tone === "bad" ? "border-danger-ink bg-danger-ink" : "border-border-strong bg-surface-sunken")} />
          <div className="min-w-0">
            <b className="block">{it.title}</b>
            <span className="text-[13px] text-ink-3">{[it.when, it.who, it.detail].filter(Boolean).join(" · ")}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
