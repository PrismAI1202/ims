"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { TypeTag } from "@/components/mrp-table";
import { cn } from "@/components/ui/cn";

export interface TagItem { id: string; code: string; name: string; category: string; /** About the preset it has at the same check now. */ note?: string }
const MOST = 50;

/**
 * Who follows a preset: a search that opens the items still to choose, like the name of a check, and under it only the chosen ones. The list
 * stays open while picking, so several can be added one after the other.
 */
export function TagItems({ items, picked, pick }: { items: TagItem[]; picked: Set<string>; pick: (ids: string[], on: boolean) => void }) {
  const listId = useId(), box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState(""), [open, setOpen] = useState(false), [at, setAt] = useState(-1);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const chosen = items.filter((i) => picked.has(i.id)), found = items.filter((i) => !picked.has(i.id) && words.every((w) => `${i.code} ${i.name}`.toLowerCase().includes(w))), rows = open ? found.slice(0, MOST) : [];

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  useEffect(() => { if (at >= 0) document.getElementById(`${listId}-${at}`)?.scrollIntoView?.({ block: "nearest" }); }, [at, listId]);

  const show = () => { setOpen(true); setAt(-1); };
  const add = (ids: string[]) => { pick(ids, true); setAt((i) => Math.min(i, rows.length - 1 - ids.length)); input.current?.focus(); };
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Enter") { e.preventDefault(); if (rows[at]) add([rows[at].id]); return; } // never saves the preset
    if (e.key === "Escape" && open) { e.preventDefault(); return setOpen(false); }
    if (e.key === "Tab") return setOpen(false);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (!open) return show();
    const k = rows.length, step = e.key === "ArrowDown" ? 1 : -1;
    if (k) setAt((i) => (i < 0 ? (step > 0 ? 0 : k - 1) : (i + step + k) % k));
  }

  return (
    <div className="space-y-3">
      <div ref={box} className="relative">
        <div className="flex min-h-11 items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-3 focus-within:outline-2 focus-within:outline-focus">
          <Search size={18} aria-hidden className="flex-none text-ink-3" />
          <input ref={input} role="combobox" aria-label="Add items" aria-expanded={open} aria-controls={rows.length > 0 ? listId : undefined} aria-autocomplete="list" aria-activedescendant={at >= 0 && rows[at] ? `${listId}-${at}` : undefined}
            value={q} autoComplete="off" placeholder="Search a code or name to add it" onChange={(e) => { setQ(e.target.value); show(); }} onClick={() => !open && show()} onKeyDown={onKey}
            className="h-10 w-full min-w-0 bg-transparent text-base outline-none! placeholder:text-ink-3" />
        </div>
        {open && (
          <div className="absolute inset-x-0 top-full z-40 mt-1.5 rounded-[10px] border border-border-strong bg-surface shadow-md">
            {rows.length > 0 ? (
              <div id={listId} role="listbox" aria-label="Items to add" className="max-h-64 overflow-y-auto p-1.5">
                {rows.map((i, k) => (
                  <button key={i.id} id={`${listId}-${k}`} type="button" role="option" aria-selected={k === at} tabIndex={-1} onClick={() => add([i.id])} onPointerMove={() => setAt(k)}
                    className={cn("flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-left", k === at && "bg-primary-soft")}>
                    <TypeTag category={i.category} />
                    <span className="min-w-0 flex-1 truncate text-sm text-ink-2"><b className="text-[15px] font-semibold text-ink">{i.code}</b> {i.name !== i.code && i.name}</span>
                    {i.note && <span className="max-w-[45%] flex-none truncate text-sm font-medium text-warn-ink">{i.note}</span>}
                    <Plus size={18} aria-hidden className="flex-none text-primary-ink" />
                  </button>
                ))}
              </div>
            ) : <p className="px-4 py-3 text-[15px] text-ink-2">{words.length ? "No other item matches." : "Every item is chosen."}</p>}
            {(found.length > MOST || (words.length > 0 && found.length > 1)) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-1.5 text-sm text-ink-2">
                <span>{found.length > MOST ? `The first ${MOST} of ${found.length}. Type to find the others.` : `${found.length} found`}</span>
                {words.length > 0 && <button type="button" onClick={() => add(found.map((i) => i.id))} className={actionButton("text")}>Add all {found.length}</button>}
              </div>
            )}
          </div>
        )}
      </div>
      {chosen.length > 0 ? (
        <ul aria-label="Chosen items" className="max-h-72 divide-y divide-line overflow-y-auto rounded-[10px] border border-line">
          {chosen.map((i) => (
            <li key={i.id} className="flex min-h-11 items-center gap-3 pl-3 pr-1">
              <TypeTag category={i.category} />
              <span className="min-w-0 flex-1 truncate text-sm text-ink-2" title={`${i.code} ${i.name}`}><b className="text-[15px] font-semibold text-ink">{i.code}</b> {i.name !== i.code && i.name}</span>
              {i.note && <span className="max-w-[40%] flex-none text-right text-sm font-medium text-warn-ink">{i.note}</span>}
              <button type="button" aria-label={`Take off ${i.code}`} onClick={() => pick([i.id], false)} className={actionButton("text", "flex-none px-2.5 text-ink-2")}><X size={18} aria-hidden /></button>
            </li>
          ))}
        </ul>
      ) : <p className="text-[15px] text-ink-2">No item follows it yet.</p>}
    </div>
  );
}
