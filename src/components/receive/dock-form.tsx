"use client";

import { useState } from "react";
import { ActionButton, actionButton } from "@/components/action-button";
import { FileField } from "@/components/file-field";
import { inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { PresetFields, PresetRows, presetProblem, usePresetAnswers } from "@/components/qc/preset-checks";
import { nf, numberCls } from "@/components/qc/pieces";
import { ScanField } from "@/components/scan-button";
import { ChoiceCards, Switch } from "@/components/setup/controls";
import { fieldLabel, SetupCard, SetupFoot } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";
import { sampleOf, type PresetCheck, type Sampling } from "@/lib/qc-presets";
import { iqcProblem, splitOf, type IqcDecision } from "@/lib/receive";

type Pick = "all" | "deviation" | "part" | "reject";
const PICKS: { key: Pick; title: string; note: string }[] = [
  { key: "all", title: "Accept", note: "All of it goes on the GRN" }, { key: "deviation", title: "Accept on deviation", note: "Not to spec, but usable" },
  { key: "part", title: "Accept a part", note: "The rest goes back" }, { key: "reject", title: "Reject", note: "All of it goes back" },
];

export interface DockLine {
  id: string; code: string; uom: string; packSize: number | null; /** Still to come on the PO. */ pending: number; /** On the supplier's challan. */ dcQty: number | null;
  preset: { id: string; name: string; version: string; sampling: Sampling } | null; checks: PresetCheck[];
  /** The supplier's COA is needed to accept it, and there is none yet. */ needsCoa: boolean; hasCoa: boolean;
  was: { counted: number | null; lotNo: string; make: string; packs: number | null; remarks: string };
}

/** IQC of one lot at the dock: what was counted, the checks set for the item in Materials, and QA's decision. */
export function DockForm({ line: l, action, last }: { line: DockLine; action: FormAction; /** The only one still to check. */ last: boolean }) {
  const [counted, setCounted] = useState(l.was.counted === null ? "" : String(l.was.counted)), [packs, setPacks] = useState(l.was.packs === null ? "" : String(l.was.packs));
  const [pick, setPick] = useState<Pick | "">(""), [restDeviates, setRestDeviates] = useState(false), [failed, setFailed] = useState(""), [remarks, setRemarks] = useState(l.was.remarks);
  const own = usePresetAnswers(l.checks), qty = Number(counted), known = counted !== "" && qty > 0, u = l.uom;
  const held = own.holds.length > 0, partHeld = own.holdsPart.length > 0;
  const decision: IqcDecision | null = pick === "" ? null : pick === "reject" ? "REJECTED" : pick === "deviation" || (pick === "part" && (restDeviates || held)) ? "DEVIATED" : "APPROVED";
  const bad = pick === "part" ? Number(failed) : 0, split = splitOf({ counted: qty || 0, decision, failed: bad });
  const why = decision === "DEVIATED" || ((pick === "part" || pick === "reject") && own.bad.length === 0);
  const wrong = decision && iqcProblem({ decision, qty, uom: u, failed: bad, checks: l.checks.filter((c) => own.ok(c) !== null).map((c) => ({ key: c.key, label: c.label, ok: own.ok(c) === true, holds: c.holds, holdsPart: c.holdsPart })) });
  const problem = !known ? "Count what came and enter it." : presetProblem(l.checks, own) ?? (!decision ? "Choose a decision." : pick === "part" && !(bad > 0) ? "Enter how much goes back." : wrong?.message ?? (why && remarks.trim().length < 3 ? "Write the reason." : null));
  const off = [known && l.dcQty !== null && qty !== l.dcQty && `${nf(Math.abs(qty - l.dcQty))} ${u} ${qty < l.dcQty ? "less" : "more"} than the challan says.`, known && qty > l.pending && `${nf(qty - l.pending)} ${u} more than the PO waits for. The store will have to say why on the GRN.`].filter(Boolean).join(" ");
  const each = known && Number(packs) > 0 ? qty / Number(packs) : null;
  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="line" value={l.id} /><input type="hidden" name="decision" value={decision ?? ""} />
      <PresetFields preset={l.preset && { ...l.preset, checks: l.checks, sample: "" }} />

      <SetupCard n={1} title="Count" note="Count or weigh what is there. Don't copy the challan.">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {([["On the PO", l.pending], ["On the challan", l.dcQty]] as const).map(([k, v]) => <div key={k} className="rounded-[10px] bg-surface-sunken px-3 py-2.5"><span className="block text-sm text-ink-2">{k}</span><span className="text-[19px] font-semibold tabular-nums">{v === null ? "—" : nf(v)}</span>{v !== null && <span className="text-sm text-ink-2"> {u}</span>}</div>)}
          <label className="col-span-2 rounded-[10px] bg-primary-soft sm:col-span-1 px-3 py-2.5"><span className="block text-sm font-semibold text-primary-ink">Counted ({u})</span>
            <input name="countedQty" type="number" inputMode="decimal" min="0" step={u === "NOS" ? 1 : "any"} required value={counted} onChange={(e) => setCounted(e.target.value)} className={cn(numberCls, "w-full text-left px-3")} /></label>
        </div>
        {off && <p role="status" className="mt-3 rounded-[10px] bg-warn-bg px-4 py-2.5 text-[15px] text-warn-ink">{off}</p>}
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <ScanField wrap={cn(fieldLabel, "gap-0.5")} label="Supplier's lot or heat number" name="supplierLotNo" className="border-border-strong md:min-h-10" required defaultValue={l.was.lotNo} title="Scan the supplier's lot" hint="The barcode on the bag, box or certificate." />
          <label className={fieldLabel}>Packs<input name="packs" type="number" inputMode="numeric" min="1" step="1" value={packs} onChange={(e) => setPacks(e.target.value)} placeholder={l.packSize && known ? String(Math.ceil(qty / l.packSize)) : undefined} className={cn(inputCls, "mt-0")} />{each !== null && <span className="text-sm font-normal text-ink-2">{nf(Math.round(each * 1000) / 1000)} {u} each</span>}</label>
          <label className={fieldLabel}><span>Make <span className="font-normal text-ink-2">(optional)</span></span><input name="make" maxLength={60} defaultValue={l.was.make} placeholder="If bought from a trader" className={cn(inputCls, "mt-0")} /></label>
        </div>
      </SetupCard>

      <SetupCard n={2} title="Check" note={l.preset ? <>{known && <b className="font-semibold text-ink">{sampleOf(l.preset.sampling, { qty, uom: u, packSize: l.packSize }).text}. </b>}Preset: {l.preset.name}</> : "No QC preset is set for this item in Materials, so these are the standard checks."}
        right={own.ticks.length > 1 && <button type="button" aria-pressed={own.allTicked} onClick={() => own.tickAll(!own.allTicked)} className={actionButton("soft")}>{own.allTicked ? "Untick all" : "Tick all"}</button>}>
        <PresetRows checks={l.checks} state={own} />
      </SetupCard>

      {(l.needsCoa || !l.hasCoa) && (
        <SetupCard n={3} title="Certificate" note={l.needsCoa ? "Needed to accept this item." : "If one came with it."}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className={fieldLabel}>COA file<FileField name="coaFile" label="COA file" /></div>
            <label className={fieldLabel}>Or its number<input name="coaUrl" placeholder="COA-PP-H2231" className={cn(inputCls, "mt-0")} /></label>
          </div>
        </SetupCard>
      )}

      <SetupCard n={l.needsCoa || !l.hasCoa ? 4 : 3} title="Decide">
        {(held || partHeld) && <p className="mb-3 rounded-[10px] bg-danger-bg px-4 py-2.5 text-[15px] text-danger-ink">{held ? `${own.holds.map((c) => c.label).join(", ")} failed, and that holds the whole lot: accept it on deviation, or reject it.` : `${own.holdsPart.map((c) => c.label).join(", ")} failed, so what failed has to go back.`}</p>}
        <ChoiceCards label="QA decision" className="xl:grid-cols-4" value={pick} onPick={setPick} options={PICKS.filter((p) => (p.key !== "all" || (!held && !partHeld)) && (p.key !== "deviation" || !partHeld))} />
        {pick === "part" && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[10px] bg-surface-sunken/60 px-4 py-3">
            <label className="flex flex-wrap items-center gap-3 text-[15px] font-semibold">Goes back to the supplier<span className="flex items-center gap-2"><input name="failedQty" type="number" inputMode="decimal" min="0" step={u === "NOS" ? 1 : "any"} value={failed} onChange={(e) => setFailed(e.target.value)} className={cn(numberCls, "w-32")} /><span className="font-normal text-ink-2">of {known ? nf(qty) : "—"} {u}</span></span></label>
            {held ? <span className="text-[15px] text-ink-2">The rest is accepted on deviation.</span> : <Switch label="The rest is on deviation" on={restDeviates} set={setRestDeviates} />}
          </div>
        )}
        {decision && known && (
          <dl className="mt-4 grid grid-cols-2 gap-2.5">
            <div className="rounded-[10px] bg-ok-bg px-4 py-3"><dt className="text-sm text-ok-ink">Accepted, goes on the GRN</dt><dd className="text-[19px] font-semibold tabular-nums">{nf(Math.max(0, split.accepted))} {u}</dd></div>
            <div className={cn("rounded-[10px] px-4 py-3", split.rejected > 0 ? "bg-danger-bg" : "bg-surface-sunken/60")}><dt className={cn("text-sm", split.rejected > 0 ? "text-danger-ink" : "text-ink-2")}>Rejected, goes back</dt><dd className="text-[19px] font-semibold tabular-nums">{nf(split.rejected)} {u}</dd></div>
          </dl>
        )}
        <label className={cn(fieldLabel, "mt-4")}><span>{split.rejected > 0 ? "Reason, for the debit note" : "Remarks"} {!why && <span className="font-normal text-ink-2">(optional)</span>}</span><input name="remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder={own.bad.length ? `Not OK: ${own.reason}` : undefined} className={cn(inputCls, "mt-0")} /></label>
      </SetupCard>

      <SetupFoot problem={problem} told={decision && `${nf(split.accepted)} ${u} accepted${split.rejected > 0 ? `, ${nf(split.rejected)} ${u} rejected` : ""}.`}>
        <ActionButton type="submit" level="main" disabled={!!problem}>{last ? "Sign off IQC" : "Save, check the next"}</ActionButton>
      </SetupFoot>
    </Form>
  );
}
