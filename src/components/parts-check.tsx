"use client";

import { regrindLabel, type RegrindRules } from "@/components/bop-recovery";
import { inputCls } from "@/components/flash";
import { cn } from "@/components/ui/cn";

// The rows of PDI: good parts, parts accepted with deviation, failed parts, and under those how many go to regrind and how many to scrap. QA
// types the exceptions; the good parts are what is left, so the rows always add up. First QC and Final QC have their own form (components/qc/).

const n = (x: number) => x.toLocaleString("en-IN");
/** What is typed, as a whole number of parts; the server refuses anything else. */
export const num = (v: string) => Math.max(0, Number(v) || 0);

const ROW = "grid grid-cols-[8.5rem_minmax(0,10rem)] items-center gap-2 sm:grid-cols-[14rem_10rem]";
const UNDER = "grid grid-cols-[7.5rem_minmax(0,10rem)] items-center gap-2 sm:grid-cols-[13rem_10rem]"; // ROW, less the indent of FailedSplit

/** A row with a figure that is worked out. `under`: one of the rows below "Failed parts". */
export const FigureRow = ({ label, value, bad, under }: { label: string; value: number; bad?: boolean; under?: boolean }) => (
  <div className={under ? UNDER : ROW}>
    <span className="text-sm font-semibold">{label}</span>
    <output aria-label={label} className={cn("flex min-h-12 items-center rounded-xl bg-surface-sunken px-3.5 font-mono text-base font-semibold md:min-h-10", bad && "text-danger-ink")}>{n(value)}</output>
  </div>
);

export interface Split { regrind: string; scrap: string }
const KINDS = ["regrind", "scrap"] as const;

/** Good, accepted with deviation and failed. `children` are the rows that split the failed parts. */
export function CheckRows({ total, failed, deviated, setDeviated, children }: { total: number; failed: number; deviated: string; setDeviated: (v: string) => void; children: React.ReactNode }) {
  const dev = num(deviated), over = dev + failed > total;
  return (
    <div className="space-y-2">
      <FigureRow label="Good parts" value={Math.max(0, total - dev - failed)} />
      <label className={ROW}>
        <span className="text-sm font-semibold">Accepted with deviation</span>
        <input name="deviated" type="number" min="0" max={total} step="1" inputMode="numeric" placeholder="0" value={deviated} onChange={(e) => setDeviated(e.target.value)} aria-invalid={over || undefined} className={cn(inputCls, "mt-0")} />
      </label>
      {dev > 0 && (
        <label className="block pb-2 text-[13px]">What is off about them
          <input name="deviationNote" required minLength={3} maxLength={200} placeholder="e.g. slight shade difference, customer agreed" className={inputCls} />
        </label>
      )}
      <FigureRow label="Failed parts" value={failed} bad={failed > 0} />
      {children}
      {over && <p className="text-sm text-danger-ink">That is more than the {n(total)} parts being checked.</p>}
    </div>
  );
}

/** The rows under "Failed parts": how many go to regrind and how many to scrap. `children` come first. */
export function FailedSplit({ split, setSplit, max, rules, children }: { split: Split; setSplit: (s: Split) => void; max: number; rules: RegrindRules; children?: React.ReactNode }) {
  return (
    <div className="space-y-2 border-l-2 border-border pl-[14px]">
      {children}
      {KINDS.map((k) => (
        <label key={k} className={UNDER}>
          <span className="text-sm font-semibold">{k === "regrind" ? regrindLabel(rules) : "Scrap"}</span>
          <input name={`${k}Loose`} type="number" min="0" max={max} step="1" inputMode="numeric" placeholder="0" disabled={k === "regrind" && !!rules.why} value={split[k]}
            onChange={(e) => setSplit({ ...split, [k]: e.target.value })} className={cn(inputCls, "mt-0 disabled:opacity-50")} />
        </label>
      ))}
      {rules.why && <p className="text-xs text-ink-3">{rules.why}</p>}
    </div>
  );
}
