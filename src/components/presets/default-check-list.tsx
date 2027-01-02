"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronDown, Plus, Search } from "lucide-react";
import { ActionButton } from "@/components/action-button";
import { StageTag } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";
import { answerText, failText, isPresetStage, offerChecks, PRESET_STAGES, type DefaultCheck } from "@/lib/qc-presets";
import { nextSort, sortRows, type SortBy, type SortState } from "@/lib/sort";
import { href } from "@/lib/url";
import { DefaultCheckForm } from "./default-check-form";

const COLS = "px-4 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_1.25rem] md:items-center";
const NEW = "new";
const HEADS = [["check", "Check"], ["stage", "Stage"], ["how", "How it is answered"], ["fails", "If it fails"]] as const;
const BY: SortBy<DefaultCheck> = {
  check: { of: (c) => c.label, first: "asc" }, stage: { of: (c) => PRESET_STAGES.findIndex((s) => s.key === c.stages[0]), first: "asc" },
  how: { of: (c) => answerText(c.check), first: "asc" }, fails: { of: (c) => failText(c.check) || null, first: "asc" },
};

/** The default checks as rows that open in their place, one at a time. Search, stage and the open check are kept in the address. */
export function DefaultCheckList({ checks, save, remove }: { checks: DefaultCheck[]; save: FormAction; remove: FormAction }) {
  const path = usePathname(), params = useSearchParams(), raw = params.get("stage"), stage = isPresetStage(raw) ? raw : undefined, open = params.get("check");
  const address = params.get("q") ?? "";
  const [q, setQ] = useState(address), [seen, setSeen] = useState(address), [changed, setChanged] = useState(false), [blocked, setBlocked] = useState(false), [sort, setSort] = useState<SortState | null>(null);
  if (seen !== address) { setSeen(address); setQ(address); } // a link or Back changed it, not the box below
  const go = (p: Record<string, string | undefined>) => window.history.replaceState(null, "", href(path, { q: q || undefined, stage, check: open ?? undefined, ...p }));
  useEffect(() => {
    if (q === address) return;
    const t = window.setTimeout(() => { const p = new URLSearchParams(window.location.search); if (q) p.set("q", q); else p.delete("q"); window.history.replaceState(null, "", p.size ? `${path}?${p}` : path); }, 300);
    return () => window.clearTimeout(t);
  }, [q, address, path]);

  const close = () => { setChanged(false); setBlocked(false); go({ check: undefined }); };
  const show = (key: string) => { if (changed) return setBlocked(true); go({ check: key === open ? undefined : key }); };
  const found = offerChecks(checks, q, [], []).filter((c) => !stage || c.stages.includes(stage)), shown = sort ? sortRows(found, BY[sort.key].of, sort.dir) : found;
  const rows = [...shown, ...checks.filter((c) => c.id === open && !shown.includes(c))]; // an open check stays while the list is narrowed
  const form = (c: DefaultCheck | null) => <DefaultCheckForm check={c} stage={stage} back={href(path, { q: q || undefined, stage })} save={save} remove={remove} onClose={close} onChange={() => { setChanged(true); setBlocked(false); }} blocked={blocked} />;
  const chips = [{ key: undefined, label: "All", n: checks.length }, ...PRESET_STAGES.map((s) => ({ key: s.key, label: s.label, n: checks.filter((c) => c.stages.includes(s.key)).length }))];
  return (
    <>
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-[22px] font-semibold leading-tight lg:text-[28px]">Default checks</h1>
          <p className="text-[15px] text-ink-2">Ready to pick by name when you add a check to a preset.</p>
        </div>
        {open !== NEW && <ActionButton level={open ? "soft" : "main"} className="flex-none" onClick={() => show(NEW)}><Plus size={18} aria-hidden />Default check</ActionButton>}
      </header>

      {open === NEW && <section aria-label="New default check" className="rounded-[10px] border border-primary bg-surface"><h2 className="px-4 pt-5 text-lg font-semibold md:px-6 lg:text-[19px]">New default check</h2>{form(null)}</section>}

      <div className="flex flex-col gap-3 2xl:flex-row 2xl:items-center 2xl:gap-4">
        <div role="search" className="flex min-h-12 w-full items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-3.5 focus-within:outline-2 focus-within:outline-focus lg:max-w-md">
          <Search size={18} aria-hidden className="flex-none text-ink-3" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search checks" placeholder="Search checks" autoComplete="off" className="h-11 w-full min-w-0 bg-transparent text-base placeholder:text-ink-3 outline-none!" />
        </div>
        <div role="group" aria-label="When it is done" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
          {chips.map((s) => (
            <button key={s.label} type="button" aria-pressed={stage === s.key} onClick={() => go({ stage: s.key })}
              className={cn("inline-flex min-h-11 flex-none cursor-pointer items-center gap-1.5 rounded-full border px-4 text-[15px] font-semibold transition-colors duration-150 motion-reduce:transition-none", stage === s.key ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface hover:bg-primary-soft")}>
              {s.label} <span className="font-normal">{s.n}</span>
            </button>
          ))}
        </div>
      </div>
      <p aria-live="polite" className="sr-only">{shown.length} check{shown.length === 1 ? "" : "s"}</p>

      {rows.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-surface p-5"><p className="text-[15px]">{checks.length ? "No check matches." : "No default checks yet."}</p>{checks.length > 0 && <ActionButton level="soft" onClick={() => { setQ(""); go({ q: undefined, stage: undefined }); }}>Show all checks</ActionButton>}</div>
      ) : (
        <div className="overflow-hidden rounded-[10px] border border-line bg-surface">
          <div role="group" aria-label="Sort by" className={cn("hidden gap-x-5 border-b border-line bg-surface-sunken text-sm font-semibold text-ink-2 md:grid", COLS)}>
            {HEADS.map(([key, label]) => {
              const Arrow = sort?.dir === "desc" ? ArrowDown : ArrowUp;
              return <button key={key} type="button" aria-pressed={sort?.key === key} onClick={() => setSort(nextSort(sort, key, BY))} className="group flex min-h-10 cursor-pointer items-center gap-1.5 text-left hover:text-ink">{label}{sort?.key === key ? <><Arrow size={14} aria-hidden /><span className="sr-only">{sort.dir === "asc" ? ", first to last" : ", last to first"}</span></> : <ArrowUp size={14} aria-hidden className="opacity-0 transition-opacity duration-150 group-hover:opacity-50 motion-reduce:transition-none" />}</button>;
            })}
          </div>
          <ul className="divide-y divide-line">
            {rows.map((c) => {
              const on = c.id === open, sub = on ? "text-on-primary/85" : "text-ink-2";
              return (
                <li key={c.id}>
                  <button type="button" aria-expanded={on} onClick={() => show(c.id)} className={cn("grid min-h-14 w-full cursor-pointer gap-x-5 gap-y-1.5 py-3 text-left text-[15px] -outline-offset-2 transition-colors duration-150 motion-reduce:transition-none max-md:relative max-md:pr-12", COLS, on ? "bg-primary text-on-primary" : "hover:bg-primary-soft/50")}>
                    <span className="text-base font-semibold [overflow-wrap:anywhere]">{c.label}</span>
                    <span className="flex flex-wrap gap-1.5">{c.stages.map((s) => <StageTag key={s} stage={s} />)}</span>
                    <span className="min-w-0">{answerText(c.check)}{c.check.tool && <span className={cn("block text-sm", sub)}>{c.check.tool}</span>}</span>
                    <span className={cn("min-w-0", !failText(c.check) && sub)}><span className={cn("md:hidden", sub)}>If it fails: </span>{failText(c.check) || "On the report only"}</span>
                    <ChevronDown size={20} aria-hidden className={cn("transition-transform duration-150 motion-reduce:transition-none max-md:absolute max-md:right-4 max-md:top-4", on ? "rotate-180" : "text-ink-3")} />
                  </button>
                  {on && form(c)}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
