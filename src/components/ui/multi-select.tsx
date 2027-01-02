"use client";

import { useId, useMemo, useState } from "react";
import { Popover } from "radix-ui";
import { ChevronDown, Search } from "lucide-react";
import { cn } from "./cn";
import { inputClass } from "./input-class";
import { useKeptLight } from "./overlay";
import { pickerList, pickerTrigger } from "./picker-class";
import { usePortalHome } from "./portal-home";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Pick any number of options from a list, as a filter. Nothing picked means "all". The button says what is picked
 * ("Customer A", "3 customers"); the list has a search box when it is long, and a Clear button.
 */
export function MultiSelect({ label, options, value, onChange, all, noun, searchable = options.length > 8, hideLabel = false, names = false }: {
  label: string;
  options: { value: string; label: string; hint?: string; disabled?: boolean }[]; // `hint`: a second line, e.g. why it can't be ticked
  value: string[]; onChange: (v: string[]) => void;
  all: string; // what the button says when nothing is picked, e.g. "All customers"
  noun: string; // plural for the count, e.g. "customers"
  searchable?: boolean;
  names?: boolean; // the button always names what is picked, for a list of a few short options
  hideLabel?: boolean; // in a toolbar, where the button already says "All customers"
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(""), home = usePortalHome(), light = useKeptLight(); // drawn outside <main>, so it keeps the page's light look itself
  const picked = options.filter((o) => value.includes(o.value));
  const shown = useMemo(() => { const w = norm(q).split(" ").filter(Boolean); return options.filter((o) => w.every((x) => norm(o.label).includes(x))); }, [options, q]);
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const text = picked.length === 0 ? all : picked.length === 1 ? picked[0].label : names || picked.length <= 2 ? picked.map((o) => o.label).join(", ") : `${picked.length} ${noun}`;
  return (
    <div className="block min-w-0 text-[13px] font-semibold">
      <span id={`${id}-l`} className={cn(hideLabel && "sr-only")}>{label}</span>
      <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
        <Popover.Trigger asChild>
          <button type="button" aria-labelledby={`${id}-l ${id}-v`} aria-haspopup="dialog" aria-expanded={open}
            className={cn(pickerTrigger, !hideLabel && "mt-1")}>
            <span id={`${id}-v`} className={cn("min-w-0 flex-1 truncate", picked.length === 0 && "text-ink-2")}>{text}</span>
            {picked.length > 0 && <span className="flex-none rounded-full bg-primary-soft px-2 text-xs font-semibold text-primary-ink">{picked.length}</span>}
            <ChevronDown size={18} className="flex-none text-ink-3" aria-hidden />
          </button>
        </Popover.Trigger>
        <Popover.Portal container={home}>
          <Popover.Content {...light} align="start" sideOffset={6} className={cn(pickerList, "w-[max(var(--radix-popover-trigger-width),18rem)]")}>
            {searchable && (
              <label className="relative block border-b border-line p-2"><span className="sr-only">Search {noun}</span>
                <Search size={16} aria-hidden className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-ink-3" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${noun}`} className={cn(inputClass, "h-10 pl-9 text-sm font-normal")} />
              </label>
            )}
            <ul role="group" aria-label={label} className="max-h-72 overflow-y-auto p-1 text-sm font-normal">
              {shown.map((o) => (
                <li key={o.value}>
                  <label className={cn("flex min-h-10 items-center gap-2.5 rounded-md px-2.5", o.disabled ? "cursor-not-allowed text-ink-3" : "cursor-pointer hover:bg-surface-sunken")}>
                    <input type="checkbox" checked={value.includes(o.value)} disabled={o.disabled} onChange={() => toggle(o.value)} className="h-4 w-4 flex-none accent-[var(--primary)]" />
                    {o.hint ? <span className="flex min-w-0 flex-col py-1.5"><span className="truncate">{o.label}</span><span className="text-ink-3">{o.hint}</span></span> : <span className="min-w-0 truncate">{o.label}</span>}
                  </label>
                </li>
              ))}
              {shown.length === 0 && <li className="px-3 py-3 text-ink-3">Nothing matches.</li>}
            </ul>
            <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[13px]">
              <span className="text-ink-3">{picked.length ? `${picked.length} picked` : all}</span>
              <button type="button" disabled={picked.length === 0} onClick={() => onChange([])} className="cursor-pointer font-semibold text-accent hover:underline disabled:cursor-default disabled:text-ink-3 disabled:no-underline">Clear</button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
