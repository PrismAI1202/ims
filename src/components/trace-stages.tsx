"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePathname, useSearchParams } from "next/navigation";
import { Circle, CircleAlert, CircleCheck, CircleDashed, CircleHelp, Contrast } from "lucide-react";
import { TraceButton } from "@/components/trace/trace-button";
import { cn } from "@/components/ui/cn";
import { groupAt, STAGE_GROUPS, stageParam, type StageState } from "@/lib/trace";

/** `alert`: done, with something in it that still needs somebody. */
export interface Step { name: string; doc: string; state: StageState; alert: boolean; here: boolean }

/** `dir`: which way the last move went, for the slide. `report`: a QA report is open in its stage (`?qa=`). */
const Picked = createContext<{ at: number; dir: -1 | 0 | 1; report: boolean; pick: (i: number) => void }>({ at: 0, dir: 0, report: false, pick: () => {} });

/** Which stage is open. The address says it (`?stage=`), so a reload, a shared link and Back all agree with the screen. */
export function StagePick({ start, children }: { start: number; children: React.ReactNode }) {
  const path = usePathname(), params = useSearchParams(), address = params.toString();
  const [dir, setDir] = useState<-1 | 0 | 1>(0);
  // The router takes the new address a moment after the click: until then the click itself says which stage is open.
  const [clicked, setClicked] = useState<number | null>(null), [seen, setSeen] = useState(address);
  if (seen !== address) { setSeen(address); setClicked(null); }
  const waiting = clicked !== null && seen === address;
  const at = waiting ? clicked : stageParam(params.get("stage")) ?? start, report = !waiting && params.has("qa");
  function pick(to: number) {
    if (to === at) return;
    setDir(to > at ? 1 : -1); setClicked(to);
    const p = new URLSearchParams(window.location.search);
    p.set("stage", String(to)); p.delete("qa"); // another stage closes an open report
    window.history.replaceState(null, "", `${path}?${p}`); // replace: Back leaves the trace, it doesn't replay twelve clicks
  }
  return <Picked value={{ at, dir, report, pick }}>{children}</Picked>;
}

/** The report while the address asks for it, else the stage itself. Paper always gets the stage. */
export function StageOrReport({ report, stage }: { report: React.ReactNode; stage: React.ReactNode }) {
  const open = useContext(Picked).report;
  return <>{open && <div className="print:hidden">{report}</div>}<div className={open ? "hidden print:block" : ""}>{stage}</div></>;
}

/** How a stage stands: an icon, the words for it, and whether the words are shown or only read out. */
function look(s: Step) {
  if (s.state === "done") return s.alert ? { Icon: CircleAlert, tone: "text-warn-ink", words: "Done, needs attention", show: false } : { Icon: CircleCheck, tone: "text-ok-ink", words: "Done", show: false };
  if (s.state === "active") return { Icon: Contrast, tone: "text-primary-ink", words: "In progress", show: true };
  if (s.state === "next") return { Icon: Circle, tone: "text-primary-ink", words: "Up next", show: true };
  return s.state === "gap" ? { Icon: CircleHelp, tone: "text-warn-ink", words: "No record", show: true } : { Icon: CircleDashed, tone: "text-ink-3", words: "Not started", show: false };
}

/**
 * The twelve stages in their four groups: how each stands and its document. A click or the arrow keys open one. Beside the details on a
 * laptop, scrolling inside itself; on a phone one group at a time, picked from the row above it.
 */
