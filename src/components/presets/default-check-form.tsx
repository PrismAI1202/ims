"use client";

import { useState } from "react";
import { actionButton } from "@/components/action-button";
import { inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Segmented, TickChip } from "@/components/setup/controls";
import { fieldLabel } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";
import { CHECK_TYPES, cleanChecks, checkProblems, PRESET_STAGES, type DefaultCheck, type PresetStage } from "@/lib/qc-presets";
import { CheckFields, emptyRow, FailOptions, fromRow, toRow, type Row } from "./check-fields";

/**
 * A default check, open in the list: its name, where it is offered first, how it is answered and what happens when it fails. Limits may
 * stay empty, for the preset to fill in. `blocked`: another check was tapped while this one has changes that aren't saved.
 */
export function DefaultCheckForm({ check, stage, back, save, remove, onClose, onChange, blocked }: {
  check: DefaultCheck | null; stage?: PresetStage; /** The list as it is filtered now, where saving returns to. */ back: string; save: FormAction; remove: FormAction; onClose: () => void; onChange: () => void; blocked: boolean;
}) {
  const [row, setRow] = useState<Row>(check ? toRow(check.check) : emptyRow("c1")), [stages, setStages] = useState<PresetStage[]>(check?.stages ?? (stage ? [stage] : [])), [asking, setAsking] = useState(false);
  const set = (p: Partial<Row>) => { setRow({ ...row, ...p }); onChange(); };
  const problem = !row.label.trim() ? "Give the check a name." : !stages.length ? "Choose when it is done." : checkProblems(cleanChecks([fromRow(row)])[0], "This check")[0] ?? null;
  return (
    <Form action={save} intents={{ remove }} className="px-4 py-5 md:px-6">
      <input type="hidden" name="payload" value={JSON.stringify({ id: check?.id, label: row.label, stages, check: fromRow(row) })} />
      <input type="hidden" name="id" value={check?.id ?? ""} /><input type="hidden" name="back" value={back} />
      <div className="grid grid-cols-1 gap-x-10 gap-y-5 xl:grid-cols-2">
        <div className="min-w-0 space-y-5">
          <label className={fieldLabel}>Name<input name="label" value={row.label} onChange={(e) => set({ label: e.target.value })} maxLength={80} autoFocus={!check} placeholder="e.g. No flash marks" className={cn(inputCls, "mt-0")} /></label>
          <div role="group" aria-label="When it is done"><p className="mb-1.5 text-[15px] font-medium">When it is done</p><div className="flex flex-wrap gap-2">{PRESET_STAGES.map((s) => <TickChip key={s.key} on={stages.includes(s.key)} toggle={() => { setStages(stages.includes(s.key) ? stages.filter((x) => x !== s.key) : [...stages, s.key]); onChange(); }}>{s.label}</TickChip>)}</div></div>
        </div>
        <div className="min-w-0 space-y-5">
          <div><p className="mb-1.5 text-[15px] font-medium">How it is answered</p><Segmented label="How it is answered" value={row.type} onPick={(type) => set({ type })} options={CHECK_TYPES} /></div>
          {row.type !== "ok" && <CheckFields row={row} set={set} />}
          {row.type === "measure" && <p className="text-sm text-ink-2">Leave the limits empty when they differ from product to product. Each preset fills in its own.</p>}
          <FailOptions row={row} set={set} stages={stages} />
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line pt-4">
        {asking ? (
          <>
            <p role="status" className="min-w-0 flex-[1_1_16rem] text-[15px]"><b className="font-semibold">Remove {check?.label}?</b> It is no longer offered. Presets that have it keep it.</p>
            <div className="flex flex-wrap gap-2"><button type="button" autoFocus onClick={() => setAsking(false)} className={actionButton("text")}>Keep it</button><button name="intent" value="remove" formNoValidate className={actionButton("risk")}>Yes, remove it</button></div>
          </>
        ) : (
          <>
            {check && <button type="button" onClick={() => setAsking(true)} className={actionButton("risk")}>Remove</button>}
            <p aria-live="polite" className="min-w-0 flex-[1_1_12rem] text-[15px] font-semibold text-danger-ink">{blocked ? "Save these changes, or cancel them, before you open another check." : problem}</p>
            <div className="flex flex-wrap gap-2 max-md:w-full max-md:[&>*]:flex-1"><button type="button" onClick={onClose} className={actionButton("text")}>Cancel</button><button disabled={!!problem} className={actionButton("main", "min-w-36")}>Save check</button></div>
          </>
        )}
      </div>
    </Form>
  );
}
