"use client";

import { useId, useMemo, useState } from "react";
import { Popover } from "radix-ui";
import { Plus } from "lucide-react";
import { cn } from "@/components/ui/cn";

export interface PartOption { code: string; name: string; bom: boolean }
const SHOWN = 8;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * A part, by its code or its name, in a table row: type and our matching parts open under the cell. Free text stays, because a customer
 * can order something we don't make yet; "New product" at the end of the list says so.
 */
export function PartInput({ label, by, value, parts, onType, onPick, onNew, className }: {
  label: string; by: "code" | "name"; value: string; parts: PartOption[]; className?: string;
  onType: (v: string) => void; onPick: (p: PartOption) => void; onNew: (typed: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const typed = value.trim();
  const { found, more } = useMemo(() => {
    if (!open) return { found: [], more: 0 };
    const words = norm(value).split(" ").filter(Boolean), first = norm(value);
    const hits = parts.filter((p) => words.every((w) => norm(`${p.code} ${p.name}`).includes(w)));
    if (first) hits.sort((a, b) => Number(norm(b[by]).startsWith(first)) - Number(norm(a[by]).startsWith(first)));
    return { found: hits.slice(0, SHOWN), more: Math.max(hits.length - SHOWN, 0) };
  }, [open, value, parts, by]);
  const exact = parts.some((p) => norm(p[by]) === norm(value));
  const canAdd = typed !== "" && !exact;
  const rows = found.length + (canAdd ? 1 : 0);
  const choose = (i: number) => { if (i < found.length) onPick(found[i]); else if (canAdd) onNew(typed); setOpen(false); };
  const optCls = (on: boolean) => cn("flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm", on && "bg-primary-soft");

  return (
    <Popover.Root open={open && rows > 0} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <input
          role="combobox" aria-label={label} aria-expanded={open && rows > 0} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={open && rows > 0 ? `${id}-${at}` : undefined} autoComplete="off" value={value}
          onFocus={(e) => e.target.select()} onClick={() => { setOpen(true); setAt(0); }} onBlur={() => setOpen(false)}
          onChange={(e) => { onType(e.target.value); setOpen(true); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) { setOpen(true); setAt(0); } else if (rows) setAt((n) => (n + (e.key === "ArrowDown" ? 1 : rows - 1)) % rows);
            } else if (e.key === "Enter") { e.preventDefault(); if (open && rows) choose(Math.min(at, rows - 1)); } // never sends the whole PO
            else if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }
          }}
          className={cn("h-9 w-full rounded-md border border-border bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-focus", className)} />
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()} // keeps the focus in the cell, so a tap on a row counts
          className="z-50 w-[min(24rem,calc(100vw-2rem))] rounded-[10px] border border-line bg-surface p-1 text-ink shadow-md">
          <ul id={`${id}-list`} role="listbox" aria-label="Our parts" className="max-h-80 overflow-y-auto">
            {found.map((p, i) => (
              <li key={p.code} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => choose(i)} className={optCls(i === at)}>
                <span className="min-w-0 flex-1"><span className="block font-mono font-semibold">{p.code}</span><span className="block truncate text-xs text-ink-3">{p.name}</span></span>
                {!p.bom && <span className="flex-none rounded bg-warn-bg px-1.5 py-0.5 text-xs font-semibold text-warn-ink">No BOM</span>}
              </li>
            ))}
            {more > 0 && <li role="presentation" className="px-2.5 py-1.5 text-xs text-ink-3">{more.toLocaleString("en-IN")} more. Keep typing to narrow it down.</li>}
            {canAdd && (
              <li id={`${id}-${found.length}`} role="option" aria-selected={at === found.length} onMouseEnter={() => setAt(found.length)} onClick={() => choose(found.length)}
                className={cn(optCls(at === found.length), "border-t border-line font-semibold text-primary-ink")}>
                <Plus size={16} aria-hidden className="flex-none" /><span className="min-w-0 truncate">New product “{typed}”</span>
              </li>
            )}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