export function StageList({ stages, status }: { stages: Step[]; status: string }) {
  const { at, dir, pick } = useContext(Picked);
  const box = useRef<HTMLElement>(null), group = groupAt(at), last = stages.length - 1;
  // Bring the open stage into the list's own view, without moving the page.
  useEffect(() => {
    const el = box.current, on = el?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!el || !on || el.scrollHeight <= el.clientHeight) return;
    const top = on.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    if (top < el.scrollTop + 48) el.scrollTop = top - 56; // clear of the line that stays at the top of the list
    else if (top + on.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + on.offsetHeight - el.clientHeight + 8;
  }, [at]);
  function onKey(e: React.KeyboardEvent) {
    const to = { ArrowDown: Math.min(at + 1, last), ArrowUp: Math.max(at - 1, 0), Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    flushSync(() => pick(to)); // on a phone the stage may be in a group that shows only now
    box.current?.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ preventScroll: true });
  }
  return (
    <nav ref={box} aria-label="Stages"
      className="flex min-w-0 flex-col gap-3 print:hidden lg:relative lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:rounded-[10px] lg:bg-surface lg:p-2">
      <p className="text-sm font-semibold lg:sticky lg:-top-2 lg:z-10 lg:-mx-2 lg:-mt-2 lg:bg-surface lg:px-4 lg:pb-1.5 lg:pt-3.5">{status}</p>
      <div role="group" aria-label="Groups of stages" className="grid grid-cols-4 gap-1.5 lg:hidden">
        {STAGE_GROUPS.map((g, i) => (
          <button key={g.name} type="button" aria-pressed={i === group} onClick={() => { const here = stages.findIndex((s) => s.here); if (i !== group) pick(groupAt(here) === i ? here : g.from); }}
            className={cn("min-h-11 min-w-0 cursor-pointer truncate rounded-[10px] px-1 text-[15px] font-semibold transition-colors duration-150 motion-reduce:transition-none", i === group ? "bg-primary-soft text-primary-ink" : "bg-surface text-ink-2")}>{g.name}</button>
        ))}
      </div>
      {STAGE_GROUPS.map((g, i) => (
        <div key={g.name} role="group" aria-label={g.name} className={cn("flex-col gap-0.5", i === group ? "flex" : "hidden lg:flex")}>
          <p aria-hidden className="hidden px-2 text-sm text-ink-2 lg:block">{g.name}</p>
          {stages.slice(g.from, g.to + 1).map((s, k) => {
            const no = g.from + k, on = no === at, { Icon, tone, words, show } = look(s);
            return (
              <button key={s.name} type="button" aria-current={on ? "step" : undefined} tabIndex={on ? 0 : -1} onClick={() => pick(no)} onKeyDown={onKey}
                className={cn("flex min-h-11 w-full cursor-pointer items-start gap-2.5 rounded-[10px] px-2 py-2 text-left transition-colors duration-150 -outline-offset-2 motion-reduce:transition-none",
                  on ? "bg-primary text-on-primary outline-on-primary!" : "bg-surface text-ink hover:bg-primary-soft")}>
                <Icon size={20} aria-hidden className={cn("mt-px flex-none", !on && tone)} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="text-[15px] font-semibold">{s.name}</span>
                    <span className={show ? cn("text-sm", !on && "text-ink-2") : "sr-only"}>{words}</span>
                  </span>
                  <span className={cn("font-mono text-sm [overflow-wrap:anywhere]", !on && "text-ink-2")}>{s.doc}</span>
                  {s.here && <span className={cn("mt-1 self-start rounded-md px-1.5 text-sm font-semibold", on ? "bg-surface text-primary-ink" : "bg-primary-soft text-primary-ink")}>Searched</span>}
                </span>
              </button>
            );
          })}
        </div>
      ))}
      <span aria-live="polite" className="sr-only">{dir !== 0 && `Stage ${at + 1} of ${stages.length}, ${stages[at].name}`}</span>
    </nav>
  );
}

/** The open stage, with the ones before and after it a click away: Next stays in one place through all of them. Paper gets every stage. */
export function StagePanels({ names, children }: { names: string[]; children: React.ReactNode[] }) {
  const { at, dir, pick } = useContext(Picked);
  const last = names.length - 1;
  // Moving to the first or last stage turns the button off, which would drop the focus: the other one takes it.
  const foot = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  // A stage opens at its top, however far down the last one was read.
  useEffect(() => { body.current?.scrollTo?.({ top: 0 }); }, [at]);
  function step(to: number) {
    flushSync(() => pick(to));
    if (to === 0 || to === last) foot.current?.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
  }
  return (
    <section aria-label="Stage details" className="flex min-w-0 flex-col rounded-[10px] bg-surface lg:min-h-0 print:gap-4">
      <div ref={body} className="relative min-w-0 flex-1 overflow-x-clip p-4 lg:overflow-y-auto lg:overscroll-contain lg:p-6 print:overflow-visible print:p-0">
        {children.map((c, i) => <div key={names[i]} className={i === at ? cn(dir > 0 && "trace-from-next", dir < 0 && "trace-from-prev") : "hidden print:mt-5 print:block"}>{c}</div>)}
      </div>
      <div ref={foot} className="flex items-center justify-between gap-2 rounded-b-[10px] border-t border-line bg-surface px-1 py-1.5 lg:px-3 print:hidden">
        <TraceButton level="text" disabled={at === 0} onClick={() => step(at - 1)}>← Previous</TraceButton>
        <span className="text-sm text-ink-2">{at + 1} of {names.length}</span>
        <TraceButton level="text" disabled={at === last} onClick={() => step(at + 1)}>Next →</TraceButton>
      </div>
    </section>
  );
}
