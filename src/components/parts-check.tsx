"use client";

import { useState } from "react";
import { BopRecovery, regrindLabel, useBopRecovery, type RegrindRules } from "@/components/bop-recovery";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";

// Failed parts at First QC, Final QC and PDI, and the press rejects: how many go to regrind and how many to scrap. Straight off the press
// and after assembly parts aren't boxed, so they are counted as parts. PDI checks packed stock: its real boxes are listed, each one passes,
// fails or is opened, and parts not in a box are entered as full boxes plus loose parts (`byBox`).

const n = (x: number) => x.toLocaleString("en-IN");
const num = (v: string) => Math.max(0, Number(v) || 0);
const KINDS = ["regrind", "scrap"] as const;
type Kind = (typeof KINDS)[number];

export interface BoxSize { qty: number; from: "item" | "packed" }
export interface PackedBox { code: string; qty: number; bin: string }

const none = { regrindBoxes: "", regrindLoose: "", scrapBoxes: "", scrapLoose: "" };

/** The split as typed, and what it adds up to. */
function useSplit(size: BoxSize | null) {
  const [per, setPer] = useState(size ? String(size.qty) : "");
  const [v, setV] = useState(none);
  const perBox = Math.floor(num(per));
  const total = (k: Kind) => num(v[`${k}Boxes`]) * perBox + num(v[`${k}Loose`]);
  return { per, setPer, perBox, v, setV, regrind: total("regrind"), scrap: total("scrap") };
}

/** Regrind and scrap rows, each as boxes x parts per box + loose parts. `loose` hides the boxes, where real ones are listed. */
function SplitFields({ split, size, max, rules, loose = false, partsLabel = "Loose parts" }: {
  split: ReturnType<typeof useSplit>; size: BoxSize | null; max: number; rules: RegrindRules; loose?: boolean; partsLabel?: string;
}) {
  const { per, setPer, perBox, v, setV } = split;
  const set = (k: keyof typeof none) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const wide = !!rules.bops?.length; // the longer name of regrind needs the room
  const cols = loose ? (wide ? "grid-cols-[7.5rem_minmax(0,10rem)] sm:grid-cols-[13rem_10rem]" : "grid-cols-[5rem_minmax(0,10rem)]")
    : wide ? "grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)_4rem] sm:grid-cols-[13rem_9rem_9rem_6rem]" : "grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)_5rem] sm:grid-cols-[5rem_9rem_9rem_6rem]";
  return (
    <div className="space-y-3">
      {!loose && (
        <label className="block max-w-xs text-[13px]">Parts per box
          <input name="boxSize" type="number" min="1" step="1" value={per} onChange={(e) => setPer(e.target.value)} className={inputCls} />
          <span className="mt-1 block text-xs text-ink-3">
            {size ? `${size.from === "item" ? "From the item's pack size" : "As this part was last packed"}. Change it if this box differs.` : "This part hasn't been packed before. Enter the box size, or use loose parts."}
          </span>
        </label>
      )}
      <div className="space-y-2">
        <div className={cn("grid items-end gap-2 text-xs text-ink-3", cols)} aria-hidden>
          <span />{!loose && <span>Full boxes</span>}<span>{partsLabel}</span>{!loose && <span className="text-right">Parts</span>}
        </div>
        {KINDS.map((k) => {
          const off = k === "regrind" && !!rules.why;
          return (
            <div key={k} className={cn("grid items-center gap-2", cols)}>
              <span className="text-sm font-semibold">{k === "regrind" ? regrindLabel(rules) : "Scrap"}</span>
              {!loose && <input name={`${k}Boxes`} type="number" min="0" step="1" inputMode="numeric" placeholder="0" disabled={off || perBox < 1} value={v[`${k}Boxes`]} onChange={set(`${k}Boxes`)} aria-label={`Full boxes to ${k}`} className={cn(inputCls, "disabled:opacity-50")} />}
              <input name={`${k}Loose`} type="number" min="0" max={max} step="1" inputMode="numeric" placeholder="0" disabled={off} value={v[`${k}Loose`]} onChange={set(`${k}Loose`)} aria-label={`Loose parts to ${k}`} className={cn(inputCls, "disabled:opacity-50")} />
              {!loose && <output className="text-right font-mono text-sm font-semibold">{n(split[k])}</output>}
            </div>
          );
        })}
        {rules.why && <p className="text-xs text-ink-3">{rules.why}</p>}
      </div>
    </div>
  );
}

