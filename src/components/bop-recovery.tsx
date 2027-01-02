"use client";

import { useState } from "react";
import { inputCls } from "@/components/flash";
import { bopsInside, goodField, leastStuckParts, STUCK_PARTS, stuckField, wrongGood, wrongStuckParts, type BopInPart } from "@/lib/bop-recovery";

// Parts with inserts or screws in them can be reground once those are out. Shown under the failed parts at every check, as soon as some of
// them go to regrind: how many of each came out good (the store counts and keeps those), and how many couldn't come out. The parts those are
// still in are scrapped whole, so nothing but plastic goes to the grinder.

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const count = (x: number, what: string) => `${n(x)} ${what}${x === 1 ? "" : "s"}`;

export interface RegrindRules {
  /** Why these parts can't be reground at all. */ why?: string;
  /** What has to come out first. */ bops?: BopInPart[];
  /** The regrind item saving adds to Materials, when this blend has none yet. */ newItem?: string;
}

/** "Regrind", or what it takes for parts with bought-out parts in them. */
export const regrindLabel = (r: RegrindRules) => (r.bops?.length ? "Extract BOPs, then regrind" : "Regrind");

/** What is typed about the bought-out parts of `parts` parts. `held` of those parts are scrapped after all. */
export function useBopRecovery(rules: RegrindRules, parts: number) {
  const [good, setGood] = useState<Record<string, string>>({}), [stuck, setStuck] = useState<Record<string, string>>({}), [typed, setTyped] = useState<string | null>(null);
  const bops = rules.why ? [] : rules.bops ?? [], items = Object.fromEntries(bops.map((b) => [b.itemId, Number(stuck[b.itemId] || 0)]));
  const any = parts > 0 && Object.values(items).some((x) => x > 0), least = leastStuckParts(bops, items);
  const inParts = typed ?? String(least); // the fewest it can be, until QA says otherwise
  const wrong = any ? wrongStuckParts(bops, parts, { parts: Number(inParts), items }) : null;
  return { parts, bops, good, setGood, stuck, setStuck, any, least, inParts, setTyped, wrong, held: any && !wrong ? Number(inParts) : 0 };
}

export function BopRecovery({ rules, state }: { rules: RegrindRules; state: ReturnType<typeof useBopRecovery> }) {
  const { parts, bops, good, setGood, stuck, setStuck, any, least, inParts, setTyped, wrong, held } = state;
  if (parts <= 0 || rules.why) return null;
  const lost = (b: BopInPart) => bopsInside(b, parts) - Number(good[b.itemId]); // not extracted, and whatever is left: the same count as on the report
  const filled = !wrong && bops.every((b) => (good[b.itemId] ?? "") !== "" && !wrongGood(b, parts, Number(good[b.itemId]), Number(stuck[b.itemId] || 0)));
  const sum = (of: (b: BopInPart) => number) => Math.round(bops.reduce((x, b) => x + of(b), 0) * 1000) / 1000;
  const kept = sum((b) => Number(good[b.itemId])), damaged = sum(lost);
  return (
    <>
      {bops.length > 0 && (
        <fieldset className="max-w-3xl space-y-3 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Take these out of the {n(parts)} part{parts === 1 ? "" : "s"} first</legend>
          {bops.map((b) => {
            const total = bopsInside(b, parts), g = good[b.itemId] ?? "", s = stuck[b.itemId] ?? "", no = Number(s || 0);
            const bad = g === "" && s === "" ? null : wrongGood(b, parts, g === "" ? 0 : Number(g), no), step = Number.isInteger(b.perPart) ? 1 : "any";
            return (
              <div key={b.itemId} className="grid grid-cols-2 items-end gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,1fr)_8rem_8rem_6rem]">
                <div className="min-w-0 text-sm max-sm:col-span-2 sm:pb-2">
                  <span className="block font-semibold [overflow-wrap:anywhere]">{b.name}</span>
                  <span className="text-ink-3">{b.code}: {n(total)} in these parts, {n(b.perPart)} in each</span>
                </div>
                <label className="block text-[13px]">Extracted
                  <input name={goodField(b.itemId)} type="number" min="0" max={total} step={step} inputMode="numeric" required value={g} aria-invalid={!!bad || undefined}
                    onChange={(e) => setGood({ ...good, [b.itemId]: e.target.value })} className={inputCls} />
                </label>
                <label className="block text-[13px]">Not extracted
                  <input name={stuckField(b.itemId)} type="number" min="0" max={total} step={step} inputMode="numeric" placeholder="0" value={s} aria-invalid={!!bad || undefined}
                    onChange={(e) => setStuck({ ...stuck, [b.itemId]: e.target.value })} className={inputCls} />
                </label>
                <div className="text-[13px] max-sm:col-span-2">Damaged
                  <output className="mt-1 flex min-h-12 items-center rounded-xl bg-surface-sunken px-3.5 font-mono text-base font-semibold md:min-h-10">{g === "" || bad ? "–" : n(Math.round((total - Number(g)) * 1000) / 1000)}</output>
                </div>
                {bad && <p className="col-span-full text-sm text-danger-ink">{bad}</p>}
              </div>
            );
          })}
          {any && (
            <div className="space-y-1.5 rounded-[10px] bg-warn-bg px-3 py-2.5 text-warn-ink">
              <label className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold">Still have BOPs:
                <input name={STUCK_PARTS} type="number" min={least} max={parts} step="1" inputMode="numeric" required value={inParts} aria-invalid={!!wrong || undefined}
                  onChange={(e) => setTyped(e.target.value)} className={`${inputCls} mt-0! w-24! bg-surface text-ink`} />
                <span className="font-normal">(can&apos;t go into regrind)</span>
              </label>
              {wrong && <p className="text-sm text-danger-ink">{wrong}</p>}
            </div>
          )}
          {filled ? (
            <div className="space-y-1.5 border-t border-border pt-3 text-sm">
              <h4 className="font-semibold">Regrind / Scrap</h4>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
                <dt className="font-semibold">Store:</dt><dd>{count(kept, "BOP")}</dd>
                <dt className="font-semibold">Regrind:</dt><dd>{count(parts - held, "part")}</dd>
                <dt className="font-semibold">Scrap:</dt><dd>{[(held > 0 || damaged === 0) && count(held, "part"), damaged > 0 && count(damaged, "BOP")].filter(Boolean).join(" and ")}</dd>
              </dl>
            </div>
          ) : <p className="text-xs text-ink-3">The extracted ones go to staging, for the store to count and put away. Only parts with nothing left in them go to the grinder.</p>}
        </fieldset>
      )}
      {rules.newItem && parts > held && <p className="text-xs text-ink-3">This plastic hasn&apos;t been reground before. Saving adds {rules.newItem} to Materials, for the admin to complete.</p>}
    </>
  );
}
