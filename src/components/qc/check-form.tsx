"use client";

import { useState } from "react";
import { actionButton } from "@/components/action-button";
import { useBopRecovery, type RegrindRules } from "@/components/bop-recovery";
import { inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { num } from "@/components/parts-check";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";
import { checksFor, DEVIATION_REASONS, FAIL_REASONS, OTHER, reasonText, type CheckStage } from "@/lib/qc-checks";
import { bopProblem, BopStep } from "./bop-step";
import { holdPartText, holdText, PresetFields, PresetNote, presetProblem, PresetRows, usePresetAnswers, type FormPreset } from "./preset-checks";
import { CheckRow, Chips, CountRow, nf, numberCls, ShareBar, StepTitle, Swatch } from "./pieces";

// The form of First QC and Final QC: 1 Count, 2 Check, and 3 Remove BOPs when some go to regrind with something in them. QA counts the
// exceptions; the good parts are what is left of those checked. What is still missing stands beside Save, which waits for it.

const COPY = {
  FIRST_QC: { good: "WIP store", left: "stay in QC for later", pass: (x: string) => `${x} go to WIP staging.`, rest: (x: string) => `${x} stay in QC.` },
  FINAL_QC: { good: "Store", left: "stay at assembly for later", pass: (x: string) => `${x} stay at assembly for the store.`, rest: (x: string) => `${x} not checked yet.` },
} as const;

const flip = (list: string[], r: string) => (list.includes(r) ? list.filter((x) => x !== r) : [...list, r]);

/** "Other" in words. */
const OtherText = ({ label, value, set }: { label: string; value: string; set: (v: string) => void }) => (
  <input aria-label={label} value={value} onChange={(e) => set(e.target.value)} maxLength={100} placeholder="Say what, in a few words" className={cn(inputCls, "mt-0")} />
);

/** What is missing or what will happen, beside Save. */
export function SaveBar({ problem, told, label = "Save" }: { problem: { text: string; bad?: boolean } | null; told: string; label?: string }) {
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-b-xl border-t border-line bg-surface px-4 py-3.5 max-md:static md:px-6">
      <p aria-live="polite" className={cn("min-w-0 flex-[1_1_16rem] text-[15px] font-semibold", problem?.bad && "text-danger-ink")}>{problem?.text ?? told}</p>
      <button disabled={!!problem} className={actionButton("main", "min-w-40 max-md:w-full")}>{label}</button>
    </div>
  );
}