const BOX_CHOICES = [["PASS", "Passes"], ["REGRIND", "Fails: regrind"], ["SCRAP", "Fails: scrap"], ["OPEN", "Open it"]] as const;
type BoxChoice = (typeof BOX_CHOICES)[number][0];

/** The boxes a lot is packed in, each with what happens to it. */
function PackedBoxes({ boxes, choice, setChoice, rules }: {
  boxes: PackedBox[]; choice: Record<string, BoxChoice>; setChoice: (c: Record<string, BoxChoice>) => void; rules: RegrindRules;
}) {
  const options = BOX_CHOICES.filter(([v]) => v !== "REGRIND" || !rules.why);
  const pick = (label: string, value: string, onChange: (v: BoxChoice) => void, name?: string) => (
    <select name={name} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as BoxChoice)} className={cn(inputCls, "mt-0 min-h-10 py-1.5 text-sm")}>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Packed boxes</h3>
        {boxes.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-ink-3">Set all to</span>
            {options.filter(([v]) => v !== "OPEN").map(([v, t]) => (
              <button key={v} type="button" onClick={() => setChoice(Object.fromEntries(boxes.map((b) => [b.code, v])))} className="rounded-lg border border-border px-2.5 py-1.5 font-semibold hover:bg-surface-sunken">{t}</button>
            ))}
          </div>
        )}
      </div>
      <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-xl border border-border">
        {boxes.map((b) => (
          <li key={b.code} className="grid grid-cols-[minmax(0,1fr)_5.5rem_9.5rem] items-center gap-2 px-3 py-1.5 text-sm">
            <span className="flex min-w-0 flex-col"><span className="truncate font-mono font-semibold">{b.code}</span><span className="text-xs text-ink-3">{b.bin}</span></span>
            <span className="text-right font-mono">{n(b.qty)} parts</span>
            {pick(`Box ${b.code}`, choice[b.code] ?? "PASS", (v) => setChoice({ ...choice, [b.code]: v }), `box_${b.code}`)}
          </li>
        ))}
      </ul>
      <p className="text-xs text-ink-3">If only some parts in a box are bad, open it. Its parts become loose, so you can enter the bad ones below; the rest must be packed again.</p>
    </div>
  );
}

const Total = ({ label, value, bad }: { label: string; value: number; bad?: boolean }) => (
  <div className="text-[13px]">{label}
    <output className={cn("mt-1 flex min-h-12 min-w-32 items-center rounded-xl bg-surface-sunken px-3.5 font-mono text-base font-semibold", bad && "text-danger-ink")}>{n(value)}</output>
  </div>
);

/**
 * The form of First QC, Final QC and PDI. What isn't entered as failed passes, and the line by the button says what saving will do.
 * `partial` lets the inspector check part of a lot now (after assembly).
 */
