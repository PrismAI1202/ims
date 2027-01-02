"use client";

import { useState } from "react";
import { BopRecovery, useBopRecovery, type RegrindRules } from "@/components/bop-recovery";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { holdPartText, holdText, PresetFields, PresetNote, presetProblem, PresetRows, usePresetAnswers, type FormPreset } from "@/components/qc/preset-checks";
import { CheckRows, FailedSplit, FigureRow, num } from "@/components/parts-check";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";
import { pdiSampleSize, spreadSample } from "@/lib/pdi-sample";

// PDI, as plants do it: the lot is packed, QA opens a sample of its boxes, and what the sample shows decides for the whole lot. Passing
// releases every box; a bad sample holds the lot. A sampled box can still fail whole, or be opened so some of its parts fail.

const n = (x: number) => x.toLocaleString("en-IN");

export interface SampleBox { code: string; qty: number; bin: string }
const CHOICES = [["PASS", "OK"], ["REGRIND", "Fails: regrind"], ["SCRAP", "Fails: scrap"], ["OPEN", "Some parts bad"]] as const;
type Choice = (typeof CHOICES)[number][0];

export function PdiSample({ action, hold, lotNumber, qty, boxes, rules, preset = null }: {
  action: FormAction; hold: FormAction; lotNumber: string; qty: number; boxes: SampleBox[];
  /** Whether they can be reground, and what comes out of them first. */ rules: RegrindRules;
  /** The part's QC preset for PDI, if it has one. */ preset?: FormPreset | null;
}) {
  const own = usePresetAnswers(preset?.checks ?? []), missing = preset ? presetProblem(preset.checks, own) : null, held = own.holds.length > 0;
  const suggested = pdiSampleSize(boxes.length);
  const [sample, setSample] = useState<string[]>(() => spreadSample(boxes.map((b) => b.code), suggested));
  const [choice, setChoice] = useState<Record<string, Choice>>({});
  const [v, setV] = useState({ regrind: "", scrap: "" });
  const [deviated, setDeviated] = useState("");
  const [all, setAll] = useState(false);
  const inSample = new Set(sample);
  const of = (to: Choice) => boxes.filter((b) => inSample.has(b.code) && choice[b.code] === to);
  const boxed = boxes.reduce((a, b) => a + b.qty, 0), opened = of("OPEN").reduce((a, b) => a + b.qty, 0);
  const loose = qty - boxed;
  const failBoxes = [...of("REGRIND"), ...of("SCRAP")];
  const inFailedBoxes = failBoxes.reduce((a, b) => a + b.qty, 0), fail = inFailedBoxes + num(v.regrind) + num(v.scrap);
  const partHeld = own.holdsPart.length > 0 && fail + num(deviated) === 0;
  const bop = useBopRecovery(rules, of("REGRIND").reduce((a, b) => a + b.qty, 0) + num(v.regrind));
  const tooMany = num(v.regrind) + num(v.scrap) > loose + opened;
  const released = boxes.length - failBoxes.length - of("OPEN").length;
  const toggle = (code: string) => setSample(inSample.has(code) ? sample.filter((c) => c !== code) : [...sample, code]);
  const shown = all || boxes.length <= 12 ? boxes : boxes.filter((b) => inSample.has(b.code));
  const options = CHOICES.filter(([c]) => c !== "REGRIND" || !rules.why);

  return (
    <Form action={action} intents={{ hold }} className="space-y-4">
      <input type="hidden" name="lot" value={lotNumber} />
      <PresetFields preset={preset} />
      {sample.map((c) => <input key={c} type="hidden" name="sample" value={c} />)}

      {boxes.length > 0 ? (
        <section className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">Sample: {n(sample.length)} of {n(boxes.length)} boxes</h3>
            <span className="text-xs text-ink-3">
              Suggested {n(suggested)} (√{n(boxes.length)} + 1), spread through the lot. Tick the boxes you opened.
              {sample.length !== suggested && <> <button type="button" onClick={() => setSample(spreadSample(boxes.map((b) => b.code), suggested))} className="font-semibold text-accent underline">Use the suggestion</button></>}
            </span>
          </div>
          <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-xl border border-border">
            {shown.map((b) => {
              const on = inSample.has(b.code);
              return (
                <li key={b.code} className={cn("grid grid-cols-[1.5rem_minmax(0,1fr)_5.5rem_10rem] items-center gap-2 px-3 py-1.5 text-sm", on && "bg-primary-soft/40")}>
                  <input type="checkbox" checked={on} onChange={() => toggle(b.code)} aria-label={`Box ${b.code} is in the sample`} className="size-4 accent-[var(--color-accent)]" />
                  <span className="flex min-w-0 flex-col"><span className="truncate font-mono font-semibold">{b.code}</span><span className="text-xs text-ink-3">{b.bin}</span></span>
                  <span className="text-right font-mono">{n(b.qty)} parts</span>
                  {on ? (
                    <select name={`box_${b.code}`} aria-label={`What QA found in box ${b.code}`} value={choice[b.code] ?? "PASS"} onChange={(e) => setChoice({ ...choice, [b.code]: e.target.value as Choice })} className={cn(inputCls, "mt-0 min-h-10 py-1.5 text-sm")}>
                      {options.map(([c, t]) => <option key={c} value={c}>{t}</option>)}
                    </select>
                  ) : <span className="text-xs text-ink-3">Not opened</span>}
                </li>
              );
            })}
          </ul>
          {boxes.length > 12 && (
            <button type="button" onClick={() => setAll(!all)} className="text-[13px] font-semibold text-accent underline">
              {all ? "Show only the sample" : `Show all ${n(boxes.length)} boxes to change the sample`}
            </button>
          )}
          <p className="text-xs text-ink-3">&ldquo;Some parts bad&rdquo; opens the box: its parts become loose, you enter the failed ones below, and the rest must be packed again.</p>
        </section>
      ) : (
        <p className="rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn-ink">Nothing of this lot is packed yet. PDI samples packed boxes, so pack it first, or check the loose parts below.</p>
      )}

      {preset && (
        <section aria-label="Checks" className="space-y-2.5">
          <h3 className="text-sm font-semibold">Checks <span className="font-normal text-ink-2">{own.answered}/{preset.checks.length}</span></h3>
          <PresetNote preset={preset} />
          <PresetRows checks={preset.checks} state={own} />
          {(missing || own.bad.length > 0) && <p aria-live="polite" className={cn("text-[15px] font-semibold", !missing && "text-danger-ink")}>{missing ?? (held ? `${holdText(own.holds)} Hold the lot.` : partHeld ? `${holdPartText(own.holdsPart)} Say which boxes or parts fail, or hold the lot.` : `Not OK: ${own.reason}.`)}</p>}
        </section>
      )}

      <CheckRows total={qty} failed={fail} deviated={deviated} setDeviated={setDeviated}>
        {(loose > 0 || opened > 0) ? (
          <>
            <FailedSplit split={v} setSplit={setV} max={loose + opened} rules={rules}>
              {inFailedBoxes > 0 && <FigureRow under label="In failed boxes" value={inFailedBoxes} />}
              <p className="text-xs text-ink-3">Of the {n(loose + opened)} loose parts{opened ? `, ${n(opened)} of them from opened boxes` : ""}:</p>
            </FailedSplit>
            {tooMany && <p className="text-sm text-danger-ink">That is more than the {n(loose + opened)} loose parts.</p>}
          </>
        ) : <p className="text-xs text-ink-3">Every part is in a box. Say above which boxes fail, or open one to enter its bad parts.</p>}
      </CheckRows>

      <BopRecovery rules={rules} state={bop} />

      <label className="block text-[13px]">What QA found <span className="text-ink-3">({fail > 0 ? "needed for failed parts" : "needed to hold the lot"})</span>
        <input name="reason" maxLength={200} required={fail > 0} placeholder="e.g. scratches on the face, wrong label" className={inputCls} />
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button className={btnCls} disabled={!!missing || held || partHeld || tooMany || num(deviated) + fail > qty || (boxes.length > 0 && sample.length === 0)}>
          {boxes.length > 0 ? `Pass the lot: release ${n(released)} box${released === 1 ? "" : "es"}` : "Pass the lot"}
        </button>
        <button name="intent" value="hold" className={btnSecondaryCls}>Hold the lot</button>
      </div>
      <p className="text-sm text-ink-2">
        Passing releases every box of {lotNumber}, sampled or not{loose > 0 ? `, and its ${n(loose)} loose parts (pack them before loading)` : ""}.
        {fail > 0 && <> {n(fail)} parts fail{failBoxes.length ? `, ${failBoxes.length} whole box${failBoxes.length === 1 ? "" : "es"}` : ""}.</>}
        {" "}Holding stops the whole lot until QA checks it again.
      </p>
    </Form>
  );
}