export function CheckForm({ stage, action, lotNumber, qty, rules, from, preset = null }: {
  stage: CheckStage; action: FormAction; lotNumber: string; qty: number; /** Whether they can be reground, and what comes out of them first. */ rules: RegrindRules;
  /** Where the check was opened from (Stores staging, Traceability): the save goes back there. */ from?: string;
  /** The part's QC preset for this check; without one it is the standard checklist. */ preset?: FormPreset | null;
}) {
  const t = COPY[stage], standard = checksFor(stage, !!rules.bops?.length), own = usePresetAnswers(preset?.checks ?? []);
  const [typed, setTyped] = useState(String(qty)), [dev, setDev] = useState(""), [rg, setRg] = useState(""), [sc, setSc] = useState("");
  const [answers, setAnswers] = useState<Record<string, "ok" | "bad">>({});
  const [devWhy, setDevWhy] = useState<string[]>([]), [devOther, setDevOther] = useState(""), [failWhy, setFailWhy] = useState<string[]>([]), [failOther, setFailOther] = useState("");
  const total = num(typed), deviated = num(dev), regrind = num(rg), scrap = num(sc), failed = regrind + scrap, good = total - deviated - failed, left = qty - total, over = good < 0;
  const bop = useBopRecovery(rules, regrind);
  const count = preset ? preset.checks.length : standard.length, answered = preset ? own.answered : standard.filter((c) => answers[c.key]).length;
  const allOk = preset ? own.allTicked : standard.every((c) => answers[c.key] === "ok");
  const tickAll = () => (preset ? own.tickAll(!allOk) : setAnswers(allOk ? {} : Object.fromEntries(standard.map((c) => [c.key, "ok" as const]))));
  const devNote = reasonText(devWhy, devOther), reason = reasonText([...(preset ? [own.reason] : standard.filter((c) => answers[c.key] === "bad").map((c) => c.bad)), ...failWhy], failOther);
  const whole = [total, deviated, regrind, scrap].every(Number.isInteger);
  const red = (text: string) => ({ text, bad: true }), bops = bopProblem(rules, bop);
  const problem = !whole ? red("Enter whole numbers of parts.")
    : total <= 0 ? red("Enter how many parts you checked.")
    : left < 0 ? red(`Only ${nf(qty)} parts are waiting.`)
    : over ? red(`Too many. Only ${nf(total)} checked.`)
    : answered < count ? { text: preset ? presetProblem(preset.checks, own)! : "Tick or cross every check." }
    : preset && own.holds.length > 0 && good > 0 ? red(`${holdText(own.holds)} Move the ${nf(good)} good parts to deviation, regrind or scrap.`)
    : preset && own.holdsPart.length > 0 && deviated + failed === 0 ? red(`${holdPartText(own.holdsPart)} Enter how many under deviation, regrind or scrap.`)
    : deviated > 0 && (devNote.length < 3 || (devWhy.includes(OTHER) && !devOther.trim())) ? red(devWhy.includes(OTHER) ? "Say what the other deviation reason is." : "Pick a deviation reason.")
    : failed > 0 && failWhy.includes(OTHER) && !failOther.trim() ? red("Say what the other reason is.")
    : failed > 0 && reason.length < 3 ? red("Cross the failed check, or pick another reason.")
    : bops ? red(bops) : null;
  const ground = regrind - bop.held, scrapped = scrap + bop.held;
  const told = [good + deviated > 0 && t.pass(nf(good + deviated)), failed > 0 && `${nf(ground)} regrind, ${nf(scrapped)} scrap.`, left > 0 && t.rest(nf(left))].filter(Boolean).join(" ");
  return (
    <Form action={action} className="@container [&>[role=alert]]:m-4">
      <input type="hidden" name="lot" value={lotNumber} />
      <PresetFields preset={preset} />
      {from && <input type="hidden" name="from" value={from} />}
      <input type="hidden" name="deviationNote" value={deviated > 0 ? devNote : ""} />
      <input type="hidden" name="reason" value={failed > 0 ? reason : ""} />
      <div className="grid @2xl:grid-cols-2">
        <section aria-label="Count" className="flex min-w-0 flex-col gap-3 px-4 py-5 md:px-6 @2xl:border-r @2xl:border-line">
          <StepTitle n={1}>Count</StepTitle>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[10px] border border-primary/35 bg-primary-soft/40 py-2 pl-4 pr-2">
            <label htmlFor="qc-checked" className="flex flex-col"><span className="text-base font-semibold">Parts checked</span><span className={cn("text-sm", left > 0 ? "font-semibold text-warn-ink" : "text-ink-2")}>{left > 0 ? `${nf(left)} ${t.left}` : "Whole lot"}</span></label>
            <span className="ml-auto flex items-center gap-2">
              <input id="qc-checked" name="checked" type="number" inputMode="numeric" min={1} max={qty} step={1} required value={typed} onChange={(e) => setTyped(e.target.value)} aria-invalid={left < 0 || undefined} className={cn(numberCls, "w-28")} />
              <span className="whitespace-nowrap text-[15px] text-ink-2">of {nf(qty)}</span>
              <button type="button" aria-pressed={left === 0} onClick={() => setTyped(String(qty))} className={actionButton(left === 0 ? "soft" : "text", "min-h-12 md:min-h-12")}>All</button>
            </span>
          </div>
          <ShareBar total={Math.max(qty, total)} parts={[["good", Math.max(0, good)], ["deviation", deviated], ["regrind", regrind], ["scrap", scrap]]} />
          <div className={cn("flex items-center justify-between gap-3 rounded-[10px] px-4 py-2.5", over ? "bg-danger-bg text-danger-ink" : "bg-ok-bg")}>
            <span className="flex flex-wrap items-center gap-x-2.5"><Swatch of="good" /><span className="text-base font-semibold">Good</span><span className="text-sm text-ink-2">→ {t.good}</span></span>
            <output aria-label="Good" className={cn("text-2xl font-semibold", !over && "text-ok-ink")}>{nf(good)}</output>
          </div>
          <CountRow of="deviation" name="deviated" label="Deviation" to={`${t.good}, tagged`} value={dev} set={setDev} max={total} bad={over && deviated > 0} />
          <CountRow of="regrind" name="regrindLoose" label={rules.bops?.length ? "Remove BOPs" : "Regrind"} to={rules.bops?.length ? "Regrind" : undefined} value={rg} set={setRg} max={total} disabled={!!rules.why} bad={over && regrind > 0} />
          {rules.why && <p className="text-sm text-ink-2">{rules.why}</p>}
          <CountRow of="scrap" name="scrapLoose" label="Scrap" value={sc} set={setSc} max={total} bad={over && scrap > 0} />
          {deviated > 0 && (
            <div className="flex flex-col gap-2.5">
              <span className="flex items-center gap-2 text-[15px] font-semibold"><Swatch of="deviation" />Deviation reason</span>
              <Chips label="Deviation reason" options={DEVIATION_REASONS} picked={devWhy} toggle={(r) => setDevWhy(flip(devWhy, r))} />
              {devWhy.includes(OTHER) && <OtherText label="Other deviation reason" value={devOther} set={setDevOther} />}
            </div>
          )}
        </section>
        <section aria-label="Check" className="flex min-w-0 flex-col gap-2.5 px-4 py-5 @max-2xl:border-t @max-2xl:border-line md:px-6">
          <div className="flex items-center justify-between gap-3">
            <StepTitle n={2} note={`${answered}/${count}`}>Check</StepTitle>
            {(!preset || own.ticks.length > 1) && <button type="button" role="switch" aria-checked={allOk} onClick={tickAll} className="flex min-h-12 cursor-pointer items-center gap-2.5 rounded-[10px] px-1 text-[15px] font-semibold">
              All OK<span aria-hidden className={cn("flex h-8 w-14 items-center rounded-full p-0.5 transition-colors motion-reduce:transition-none", allOk ? "bg-ok-ink" : "bg-border-strong")}><span className={cn("size-7 rounded-full bg-surface shadow-sm transition-transform motion-reduce:transition-none", allOk && "translate-x-6")} /></span>
            </button>}
          </div>
          <PresetNote preset={preset} />
          {preset ? <PresetRows checks={preset.checks} state={own} /> : standard.map((c) => <CheckRow key={c.key} name={`check_${c.key}`} label={c.label} value={answers[c.key]} set={(v) => setAnswers({ ...answers, [c.key]: v })} />)}
          {failed > 0 && (
            <div className="flex flex-col gap-2.5 pt-1">
              <div className="flex flex-wrap items-center gap-2"><span className="text-[15px] font-semibold text-ink-2">Other reason:</span><Chips label="Other reason the parts failed" options={FAIL_REASONS} picked={failWhy} toggle={(r) => setFailWhy(flip(failWhy, r))} /></div>
              {failWhy.includes(OTHER) && <OtherText label="Other reason, in words" value={failOther} set={setFailOther} />}
            </div>
          )}
        </section>
      </div>
      <BopStep n={3} rules={rules} state={bop} />
      <SaveBar problem={problem} told={told} />
    </Form>
  );
}

