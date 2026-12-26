"use client";

import { useId, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "./cn";
import { inputClass } from "./input-class";
import { Sheet } from "./sheet";
import { useInvalid } from "./use-invalid";
import { useIsPhone } from "./use-is-phone";

import { addDays, formatDate, fromIso, todayIso, toIso } from "./dates";

export { addDays, formatDate, todayIso };

function Month({ value, onPick, min, max, labels }: { value: string; onPick: (iso: string) => void; min?: string; max?: string; labels: { prev: string; next: string } }) {
  const [view, setView] = useState(() => { const d = fromIso(value || todayIso()); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const first = (view.getDay() + 6) % 7; // Monday first
  const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const today = todayIso();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => toIso(new Date(view.getFullYear(), view.getMonth(), i + 1)))];
  const move = (n: number) => setView(new Date(view.getFullYear(), view.getMonth() + n, 1));
  return (
    <div className="w-full max-w-80">
      <div className="mb-2 flex items-center justify-between font-semibold">
        <button type="button" aria-label={labels.prev} onClick={() => move(-1)} className="flex size-10 items-center justify-center rounded-md hover:bg-surface-sunken"><ChevronLeft size={20} aria-hidden /></button>
        {view.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
        <button type="button" aria-label={labels.next} onClick={() => move(1)} className="flex size-10 items-center justify-center rounded-md hover:bg-surface-sunken"><ChevronRight size={20} aria-hidden /></button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-sm">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} aria-hidden className="py-1 text-xs font-semibold text-ink-3">{d}</span>)}
        {cells.map((iso, i) => iso ? (
          <button key={iso} type="button" aria-label={formatDate(iso)} aria-pressed={iso === value}
            disabled={(min && iso < min) || (max && iso > max) || undefined} onClick={() => onPick(iso)}
            className={cn("h-10 rounded-md disabled:text-ink-3 disabled:opacity-60",
              iso === value ? "bg-primary font-semibold text-on-primary" : "hover:bg-surface-sunken",
              iso === today && iso !== value && "ring-1 ring-inset ring-border-strong")}>
            {Number(iso.slice(8))}
          </button>
        ) : <span key={`b${i}`} />)}
      </div>
    </div>
  );
}

export function DatePicker({ name, label, defaultValue = "", placeholder, quick = [], min, max, required, labels = { prev: "Previous month", next: "Next month" } }: {
  name: string; label: string; defaultValue?: string; placeholder: string; quick?: { label: string; days: number }[];
  min?: string; max?: string; required?: boolean; labels?: { prev: string; next: string };
}) {
  const id = useId();
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const hidden = useRef<HTMLInputElement>(null);
  const invalid = useInvalid(hidden);
  const phone = useIsPhone();
  const pick = (iso: string) => { setValue(iso); setOpen(false); hidden.current?.removeAttribute("aria-invalid"); };
  const body = (
    <div className="flex flex-col gap-2">
      <Month value={value} onPick={pick} min={min} max={max} labels={labels} />
      {quick.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {quick.map((q) => (
            <button key={q.label} type="button" onClick={() => pick(addDays(todayIso(), q.days))}
              className="min-h-9 rounded-full border border-border-strong bg-surface px-3 text-sm font-medium text-ink">{q.label}</button>
          ))}
        </div>
      )}
    </div>
  );
  const trigger = (
    <button id={id} type="button" aria-haspopup="dialog" aria-expanded={open} data-invalid={invalid || undefined} aria-invalid={invalid || undefined}
      onClick={phone ? () => setOpen(true) : undefined}
      className={cn(inputClass, "flex cursor-pointer items-center justify-between gap-2 text-left", invalid && "border-danger-ink bg-danger-bg")}>
      <span className={cn("truncate", !value && "text-ink-3")}>{value ? formatDate(value) : placeholder}</span>
      <CalendarDays size={20} className="flex-none text-ink-3" aria-hidden />
    </button>
  );
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink-2">{label}{required && <span className="text-danger-ink" aria-hidden> *</span>}</label>
      <input ref={hidden} type="hidden" name={name} value={value} required={required} aria-label={label} data-trigger={id} />
      {phone ? (
        <>{trigger}<Sheet open={open} onOpenChange={setOpen} title={label}>{body}</Sheet></>
      ) : (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>{trigger}</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="start" sideOffset={6} className="z-50 rounded-[10px] border border-line bg-surface p-3 text-ink shadow-md">{body}</Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

/** A button that opens the calendar to go to a day, e.g. the dates above a board. It posts nothing. */
export function DayJump({ value, onPick, label, children, className, labels = { prev: "Previous month", next: "Next month" } }: {
  value: string; onPick: (iso: string) => void; label: string; children: React.ReactNode; className?: string; labels?: { prev: string; next: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" title={label} className={cn("flex cursor-pointer items-center gap-2 whitespace-nowrap", className)}>
          <CalendarDays size={16} className="flex-none text-ink-3" aria-hidden />{children}<span className="sr-only">, {label}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} aria-label={label} className="z-50 w-80 max-w-[calc(100vw-2rem)] rounded-[10px] border border-line bg-surface p-3 text-ink shadow-md">
          <Month value={value} onPick={(iso) => { setOpen(false); onPick(iso); }} labels={labels} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A / B / C as one row of big segments; times come from plant settings via `shifts`. */
export function ShiftPicker({ name, label, shifts, defaultValue }: {
  name: string; label: string; shifts: { value: string; label: string; hint: string }[]; defaultValue?: string;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium text-ink-2">{label}</legend>
      <div className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
        {shifts.map((s) => (
          <label key={s.value} className="flex-1 cursor-pointer">
            <input type="radio" name={name} value={s.value} defaultChecked={defaultValue === s.value} className="peer sr-only" aria-label={`${s.label} ${s.hint}`} />
            <span className="flex min-h-12 flex-col items-center justify-center rounded-md px-2 text-center font-semibold text-ink-2 peer-checked:bg-surface peer-checked:text-ink peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-focus md:min-h-10">
              {s.label}<span className="text-xs font-normal text-ink-3">{s.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
