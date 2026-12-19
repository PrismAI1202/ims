"use client";

import { Command } from "cmdk";
import { Check, Search } from "lucide-react";
import { cn } from "./cn";

export type Option = { value: string; label: string; hint?: string; disabled?: boolean; group?: string };

/** The list inside Select and Combobox. cmdk gives arrow keys, Enter and type-to-jump. `menu` rows are 44px, `sheet` rows 56px with radios. */
export function OptionList({ options, value, onPick, mode, search, empty, footer, label, currentLabel = "current" }: {
  options: Option[]; value: string; onPick: (value: string) => void; mode: "menu" | "sheet"; label: string;
  search?: { value: string; onChange: (v: string) => void; placeholder: string };
  empty?: React.ReactNode; footer?: React.ReactNode;
  /** Read after the current option by screen readers (cmdk owns aria-selected for the highlight). */
  currentLabel?: string;
}) {
  const groups = [...new Set(options.map((o) => o.group ?? ""))];
  const current = options.find((o) => o.value === value);
  const itemValue = (o: Option) => `${o.label} ${o.value}`;
  return (
    <Command label={label} shouldFilter={!search} loop defaultValue={current ? itemValue(current) : undefined} className="flex flex-col outline-none" autoFocus={!search} tabIndex={-1}>
      {search && (
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={18} className="text-ink-3" aria-hidden />
          <Command.Input autoFocus value={search.value} onValueChange={search.onChange} placeholder={search.placeholder}
            className="h-12 w-full min-w-0 bg-transparent text-base text-ink placeholder:text-ink-3 focus:outline-none" />
        </div>
      )}
      <Command.List className={cn("overflow-y-auto p-1", mode === "menu" && "max-h-72")}>
        {empty && <Command.Empty className="px-3 py-6 text-center text-sm text-ink-3">{empty}</Command.Empty>}
        {groups.map((g) => (
          <Command.Group key={g} heading={g || undefined}
            className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.04em] [&_[cmdk-group-heading]]:text-ink-3">
            {options.filter((o) => (o.group ?? "") === g).map((o) => {
              const on = o.value === value;
              return (
                <Command.Item key={o.value} value={itemValue(o)} disabled={o.disabled} onSelect={() => onPick(o.value)}
                  role="option" aria-selected={on}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-md px-3 text-ink data-[selected=true]:bg-primary-soft data-[disabled=true]:cursor-not-allowed data-[disabled=true]:text-ink-3",
                    mode === "menu" ? "min-h-11 py-2" : "min-h-14 border-b border-line last:border-b-0")}>
                  {mode === "sheet" && (
                    <span aria-hidden className={cn("flex size-[22px] flex-none items-center justify-center rounded-full border-2", on ? "border-primary" : "border-border-strong")}>
                      {on && <span className="size-2.5 rounded-full bg-primary" />}
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{o.label}{on && <span className="sr-only"> ({currentLabel})</span>}</span>
                    {o.hint && <span className="truncate text-sm text-ink-3">{o.hint}</span>}
                  </span>
                  {mode === "menu" && on && <Check size={18} className="flex-none text-primary-ink" aria-hidden />}
                </Command.Item>
              );
            })}
          </Command.Group>
        ))}
      </Command.List>
      {footer && <div className="border-t border-line p-1">{footer}</div>}
    </Command>
  );
}
