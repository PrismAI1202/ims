"use client";

import { useState } from "react";
import { inputCls } from "@/components/flash";
import { ALL_OUT, bopsInside, goodField, wrongGood, type BopInPart } from "@/lib/bop-recovery";

// Parts with inserts or screws in them can be reground once those are out. Shown under the failed parts at every check, as soon as some of
// them go to regrind: how many of each came out good (the store counts and keeps those), and a tick that all of them are out.

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

export interface RegrindRules {
  /** Why these parts can't be reground at all. */ why?: string;
  /** What has to come out first. */ bops?: BopInPart[];
  /** The regrind item saving adds to Materials, when this blend has none yet. */ newItem?: string;
}

/** "Regrind", or what it takes for parts with bought-out parts in them. */
export const regrindLabel = (r: RegrindRules) => (r.bops?.length ? "Extract BOPs, then regrind" : "Regrind");

export function BopRecovery({ rules, parts }: { rules: RegrindRules; parts: number }) {
  const [good, setGood] = useState<Record<string, string>>({});
  const bops = rules.bops ?? [];
  if (parts <= 0 || rules.why) return null;
  return (
    <>
      {bops.length > 0 && (
        <fieldset className="max-w-2xl space-y-3 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Take these out of the {n(parts)} part{parts === 1 ? "" : "s"} first</legend>
          {bops.map((b) => {
            const total = bopsInside(b, parts), typed = good[b.itemId] ?? "", value = typed === "" ? undefined : Number(typed), wrong = typed === "" ? null : wrongGood(b, parts, value);
            return (
              <div key={b.itemId} className="grid items-end gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,1fr)_9rem_7rem]">
                <div className="min-w-0 text-sm sm:pb-2">
                  <span className="block font-semibold [overflow-wrap:anywhere]">{b.name}</span>
                  <span className="text-ink-3">{b.code}: {n(total)} in these parts, {n(b.perPart)} in each</span>
                </div>
                <label className="block text-[13px]">Came out good
                  <input name={goodField(b.itemId)} type="number" min="0" max={total} step={Number.isInteger(b.perPart) ? 1 : "any"} inputMode="numeric" required value={typed} aria-invalid={!!wrong || undefined}
                    onChange={(e) => setGood({ ...good, [b.itemId]: e.target.value })} className={inputCls} />
                </label>
                <div className="text-[13px]">Scrapped
                  <output className="mt-1 flex min-h-12 items-center md:min-h-10 rounded-xl bg-surface-sunken px-3.5 font-mono text-base font-semibold">{value === undefined || wrong ? "–" : n(Math.round((total - value) * 1000) / 1000)}</output>
                </div>
                {wrong && <p className="text-sm text-danger-ink sm:col-span-3">{wrong}</p>}
              </div>
            );
          })}
          <label className="flex items-start gap-2.5 text-sm font-semibold">
            <input type="checkbox" name={ALL_OUT} value="1" required className="mt-0.5 size-4 flex-none accent-[var(--color-accent)]" />
            All of them are out of the parts. Nothing but plastic goes to the grinder.
          </label>
          <p className="text-xs text-ink-3">The good ones go to staging, for the store to count and put away.</p>
        </fieldset>
      )}
      {rules.newItem && <p className="text-xs text-ink-3">This plastic hasn&apos;t been reground before. Saving adds {rules.newItem} to Materials, for the admin to complete.</p>}
    </>
  );
}
