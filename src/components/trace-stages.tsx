"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import type { StageState } from "@/lib/trace";

interface Step { name: string; short: string; doc: string; state: StageState; chip: string; here: boolean }

const Picked = createContext<{ at: number; pick: (i: number) => void }>({ at: 0, pick: () => {} });

/** Which of the 12 stages is open: the searched one to begin with. The strip and the panel under it share it. */
export function StagePick({ start, children }: { start: number; children: React.ReactNode }) {
  const [at, pick] = useState(start);
  return <Picked value={{ at, pick }}>{children}</Picked>;
}

/** The stages side by side: how far it got, the document of each, and a click (or the arrow keys) opens one. */
export function StageStrip({ stages }: { stages: Step[] }) {
  const { at, pick } = useContext(Picked);
  const box = useRef<HTMLDivElement>(null);
  // On a narrow screen the strip scrolls sideways: bring the open stage into it, without moving the page.
  useEffect(() => {
    const el = box.current, tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (el && tab) el.scrollLeft = tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2;
  }, [at]);
  function onKey(e: React.KeyboardEvent) {
    const to = { ArrowRight: Math.min(at + 1, stages.length - 1), ArrowLeft: Math.max(at - 1, 0), Home: 0, End: stages.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); pick(to);
    document.getElementById(`stage-tab-${to}`)?.focus({ preventScroll: true });
  }
  return (
    <div ref={box} className="relative overflow-x-auto p-1 print:overflow-visible">
      <div role="tablist" aria-label="Stages" onKeyDown={onKey} className="grid min-w-[1010px] grid-cols-12 gap-1 print:min-w-0">
        {stages.map((s, i) => {
          const on = i === at, done = s.state === "done", active = s.state === "active";
          return (
            <button key={s.name} id={`stage-tab-${i}`} type="button" role="tab" aria-selected={on} aria-controls={`stage-panel-${i}`} tabIndex={on ? 0 : -1} onClick={() => pick(i)} title={`${s.name}: ${s.chip} · ${s.doc}`}
              className={cn("flex min-h-[72px] min-w-0 flex-col gap-1 rounded-lg border px-2 pt-2 pb-2 text-left text-ink",
                on ? "border-ink bg-surface ring-1 ring-ink print:border-line print:ring-0" : s.here ? "border-primary/50 bg-primary-soft" : done || active ? "border-line bg-surface hover:bg-surface-sunken" : "border-dashed border-border-strong/60 bg-surface-sunken/50 hover:bg-surface-sunken")}>
              <span className={cn("block h-1.5 w-full rounded-[3px] print:[print-color-adjust:exact]", done ? "bg-ok" : active ? "bg-primary" : "bg-line")} />
              <span className="flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap">
                <span aria-hidden className={cn("size-2 flex-none rounded-full", done ? "bg-ok" : active ? "bg-primary" : "border-[1.5px] border-dashed border-border-strong")} />{s.short}
              </span>
              <span className="w-full truncate font-mono text-[11px] text-ink-3 print:hidden">{s.doc}</span>
              {s.here && <span className="text-[10px] font-bold text-primary-ink">SEARCHED</span>}
              <span className="sr-only">{s.chip}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The open stage, with the ones before and after it a click away. Paper gets all of them. */
export function StagePanels({ names, children }: { names: string[]; children: React.ReactNode[] }) {
  const { at, pick } = useContext(Picked);
  const last = names.length - 1;
  return (
    <section aria-label="Stage detail" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2.5 print:hidden">
        <Button variant="secondary" size="sm" disabled={at === 0} onClick={() => pick(at - 1)}>← {at > 0 ? names[at - 1] : "Start"}</Button>
        <span className="order-last w-full text-center text-[13px] text-ink-3 sm:order-none sm:w-auto">Stage {at + 1} of {names.length} · pick any step above</span>
        <Button variant="secondary" size="sm" disabled={at === last} onClick={() => pick(at + 1)} className="ml-auto">{at < last ? names[at + 1] : "End"} →</Button>
      </div>
      {children.map((c, i) => <div key={names[i]} id={`stage-panel-${i}`} role="tabpanel" aria-labelledby={`stage-tab-${i}`} className={i === at ? "" : "hidden print:block"}>{c}</div>)}
    </section>
  );
}