/** Parts rejected at the press: all of them failed, so there is nothing to check, only where they go. What isn't counted keeps waiting. */
export function PressForm({ action, bookingId, qty, rules }: { action: FormAction; bookingId: string; qty: number; rules: RegrindRules }) {
  const [rg, setRg] = useState(""), [sc, setSc] = useState(""), [why, setWhy] = useState<string[]>([]), [other, setOther] = useState("");
  const regrind = num(rg), scrap = num(sc), total = regrind + scrap, left = qty - total, bop = useBopRecovery(rules, regrind), bops = bopProblem(rules, bop), all = nf(qty);
  const red = (text: string) => ({ text, bad: true });
  const problem = ![regrind, scrap].every(Number.isInteger) ? red("Enter whole numbers of parts.")
    : left < 0 ? red(`Too many. Only ${all} are waiting.`)
    : total === 0 ? { text: "Enter how many go to regrind and to scrap." }
    : why.includes(OTHER) && !other.trim() ? red("Say what the other reason is.")
    : bops ? red(bops) : null;
  const told = [`${nf(regrind - bop.held)} regrind, ${nf(scrap + bop.held)} scrap.`, left > 0 && `${nf(left)} keep waiting.`].filter(Boolean).join(" ");
  const label = rules.bops?.length ? "Remove BOPs" : "Regrind";
  return (
    <Form action={action} className="@container [&>[role=alert]]:m-4">
      <input type="hidden" name="bookingId" value={bookingId} />
      <input type="hidden" name="note" value={reasonText(why, other)} />
      <div className="grid @2xl:grid-cols-2">
        <section aria-label="Count" className="flex min-w-0 flex-col gap-3 px-4 py-5 md:px-6 @2xl:border-r @2xl:border-line">
          <StepTitle n={1} note={`${all} rejected at the press`}>Count</StepTitle>
          <ShareBar total={Math.max(qty, total)} parts={[["regrind", regrind], ["scrap", scrap]]} />
          <CountRow of="regrind" name="regrindLoose" label={label} to={rules.bops?.length ? "Regrind" : undefined} value={rg} set={setRg} max={qty} disabled={!!rules.why} bad={left < 0} />
          {rules.why && <p className="text-sm text-ink-2">{rules.why}</p>}
          <CountRow of="scrap" name="scrapLoose" label="Scrap" value={sc} set={setSc} max={qty} bad={left < 0} />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!rules.why} onClick={() => { setRg(String(qty)); setSc(""); }} className={actionButton("soft")}>All {all} to regrind</button>
            <button type="button" onClick={() => { setSc(String(qty)); setRg(""); }} className={actionButton("soft")}>All {all} to scrap</button>
          </div>
        </section>
        <section aria-label="Reason" className="flex min-w-0 flex-col gap-3 px-4 py-5 @max-2xl:border-t @max-2xl:border-line md:px-6">
          <StepTitle n={2} note="optional">What is wrong</StepTitle>
          <Chips label="What is wrong" options={[...checksFor("FIRST_QC", false).map((c) => c.bad), ...FAIL_REASONS]} picked={why} toggle={(r) => setWhy(flip(why, r))} />
          {why.includes(OTHER) && <OtherText label="Other reason, in words" value={other} set={setOther} />}
        </section>
      </div>
      <BopStep n={3} rules={rules} state={bop} />
      <SaveBar problem={problem} told={told} />
    </Form>
  );
}