export function PartsCheck({ action, lotNumber, qty, partial = false, rules, passTo, size, boxes = [], byBox = false, from }: {
  action: FormAction; lotNumber: string; qty: number; partial?: boolean;
  /** Where the check was opened from (Stores staging): the save goes back there. */ from?: string;
  /** PDI: loose stock may be entered as full boxes plus loose parts. Elsewhere parts aren't boxed yet. */ byBox?: boolean;
  /** Whether they can be reground, and what comes out of them first. */ rules: RegrindRules;
  passTo: string; // "go to WIP staging for the store"
  size: BoxSize | null; boxes?: PackedBox[];
}) {
  const [checked, setChecked] = useState(String(qty));
  const [choice, setChoice] = useState<Record<string, BoxChoice>>({});
  const split = useSplit(size);
  const inBoxes = (to: BoxChoice) => boxes.filter((b) => choice[b.code] === to).reduce((a, b) => a + b.qty, 0);
  const packed = boxes.length > 0, loose = qty - boxes.reduce((a, b) => a + b.qty, 0) + inBoxes("OPEN");
  const c = partial ? num(checked) : qty;
  const partsOnly = packed || !byBox;
  const regrind = (partsOnly ? num(split.v.regrindLoose) : split.regrind) + inBoxes("REGRIND"), scrap = (partsOnly ? num(split.v.scrapLoose) : split.scrap) + inBoxes("SCRAP");
  const bop = useBopRecovery(rules, regrind);
  const f = regrind + scrap, pass = Math.max(0, c - f);
  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="lot" value={lotNumber} />
      {from && <input type="hidden" name="from" value={from} />}
      {partial && (
        <label className="block max-w-xs text-[13px]">Parts checked now
          <input name="checked" type="number" min="1" max={qty} step="1" required value={checked} onChange={(e) => setChecked(e.target.value)} className={inputCls} />
        </label>
      )}
      {packed && <PackedBoxes boxes={boxes} choice={choice} setChoice={setChoice} rules={rules} />}
      <fieldset className="space-y-2">
        <legend className="text-[17px] font-semibold">{packed ? `Failed loose parts (${n(Math.max(0, loose))} loose)` : "Failed parts"}</legend>
        <SplitFields split={split} size={size} max={packed ? Math.max(0, loose) : c} rules={rules} loose={partsOnly} partsLabel={packed ? "Loose parts" : "Parts"} />
      </fieldset>
      <BopRecovery rules={rules} state={bop} />
      <div className="flex flex-wrap gap-3"><Total label="Parts that failed" value={f} bad={f > c} /><Total label="Parts that passed" value={pass} /></div>
      {f > c && <p className="text-sm text-danger-ink">That is more than the {n(c)} parts {partial ? "you checked" : "waiting"}.</p>}
      {f > 0 && (
        <label className="block text-[13px]">What is wrong
          <input name="reason" required maxLength={200} placeholder="e.g. short shots, flash" className={inputCls} />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button className={btnCls}>Save report</button>
        <p className="text-sm text-ink-2">
          {pass > 0 && <>{n(pass)} {passTo}. </>}{regrind > bop.held && <>{n(regrind - bop.held)} go to regrind. </>}{scrap + bop.held > 0 && <>{n(scrap + bop.held)} are scrapped. </>}{partial && qty - c > 0 && <>{n(qty - c)} stay at assembly.</>}
        </p>
      </div>
    </Form>
  );
}

/** Parts rejected at the press: split between regrind and scrap. What isn't entered keeps waiting. */
export function PressSplit({ action, bookingId, qty, rules }: { action: FormAction; bookingId: string; qty: number; rules: RegrindRules }) {
  const split = useSplit(null), bop = useBopRecovery(rules, split.regrind);
  const all = (k: Kind) => split.setV({ ...none, [`${k}Loose`]: String(qty) });
  const total = split.regrind + split.scrap, small = "rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-surface-sunken disabled:opacity-50";
  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="bookingId" value={bookingId} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={small} disabled={!!rules.why} onClick={() => all("regrind")}>All {n(qty)} to regrind</button>
        <button type="button" className={small} onClick={() => all("scrap")}>All {n(qty)} to scrap</button>
      </div>
      <SplitFields split={split} size={null} max={qty} rules={rules} loose partsLabel="Parts" />
      <BopRecovery rules={rules} state={bop} />
      {total > qty && <p className="text-sm text-danger-ink">That is more than the {n(qty)} parts waiting.</p>}
      <label className="block text-[13px]">What is wrong<input name="note" maxLength={200} placeholder="e.g. short shots, flash" className={inputCls} /></label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={btnCls}>Save decision</button>
        <p className="text-sm text-ink-2">
          {split.regrind > bop.held && <>{n(split.regrind - bop.held)} go to regrind. </>}{split.scrap + bop.held > 0 && <>{n(split.scrap + bop.held)} are scrapped. </>}{total > 0 && total < qty && <>{n(qty - total)} keep waiting.</>}
        </p>
      </div>
    </Form>
  );
}
