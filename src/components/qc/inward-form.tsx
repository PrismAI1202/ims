"use client";

import { useState } from "react";
import { ExplainField } from "@/components/info-tip";
import { FileField } from "@/components/file-field";
import { btnDangerCls, btnOkCls, btnWarnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import type { FormAction } from "@/lib/action-result";
import { PresetFields, PresetNote, presetProblem, PresetRows, usePresetAnswers, type FormPreset } from "./preset-checks";
import { StepTitle } from "./pieces";

const Num = ({ name, label, value }: { name: string; label: string; value?: number }) => <label className="text-[13px]">{label}<input name={name} type="number" step="any" defaultValue={value} className={inputCls} /></label>;

/** IQC of a received lot: the checks of its QC preset, or the four test fields when it has none, the certificate, and the decision. */
export function InwardForm({ action, lotId, qty, uom, from, preset, was, hasCoa, needsCoa, canReturn }: {
  action: FormAction; lotId: string; /** What is waiting. */ qty: number; uom: string; from?: string; preset: FormPreset | null; /** What an earlier decision said, when it is being edited. */ was: { mfi?: number; moisture?: number; density?: number; tensile?: number; remarks?: string };
  hasCoa: boolean; needsCoa: boolean; /** It came on a PO, so there is a supplier to send it back to. */ canReturn: boolean;
}) {
  const own = usePresetAnswers(preset?.checks ?? []), missing = preset ? presetProblem(preset.checks, own) : null, held = own.holds.length > 0;
  const [failed, setFailed] = useState(""), part = own.holdsPart.length > 0 && !held, bad = Number(failed), left = Math.round((qty - bad) * 1000) / 1000, amount = (x: number) => `${x.toLocaleString("en-IN", { maximumFractionDigits: 3 })} ${uom}`;
  const names = own.holdsPart.map((c) => c.label).join(", ");
  const partWrong = !part ? null : !(bad > 0) ? `${names} failed. Enter how much failed, or reject the whole lot.` : left < 0 ? `Only ${amount(qty)} came in this lot.` : left === 0 ? "All of it failed. Reject the lot below." : null;
  return (
    <Form action={action} className="space-y-5">
      {from && <input type="hidden" name="from" value={from} />}
      <input type="hidden" name="lotId" value={lotId} />
      <PresetFields preset={preset} />
      <section aria-label="Checks" className="space-y-3">
        <StepTitle n={1} note={preset ? `${own.answered}/${preset.checks.length}` : undefined}>Check</StepTitle>
        {preset ? <><PresetNote preset={preset} /><PresetRows checks={preset.checks} state={own} /></> : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <ExplainField word="MFI (g/10min)"><Num name="mfi" label="MFI (g/10min)" value={was.mfi} /></ExplainField>
            <ExplainField word="Moisture %"><Num name="moisture" label="Moisture %" value={was.moisture} /></ExplainField>
            <Num name="density" label="Density (g/cm³)" value={was.density} /><Num name="tensile" label="Tensile (MPa)" value={was.tensile} />
          </div>
        )}
      </section>
      <section aria-label="Certificate" className="space-y-3">
        <StepTitle n={2} note={needsCoa ? "needed to release the lot" : "optional"}>Supplier&apos;s certificate (COA)</StepTitle>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-[13px]">{hasCoa ? "Replace the COA (optional)" : "Attach the supplier's COA"}{needsCoa && <b className="text-danger-ink"> (required to release)</b>}<FileField name="coaFile" label="COA file" /></label>
          <label className="text-[13px]">or certificate reference<input name="coaUrl" placeholder="e.g. COA-PP-H2231" className={inputCls} /></label>
        </div>
      </section>
      <section aria-label="Decide" className="space-y-3">
        <StepTitle n={3}>Decide</StepTitle>
        {part && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[10px] bg-danger-bg py-2.5 pl-4 pr-2.5">
            <label htmlFor="iqc-failed" className="min-w-0 flex-[1_1_16rem]">
              <span className="block text-base font-semibold">Quantity that failed</span>
              <span className="block text-sm text-ink-2">{canReturn ? "It goes back to the supplier." : "It is scrapped: no supplier sent it."} {!partWrong && `The other ${amount(left)} can pass.`}</span>
            </label>
            <span className="flex items-center gap-2"><input id="iqc-failed" name="failedQty" type="number" inputMode="decimal" min={0} max={qty} step={uom === "NOS" ? 1 : "any"} value={failed} onChange={(e) => setFailed(e.target.value)} className={`${inputCls} mt-0 w-32 text-right text-lg font-semibold`} /><span className="whitespace-nowrap text-[15px] text-ink-2">of {amount(qty)}</span></span>
          </div>
        )}
        <label className="block text-[13px]">Remarks <span className="text-ink-3">({preset ? "required to reject or to accept on deviation" : "required to reject, to accept on deviation, or when any test above is left empty"})</span><input name="remarks" defaultValue={was.remarks} className={inputCls} /></label>
        {(missing || held || own.bad.length > 0) && (
          <p aria-live="polite" className={`text-[15px] font-semibold ${missing ? "" : "text-danger-ink"}`}>{missing ?? partWrong ?? (held ? `${own.holds.map((c) => c.label).join(", ")} failed, and that holds the whole lot. Accept it on deviation with the reason, or reject it.` : `Not OK: ${own.reason}.`)}</p>
        )}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <button name="decision" value="APPROVED" disabled={!!missing || held || !!partWrong} className={`${btnOkCls} disabled:opacity-40`}>{part ? "Approve the rest" : "Approve"}</button>
          <button name="decision" value="DEVIATED" disabled={!!missing || !!partWrong} className={`${btnWarnCls} disabled:opacity-40`}>{part ? "Accept the rest on deviation" : "Accept on deviation"}</button>
          <button name="decision" value="REJECTED:RETURN" disabled={!canReturn || !!missing} className={`${btnDangerCls} disabled:opacity-40`}>{part ? "Reject all, return to supplier" : "Reject, return to supplier"}</button>
          <button name="decision" value="REJECTED:SCRAP" disabled={!!missing} className={`${btnDangerCls} disabled:opacity-40`}>{part ? "Reject all, scrap" : "Reject, scrap"}</button>
        </div>
      </section>
    </Form>
  );
}
