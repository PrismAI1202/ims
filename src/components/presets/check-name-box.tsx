"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Search } from "lucide-react";
import { StageTag } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import { answerText, offerChecks, type DefaultCheck, type PresetStage } from "@/lib/qc-presets";

/**
 * The name of a check, as a search like Traceability's: a click offers the default checks, typing narrows them, and picking one fills in
 * how it is answered. Any other name is a check of this preset only. `start`: just added, so it has the cursor and the list is open.
 */
export function CheckNameBox({ label, value, onType, onPick, options, stages, used, start }: {
  label: string; value: string; onType: (v: string) => void; onPick: (d: DefaultCheck) => void; options: DefaultCheck[]; stages: PresetStage[]; /** Names of the other checks, not offered again. */ used: string[]; start: boolean;
}) {
  const listId = useId(), box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(start), [typing, setTyping] = useState(false), [at, setAt] = useState(-1);
  const q = value.trim(), rows = open ? offerChecks(options, typing ? value : "", stages, [...used, ...(typing ? [] : [value])]) : [];
  const isNew = typing && q !== "" && !options.some((o) => o.label.toLowerCase() === q.toLowerCase());

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  useEffect(() => { if (at >= 0) document.getElementById(`${listId}-${at}`)?.scrollIntoView?.({ block: "nearest" }); }, [at, listId]);

  const show = (type: boolean) => { setOpen(true); setTyping(type); setAt(-1); };
  const pick = (d: DefaultCheck) => { onPick(d); setOpen(false); setAt(-1); };
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Enter") { e.preventDefault(); if (open && rows[at]) pick(rows[at]); else setOpen(false); return; } // never saves the preset
    if (e.key === "Escape" && open) { e.preventDefault(); return setOpen(false); }
    if (e.key === "Tab") return setOpen(false);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (!open) return show(false);
    const k = rows.length, step = e.key === "ArrowDown" ? 1 : -1;
    if (k) setAt((i) => (i < 0 ? (step > 0 ? 0 : k - 1) : (i + step + k) % k));
  }

  return (
    <div ref={box} className="relative min-w-0 flex-[1_1_14rem]">
      <div className="flex min-h-11 items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-3 focus-within:outline-2 focus-within:outline-focus">
        <Search size={18} aria-hidden className="flex-none text-ink-3" />
        <input role="combobox" aria-label={label} aria-expanded={rows.length > 0} aria-controls={rows.length > 0 ? listId : undefined} aria-autocomplete="list" aria-activedescendant={at >= 0 && rows[at] ? `${listId}-${at}` : undefined}
          value={value} maxLength={80} autoFocus={start} autoComplete="off" placeholder="Search a check or type a new one" onChange={(e) => { onType(e.target.value); show(true); }} onClick={() => !open && show(false)} onKeyDown={onKey}
          className="h-10 w-full min-w-0 bg-transparent text-base font-semibold outline-none! placeholder:font-normal placeholder:text-ink-3" />
      </div>
      {open && (rows.length > 0 || isNew) && (
        <div className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-80 overflow-y-auto rounded-[10px] border border-border-strong bg-surface p-1.5 shadow-md">
          {rows.length > 0 && !typing && <p className="px-2.5 pb-1 pt-1.5 text-sm font-semibold text-ink-2">Default checks</p>}
          {rows.length > 0 && (
            <div id={listId} role="listbox" aria-label="Default checks">
              {rows.map((d, i) => (
                <button key={d.id} id={`${listId}-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} onClick={() => pick(d)} onPointerMove={() => setAt(i)}
                  className={cn("flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-left text-sm", i === at && "bg-primary-soft")}>
                  <span className="flex w-20 flex-none flex-wrap gap-1">{d.stages.map((s) => <StageTag key={s} stage={s} />)}</span>
                  <span className="min-w-0 flex-1 text-[15px] font-semibold">{d.label}</span>
                  <span className="hidden flex-none text-ink-3 sm:block">{answerText(d.check)}</span>
                </button>
              ))}
            </div>
          )}
          {isNew && <p className="px-2.5 py-2 text-sm text-ink-2">“{q}” is a new check, for this preset only.</p>}
        </div>
      )}
    </div>
  );
}
