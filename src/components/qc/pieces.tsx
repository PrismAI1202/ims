"use client";

import { Check, Minus, Plus, X } from "lucide-react";
import { cn } from "@/components/ui/cn";

// The pieces of the First QC and Final QC screens (the "count, check, BOPs" design), in Traceability's colours. Made for gloves and a
// tablet: every control is 48px tall, and a number can be typed or stepped.

export const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

export const numberCls = cn(
  "h-12 rounded-[10px] border border-border-strong bg-surface text-center text-[19px] font-semibold text-ink focus:border-primary focus:shadow-[0_0_0_3px_var(--primary-soft)] focus:outline-none",
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
  "aria-[invalid=true]:border-danger-ink aria-[invalid=true]:bg-danger-bg disabled:opacity-50",
);
const stepCls = "flex size-12 flex-none cursor-pointer items-center justify-center rounded-[10px] border border-border-strong bg-surface text-ink hover:bg-surface-sunken disabled:pointer-events-none disabled:opacity-40";

/** A numbered step: "1 Count". */
export const StepTitle = ({ n, children, note }: { n?: number; children: React.ReactNode; note?: React.ReactNode }) => (
  <h3 className="flex min-h-10 flex-wrap items-center gap-2.5 text-lg font-semibold lg:text-[19px]">
    {n && <span className="flex size-8 flex-none items-center justify-center rounded-full bg-primary text-[15px] text-on-primary">{n}</span>}
    {children}{note && <span className="text-sm font-medium text-ink-2">{note}</span>}
  </h3>
);

/** A number between − and +. Empty stays empty until somebody counts. */
export function Stepper({ name, label, id, value, set, max, min = 0, step = 1, disabled, required, bad, className }: {
  name?: string; label: string; id?: string; value: string; set: (v: string) => void; max: number; min?: number; step?: number | "any"; disabled?: boolean; required?: boolean; bad?: boolean; className?: string;
}) {
  const now = Number(value) || 0, to = (x: number) => set(String(Math.min(max, Math.max(min, x))));
  return (
    <span className="flex flex-none items-center gap-1.5">
      <button type="button" aria-label={`One less: ${label}`} disabled={disabled || (value !== "" && now <= min)} onClick={() => to(now - 1)} className={stepCls}><Minus size={20} aria-hidden /></button>
      <input id={id} name={name} aria-label={label} type="number" inputMode="numeric" min={min} max={max} step={step} placeholder={required ? "–" : "0"} required={required} disabled={disabled}
        value={value} onChange={(e) => set(e.target.value)} aria-invalid={bad || undefined} className={cn(numberCls, "w-18", className)} />
      <button type="button" aria-label={`One more: ${label}`} disabled={disabled || now >= max} onClick={() => to(now + 1)} className={stepCls}><Plus size={20} aria-hidden /></button>
    </span>
  );
}

export type Share = "good" | "deviation" | "regrind" | "scrap";
export const FILL: Record<Share, string> = { good: "bg-ok", deviation: "bg-warn-ink/55", regrind: "bg-primary", scrap: "bg-danger" };
export const Swatch = ({ of }: { of: Share }) => <span aria-hidden className={cn("size-4 flex-none rounded", FILL[of])} />;

/** The lot as one bar. The rows under it name and count every piece, so it is only a picture. */
export function ShareBar({ parts, total }: { parts: [Share, number][]; total: number }) {
  return (
    <div aria-hidden className="flex h-3 overflow-hidden rounded-full bg-surface-sunken">
      {parts.map(([k, qty]) => qty > 0 && <span key={k} className={cn("min-w-1", FILL[k])} style={{ width: `${Math.min(100, (qty / Math.max(1, total)) * 100)}%` }} />)}
    </div>
  );
}

/** One way parts can go, counted. */
export function CountRow({ of, name, label, to, value, set, max, disabled, bad }: { of: Share; name: string; label: string; to?: string; value: string; set: (v: string) => void; max: number; disabled?: boolean; bad?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[10px] bg-surface-sunken/60 py-1.5 pl-4 pr-1.5">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2.5"><Swatch of={of} /><span className="text-base font-semibold">{label}</span>{to && <span className="text-sm text-ink-2">→ {to}</span>}</span>
      <span className="ml-auto"><Stepper name={name} label={label} value={value} set={set} max={max} disabled={disabled} bad={bad} /></span>
    </div>
  );
}

/** Reasons to tap; any number of them. */
export function Chips({ label, options, picked, toggle }: { label: string; options: readonly string[]; picked: readonly string[]; toggle: (r: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((r) => {
        const on = picked.includes(r);
        return <button key={r} type="button" aria-pressed={on} onClick={() => toggle(r)} className={cn("min-h-12 cursor-pointer rounded-full border px-4.5 text-[15px] font-semibold md:min-h-11", on ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface text-ink hover:bg-surface-sunken")}>{r}</button>;
      })}
    </div>
  );
}

const answerCls = "flex h-12 w-15 flex-none cursor-pointer items-center justify-center rounded-[10px] border";
/** One line of the checklist: tick or cross. */
export function CheckRow({ name, label, value, set }: { name?: string; label: string; value: "ok" | "bad" | undefined; set: (v: "ok" | "bad") => void }) {
  return (
    <div role="group" aria-label={label} className={cn("flex items-center justify-between gap-3 rounded-[10px] py-1.5 pl-4 pr-1.5", value === "ok" ? "bg-ok-bg" : value === "bad" ? "bg-danger-bg" : "bg-surface-sunken/60")}>
      {name && <input type="hidden" name={name} value={value ?? ""} />}
      <span className="min-w-0 text-base font-medium">{label}</span>
      <span className="flex gap-2">
        <button type="button" aria-label={`${label}: OK`} aria-pressed={value === "ok"} onClick={() => set("ok")} className={cn(answerCls, value === "ok" ? "border-ok-ink bg-ok-ink text-surface" : "border-border-strong bg-surface text-ink-3 hover:text-ok-ink")}><Check size={24} strokeWidth={3} aria-hidden /></button>
        <button type="button" aria-label={`${label}: not OK`} aria-pressed={value === "bad"} onClick={() => set("bad")} className={cn(answerCls, value === "bad" ? "border-danger bg-danger text-on-danger" : "border-border-strong bg-surface text-ink-3 hover:text-danger-ink")}><X size={22} strokeWidth={3} aria-hidden /></button>
      </span>
    </div>
  );
}
