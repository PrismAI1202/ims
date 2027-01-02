"use client";

import { useState } from "react";
import { FileField } from "@/components/file-field";
import { inputCls } from "@/components/flash";
import { cn } from "@/components/ui/cn";
import { judge, wantText, type PresetCheck } from "@/lib/qc-presets";
import { CheckRow, Stepper } from "./pieces";

// The checks of a QC preset as the inspector answers them, at IQC, First QC, Final QC and PDI, and in the preset's own preview. Whether
// an answer is OK is worked out from the preset, never picked: a measurement outside its limits turns the row red by itself.

/** A preset as a check's form needs it. */
export interface FormPreset { id: string; name: string; version: string; checks: PresetCheck[]; /** "Check 32 of 500 pieces". */ sample: string }

export function usePresetAnswers(checks: PresetCheck[]) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const ok = (c: PresetCheck) => judge(c, answers[c.key] ?? "");
  const bad = checks.filter((c) => ok(c) === false), ticks = checks.filter((c) => c.type === "ok");
  return {
    answers, set: (key: string, v: string) => setAnswers((a) => ({ ...a, [key]: v })), ok,
    answered: checks.filter((c) => ok(c) !== null).length, bad, holds: bad.filter((c) => c.holds), holdsPart: bad.filter((c) => c.holdsPart),
    /** "Weight 0.9 g, Colour": the words on the report. */
    reason: bad.map((c) => (c.type === "ok" ? c.label : `${c.label} ${answers[c.key]}${c.type === "measure" && c.unit ? ` ${c.unit}` : ""}`)).join(", "),
    ticks, allTicked: ticks.length > 0 && ticks.every((c) => answers[c.key] === "ok"),
    tickAll: (on: boolean) => setAnswers((a) => ({ ...a, ...Object.fromEntries(ticks.map((c) => [c.key, on ? "ok" : ""])) })),
  };
}
export type PresetAnswers = ReturnType<typeof usePresetAnswers>;

/** What stands in the way of saving, or null. */
export const presetProblem = (checks: PresetCheck[], a: PresetAnswers) => (a.answered < checks.length ? `Answer every check: ${checks.length - a.answered} left.` : null);

const tone = (ok: boolean | null) => (ok === true ? "bg-ok-bg" : ok === false ? "bg-danger-bg" : "bg-surface-sunken/60");

export function PresetRows({ checks, state: a, preview = false }: { checks: PresetCheck[]; state: PresetAnswers; /** In the preset editor: nothing is posted. */ preview?: boolean }) {
  return (
    <div className="flex flex-col gap-2.5">
      {checks.map((c) => {
        const v = a.answers[c.key] ?? "", ok = a.ok(c), want = wantText(c), label = c.label || "New check", name = preview ? undefined : `check_${c.key}`;
        const notes = [c.tool && `Measure with ${c.tool}`, c.holds ? "Holds the lot if it fails" : c.holdsPart && "Holds the part if it fails"].filter(Boolean).join(" · ");
        return (
          <div key={c.key} className="flex flex-col gap-1.5">
            {c.type === "ok" ? <CheckRow name={name} label={label} value={v === "ok" || v === "bad" ? v : undefined} set={(x) => a.set(c.key, x)} /> : (
              <div role="group" aria-label={label} className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[10px] py-1.5 pl-4 pr-1.5", tone(ok))}>
                <span className="min-w-0 flex-[1_1_9rem]"><span className="block text-base font-medium">{label}</span>{want && <span className={cn("block text-sm", ok === false ? "font-semibold text-danger-ink" : "text-ink-2")}>{want}</span>}</span>
                {c.type === "measure" && (
                  <span className="flex flex-none items-center gap-2"><input name={name} aria-label={`${label}, measured`} type="number" inputMode="decimal" step="any" value={v} onChange={(e) => a.set(c.key, e.target.value)} aria-invalid={ok === false || undefined} className={cn(inputCls, "mt-0 w-28 text-right text-lg font-semibold")} />{c.unit && <span className="min-w-8 pr-2 text-[15px] text-ink-2">{c.unit}</span>}</span>
                )}
                {c.type === "count" && <Stepper name={name} label={label} value={v} set={(x) => a.set(c.key, x)} max={999_999} bad={ok === false} />}
                {c.type === "pick" && (
                  <span role="group" aria-label={`${label}, answer`} className="flex flex-wrap justify-end gap-1.5">
                    {!preview && <input type="hidden" name={name} value={v} />}
                    {(c.options ?? []).map((o) => {
                      const on = v === o, no = c.bad?.includes(o);
                      return <button key={o} type="button" aria-pressed={on} onClick={() => a.set(c.key, o)} className={cn("min-h-12 cursor-pointer rounded-[10px] border px-4 text-[15px] font-semibold", on ? (no ? "border-danger bg-danger text-on-danger" : "border-ok-ink bg-ok-ink text-surface") : "border-border-strong bg-surface text-ink hover:bg-surface-sunken")}>{o}</button>;
                    })}
                  </span>
                )}
              </div>
            )}
            {notes && <p className="pl-4 text-sm text-ink-2">{notes}</p>}
            {ok === false && c.photo && (preview ? <p className="pl-4 text-sm font-semibold text-danger-ink">A photo is asked for here.</p>
              : <div className="pl-4"><p className="text-sm font-semibold text-danger-ink">Add a photo of what is wrong</p><FileField name={`photo_${c.key}`} label={`Photo: ${label}`} /></div>)}
          </div>
        );
      })}
    </div>
  );
}

/** Which preset the list comes from and how much of the lot to check, or that it is the standard list. */
export const PresetNote = ({ preset }: { preset: FormPreset | null }) => preset
  ? <p className="text-[15px]"><b className="font-semibold">{preset.sample}.</b> <span className="text-ink-2">Preset: {preset.name}</span></p>
  : <p className="text-sm text-ink-2">No QC preset. This is the standard checklist.</p>;

export const PresetFields = ({ preset }: { preset: FormPreset | null }) => <input type="hidden" name="preset" value={preset ? `${preset.id}:${preset.version}` : ""} />;

export const holdText = (holds: PresetCheck[]) => `${holds.map((c) => c.label).join(", ")} failed, so no part can pass as good.`;
export const holdPartText = (holds: PresetCheck[]) => `${holds.map((c) => c.label).join(", ")} failed, so the parts that failed can't pass as good.`;
