"use client";

import { useId, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { ChevronDown } from "lucide-react";
import { cn } from "./cn";
import { inputClass } from "./input-class";
import { OptionList, type Option } from "./option-list";
import { Sheet } from "./sheet";
import { useInvalid } from "./use-invalid";
import { useIsPhone } from "./use-is-phone";

export type { Option };

/** Pick one of a short list. Laptop: dropdown under the field. Phone: bottom sheet with big rows. Posts `name` via a hidden input. */
export function Select({ name, label, options, defaultValue = "", placeholder = "", required, id, onChange, showLabel = true }: {
  name: string; label: string; options: Option[]; defaultValue?: string; placeholder?: string; required?: boolean; id?: string;
  onChange?: (value: string) => void; showLabel?: boolean;
}) {
  const auto = useId();
  const triggerId = id ?? auto;
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const hidden = useRef<HTMLInputElement>(null);
  const invalid = useInvalid(hidden);
  const phone = useIsPhone();
  const picked = options.find((o) => o.value === value);
  const pick = (v: string) => {
    setValue(v); setOpen(false); onChange?.(v);
    hidden.current?.removeAttribute("aria-invalid");
  };

  const trigger = (
    <button id={triggerId} type="button" role="combobox" aria-expanded={open} aria-haspopup="listbox" aria-label={showLabel ? undefined : label}
      data-invalid={invalid || undefined} aria-invalid={invalid || undefined} onClick={phone ? () => setOpen(true) : undefined}
      className={cn(inputClass, "flex cursor-pointer items-center justify-between gap-2 text-left", invalid && "border-danger-ink bg-danger-bg")}>
      <span className={cn("truncate", !picked && "text-ink-3")}>{picked?.label ?? placeholder}</span>
      <ChevronDown size={20} className="flex-none text-ink-3" aria-hidden />
    </button>
  );
  const list = (mode: "menu" | "sheet") => <OptionList label={label} options={options} value={value} onPick={pick} mode={mode} />;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {showLabel && <label htmlFor={triggerId} className="text-sm font-medium text-ink-2">{label}{required && <span className="text-danger-ink" aria-hidden> *</span>}</label>}
      <input ref={hidden} type="hidden" name={name} value={value} required={required} aria-label={label} data-trigger={triggerId} />
      {phone ? (
        <>
          {trigger}
          <Sheet open={open} onOpenChange={setOpen} title={label}>{list("sheet")}</Sheet>
        </>
      ) : (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>{trigger}</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="start" sideOffset={6}
              className="z-50 w-[var(--radix-popover-trigger-width)] min-w-56 rounded-[10px] border border-line bg-surface text-ink shadow-md">
              {list("menu")}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}
