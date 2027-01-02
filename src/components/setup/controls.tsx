"use client";

import { cn } from "@/components/ui/cn";
import { choiceCls } from "./setup";

/** One of a few, each with a line of its own and a radio mark. */
export function ChoiceCards<K extends string>({ label, options, value, onPick, className }: { label: string; options: readonly { key: K; title: string; note?: string }[]; value: K | ""; onPick: (k: K) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("grid grid-cols-1 gap-2.5 sm:grid-cols-2", className)}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={on} onClick={() => onPick(o.key)} className={choiceCls(on, "flex min-h-16 items-center gap-3 px-4 py-3")}>
            <span aria-hidden className={cn("flex size-5 flex-none items-center justify-center rounded-full border-2", on ? "border-on-primary" : "border-border-strong")}>{on && <span className="size-2.5 rounded-full bg-on-primary" />}</span>
            <span className="min-w-0"><span className="block text-base font-semibold">{o.title}</span>{o.note && <span className={cn("block text-sm", on ? "text-on-primary/85" : "text-ink-2")}>{o.note}</span>}</span>
          </button>
        );
      })}
    </div>
  );
}

/** One of a few short words, side by side. */
export function Segmented<K extends string>({ label, options, value, onPick, className }: { label: string; options: readonly { key: K; label: string }[]; value: K; onPick: (k: K) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex max-w-full flex-wrap gap-1 rounded-[10px] bg-surface-sunken p-1", className)}>
      {options.map((o) => <button key={o.key} type="button" role="radio" aria-checked={o.key === value} onClick={() => onPick(o.key)} className={cn("min-h-10 cursor-pointer rounded-lg px-3 text-[15px] font-semibold", o.key === value ? "bg-primary text-on-primary" : "text-ink-2 hover:text-ink")}>{o.label}</button>)}
    </div>
  );
}

/** On or off, with its name beside it. */
export function Switch({ label, on, set, disabled, hideLabel }: { label: string; on: boolean; set: (on: boolean) => void; disabled?: boolean; hideLabel?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={hideLabel ? label : undefined} disabled={disabled} onClick={() => set(!on)} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] px-1 text-[15px] font-semibold disabled:cursor-default disabled:opacity-50">
      {!hideLabel && label}<span aria-hidden className={cn("flex h-7 w-12 flex-none items-center rounded-full p-0.5 transition-colors motion-reduce:transition-none", on ? "bg-primary" : "bg-border-strong")}><span className={cn("size-6 rounded-full bg-surface shadow-sm transition-transform motion-reduce:transition-none", on && "translate-x-5")} /></span>
    </button>
  );
}

export const TickChip = ({ on, toggle, children }: { on: boolean; toggle: () => void; children: React.ReactNode }) => (
  <button type="button" aria-pressed={on} onClick={toggle} className={choiceCls(on, "min-h-11 rounded-full px-4 text-[15px] font-semibold")}>{children}</button>
);
