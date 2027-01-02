"use client";

import { useRef, useState } from "react";
import { Popover } from "radix-ui";
import { ChevronDown } from "lucide-react";
import { cn } from "./cn";
import { OptionList, type Option } from "./option-list";
import { useKeptLight } from "./overlay";
import { pickerList, pickerTrigger } from "./picker-class";
import { usePortalHome } from "./portal-home";

/** Pick one of a few, drawn like `MultiSelect`. The value is the caller's; an empty one shows `placeholder`. Posts nothing. */
export function PickOne<V extends string>({ label, options, value, onPick, placeholder = "", className }: {
  label: string; options: readonly (Option & { value: V })[]; value: V | ""; onPick: (v: V) => void; placeholder?: string; className?: string;
}) {
  const [open, setOpen] = useState(false), home = usePortalHome(), light = useKeptLight(), box = useRef<HTMLDivElement>(null);
  const picked = options.find((o) => o.value === value);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-label={picked ? `${label}: ${picked.label}` : label} className={cn(pickerTrigger, className)}>
          <span className={cn("min-w-0 flex-1 truncate", !picked && "text-ink-2")}>{picked?.label ?? placeholder}</span>
          <ChevronDown size={18} className="flex-none text-ink-3" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal container={home}>
        <Popover.Content ref={box} {...light} align="start" sideOffset={6} onOpenAutoFocus={(e) => { e.preventDefault(); box.current?.querySelector<HTMLElement>("[cmdk-root]")?.focus(); }} /* so the arrow keys move in the list */ className={cn(pickerList, "w-[max(var(--radix-popover-trigger-width),12rem)] text-sm")}>
          <OptionList label={label} options={[...options]} value={value} onPick={(v) => { setOpen(false); onPick(v as V); }} mode="menu" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
