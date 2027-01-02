"use client";

import type { RegrindRules, useBopRecovery } from "@/components/bop-recovery";
import { bopsInside, goodField, STUCK_PARTS, stuckField, wrongGood } from "@/lib/bop-recovery";
import { cn } from "@/components/ui/cn";
import { nf, StepTitle, Stepper } from "./pieces";

// Step 3 of First QC and Final QC: what comes out of the parts before they are reground. Same rules and fields as BopRecovery (PDI).

const count = (x: number, what: string) => `${nf(x)} ${what}${x === 1 ? "" : "s"}`;
const round = (x: number) => Math.round(x * 1000) / 1000;

/** What still has to be counted or put right before saving, or null. */
export function bopProblem(rules: RegrindRules, s: ReturnType<typeof useBopRecovery>): string | null {
  if (s.parts <= 0 || rules.why) return null;
  for (const b of s.bops) {
    if ((s.good[b.itemId] ?? "") === "") return "Count the BOPs taken out (0 if none).";
    const wrong = wrongGood(b, s.parts, Number(s.good[b.itemId]), Number(s.stuck[b.itemId] || 0));
    if (wrong) return wrong;
  }
  return s.wrong;
}

const Tile = ({ label, tone, children }: { label: string; tone: string; children: React.ReactNode }) => (
  <div className={cn("min-w-0 rounded-[10px] px-4 py-3", tone)}><dt className="text-sm font-semibold">{label}</dt><dd className="text-lg font-semibold lg:text-[21px]">{children}</dd></div>
);

export function BopStep({ n, rules, state }: { n: number; rules: RegrindRules; state: ReturnType<typeof useBopRecovery> }) {
  const { parts, bops, good, setGood, stuck, setStuck, any, least, inParts, setTyped, wrong, held } = state;
  if (parts <= 0 || rules.why) return null;
  const note = rules.newItem && parts > held && <p className="text-sm text-ink-2">This plastic hasn&apos;t been reground before. Saving adds {rules.newItem} to Materials, for the admin to complete.</p>;
  if (bops.length === 0) return note ? <div className="border-t border-line px-4 py-4 md:px-6">{note}</div> : null;
  const done = bops.every((b) => (good[b.itemId] ?? "") !== ""), kept = round(bops.reduce((a, b) => a + Number(good[b.itemId] || 0), 0)), all = round(bops.reduce((a, b) => a + bopsInside(b, parts), 0));
  const lost = Math.max(0, round(all - kept));
  return (
    <section aria-label="Remove BOPs" className="flex flex-col gap-3.5 border-t border-line bg-primary-soft/30 px-4 py-5 md:px-6">
      <StepTitle n={n} note={`from ${count(parts, "part")}`}>Remove BOPs</StepTitle>
      <ul className="flex flex-col gap-2">
        {bops.map((b) => {
          const total = bopsInside(b, parts), g = good[b.itemId] ?? "", s = stuck[b.itemId] ?? "", no = Number(s || 0), step = Number.isInteger(b.perPart) ? 1 : "any";
          const bad = g === "" && s === "" ? null : wrongGood(b, parts, g === "" ? 0 : Number(g), no);
          return (
            <li key={b.itemId} className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-[10px] border border-line bg-surface px-4 py-3">
              <span className="min-w-0 flex-[1_1_12rem] self-center"><span className="block text-base font-semibold [overflow-wrap:anywhere]">{b.name}</span><span className="text-sm text-ink-2">{nf(total)} total · {nf(b.perPart)} per part</span></span>
              <span className="flex flex-col gap-1"><span className="text-sm font-medium text-ink-2">Good → RM store</span>
                <Stepper name={goodField(b.itemId)} label={`Good ${b.name}`} value={g} set={(v) => setGood({ ...good, [b.itemId]: v })} max={Math.max(0, round(total - no))} step={step} required bad={!!bad} className="bg-ok-bg text-ok-ink" /></span>
              <span className="flex flex-col gap-1"><span className="text-sm font-medium text-ink-2">Stuck in part</span>
                <Stepper name={stuckField(b.itemId)} label={`Stuck ${b.name}`} value={s} set={(v) => setStuck({ ...stuck, [b.itemId]: v })} max={Math.max(0, round(total - Number(g || 0)))} step={step} bad={!!bad} className="bg-warn-bg text-warn-ink" /></span>
              <span className="flex flex-col gap-1"><span className="text-sm font-medium text-ink-2">Damaged</span>
                <output aria-label={`Damaged ${b.name}`} className="flex h-12 min-w-20 items-center justify-center rounded-[10px] bg-danger-bg px-3 text-[19px] font-semibold text-danger-ink">{g === "" || bad ? "–" : nf(round(total - Number(g) - no))}</output></span>
              {bad && <p className="w-full text-sm text-danger-ink">{bad}</p>}
            </li>
          );
        })}
      </ul>
      {any && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[10px] border border-line bg-surface px-4 py-3">
          <span><span className="block text-base font-semibold">Parts with BOPs still in</span><span className="text-sm text-ink-2">Can&apos;t be reground → Scrap</span></span>
          <span className="ml-auto"><Stepper name={STUCK_PARTS} label="Parts with BOPs still in" value={inParts} set={setTyped} min={least} max={parts} required bad={!!wrong} /></span>
          {wrong && <p className="w-full text-sm text-danger-ink">{wrong}</p>}
        </div>
      )}
      {done && (
        <dl className="grid gap-3 sm:grid-cols-3">
          <Tile label="RM store" tone="bg-ok-bg text-ok-ink">{count(kept, "BOP")}</Tile>
          <Tile label="Regrind" tone="bg-primary-soft text-primary-ink">{count(parts - held, "part")}</Tile>
          <Tile label="Scrap" tone="bg-danger-bg text-danger-ink">{count(held, "part")} + {count(lost, "BOP")}</Tile>
        </dl>
      )}
      {note}
    </section>
  );
}
