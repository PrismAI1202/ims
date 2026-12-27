"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { ChevronDown, Plus } from "lucide-react";
import { cn } from "./cn";
import { inputClass } from "./input-class";
import { OptionList, type Option } from "./option-list";
import { usePortalHome } from "./portal-home";
import { Sheet } from "./sheet";
import { useInvalid } from "./use-invalid";
import { useIsPhone } from "./use-is-phone";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Search-and-pick for long lists (materials, parts, suppliers, lots). Matches any part of the label or hint, never the value: that is a hidden id. */
export function Combobox({ name, label, options, defaultValue = "", placeholder, searchPlaceholder, emptyText, recent = [],
  recentLabel = "Recent", allLabel = "All", create, required, onChange, hideLabel }: {
  name: string; label: string; options: Option[]; defaultValue?: string; placeholder: string; searchPlaceholder: string; emptyText: string;
  recent?: string[]; recentLabel?: string; allLabel?: string; required?: boolean; onChange?: (value: string) => void;
  hideLabel?: boolean; // the label stays for screen readers, e.g. in a table row under a column heading
  create?: { label: (query: string) => string; onCreate: (query: string) => void };
}) {
  const id = useId();
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const hidden = useRef<HTMLInputElement>(null);
  const invalid = useInvalid(hidden);
  const phone = useIsPhone(), home = usePortalHome();
  const picked = options.find((o) => o.value === value);

  const shown = useMemo(() => {
    const words = norm(q).split(" ").filter(Boolean);
    const hit = (o: Option) => words.every((w) => norm(`${o.label} ${o.hint ?? ""}`).includes(w));
    const matches = options.filter(hit);
    if (words.length || recent.length === 0) return matches;
    const rec = recent.map((v) => matches.find((o) => o.value === v)).filter((o): o is Option => !!o);
    return [...rec.map((o) => ({ ...o, group: recentLabel })), ...matches.filter((o) => !recent.includes(o.value)).map((o) => ({ ...o, group: allLabel }))];
  }, [q, options, recent, recentLabel, allLabel]);

  const pick = (v: string) => { setValue(v); setOpen(false); setQ(""); onChange?.(v); hidden.current?.removeAttribute("aria-invalid"); };
  const footer = create && q.trim() ? (
    <button type="button" onClick={() => { create.onCreate(q.trim()); setOpen(false); }}
      className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left font-semibold text-primary-ink hover:bg-primary-soft">
      <Plus size={18} aria-hidden />{create.label(q.trim())}
    </button>
  ) : undefined;
  const list = (mode: "menu" | "sheet") => (
    <OptionList label={label} options={shown} value={value} onPick={pick} mode={mode} empty={emptyText} footer={footer}
      search={{ value: q, onChange: setQ, placeholder: searchPlaceholder }} />
  );
  const trigger = (
    <button id={id} type="button" role="combobox" aria-expanded={open} aria-haspopup="listbox" data-invalid={invalid || undefined} aria-invalid={invalid || undefined}
      onClick={phone ? () => setOpen(true) : undefined}
      className={cn(inputClass, "flex cursor-pointer items-center justify-between gap-2 text-left", invalid && "border-danger-ink bg-danger-bg")}>
      <span className={cn("truncate", !picked && "text-ink-3")}>{picked?.label ?? placeholder}</span>
      <ChevronDown size={20} className="flex-none text-ink-3" aria-hidden />
    </button>
  );

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={cn("text-sm font-medium text-ink-2", hideLabel && "sr-only")}>{label}{required && <span className="text-danger-ink" aria-hidden> *</span>}</label>
      <input ref={hidden} type="hidden" name={name} value={value} required={required} aria-label={label} data-trigger={id} />
      {phone ? (
        <>{trigger}<Sheet open={open} onOpenChange={setOpen} title={label}>{list("sheet")}</Sheet></>
      ) : (
        <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
          <Popover.Trigger asChild>{trigger}</Popover.Trigger>
          <Popover.Portal container={home}>
            <Popover.Content align="start" sideOffset={6}
              className="z-50 w-[max(var(--radix-popover-trigger-width),20rem)] max-w-[calc(100vw-2rem)] rounded-[10px] border border-line bg-surface text-ink shadow-md">
              {list("menu")}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}
