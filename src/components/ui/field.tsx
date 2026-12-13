"use client";

import { forwardRef, useState } from "react";
import { AlertTriangle, Minus, Plus } from "lucide-react";
import { cn } from "./cn";

export const inputClass = cn(
  "h-12 w-full min-w-0 rounded-[10px] border border-border-strong bg-surface px-3.5 text-base text-ink md:h-10",
  "placeholder:text-ink-3 focus:border-primary focus:shadow-[0_0_0_3px_var(--primary-soft)] focus:outline-none",
  "read-only:border-line read-only:bg-surface-sunken",
  "aria-[invalid=true]:border-danger-ink aria-[invalid=true]:bg-danger-bg",
);

export function Field({ label, required, hint, error, htmlFor, children, className }: {
  label: React.ReactNode; required?: boolean; hint?: React.ReactNode; error?: React.ReactNode; htmlFor?: string;
  children: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink-2">
        {label}{required && <span className="text-danger-ink" aria-hidden> *</span>}
      </label>
      {children}
      {hint && !error && <span className="text-sm text-ink-3">{hint}</span>}
      {error && (
        <span role="alert" className="flex items-center gap-1.5 text-sm font-medium text-danger-ink">
          <AlertTriangle size={16} aria-hidden />{error}
        </span>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ className, invalid, ...rest }, ref) {
    return <input ref={ref} aria-invalid={invalid || rest["aria-invalid"] || undefined} className={cn(inputClass, className)} {...rest} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={cn(inputClass, "h-auto min-h-22 py-3 md:h-auto", className)} {...rest} />;
  },
);

/** An input with a grey unit box on the right (kg, pcs, bags). */
export function InputGroup({ suffix, children }: { suffix: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 [&>input]:rounded-r-none">
      {children}
      <span className="flex items-center rounded-r-[10px] border border-l-0 border-border-strong bg-surface-sunken px-3.5 font-medium text-ink-2">
        {suffix}
      </span>
    </div>
  );
}

/** − / + counter for counts typed with gloves on. Posts a plain number under `name`. */
export function Stepper({ name, defaultValue = 0, min = 0, max = Number.MAX_SAFE_INTEGER, step = 1, labels = { less: "Less", more: "More" }, id }: {
  name: string; defaultValue?: number; min?: number; max?: number; step?: number; labels?: { less: string; more: string }; id?: string;
}) {
  const [v, setV] = useState(defaultValue);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const btn = "flex size-12 flex-none items-center justify-center bg-surface-sunken text-ink disabled:text-ink-3 md:size-10";
  return (
    <div className="flex h-12 overflow-hidden rounded-[10px] border border-border-strong bg-surface md:h-10">
      <button type="button" aria-label={labels.less} className={btn} disabled={v <= min} onClick={() => setV(clamp(v - step))}><Minus size={20} aria-hidden /></button>
      <input id={id} name={name} inputMode="numeric" value={v}
        onChange={(e) => { const n = Number(e.target.value); if (!Number.isNaN(n)) setV(clamp(n)); }}
        className="w-full min-w-0 border-x border-line bg-surface text-center font-mono text-lg font-semibold text-ink focus:outline-none" />
      <button type="button" aria-label={labels.more} className={btn} disabled={v >= max} onClick={() => setV(clamp(v + step))}><Plus size={20} aria-hidden /></button>
    </div>
  );
}
