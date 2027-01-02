"use client";

import { inputCls } from "@/components/flash";
import { TickChip } from "@/components/setup/controls";
import { fieldLabel } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import { CHECK_TYPES, type CheckType, type PresetCheck, type PresetStage } from "@/lib/qc-presets";

// One check while it is set up: in a preset, and as a default check.

/** A check while it is being typed: numbers and lists are still text, so nothing jumps under the cursor. */
export type Row = { key: string; label: string; type: CheckType; min: string; max: string; unit: string; tool: string; expect: string; options: string; bad: string[]; photo: boolean; holdsPart: boolean; holds: boolean };
/** A key no other check of the preset has, also after it is saved and edited again. */
export const newKey = (n: number) => `n${Date.now().toString(36)}${n}`;
export const toRow = (c: PresetCheck): Row => ({ key: c.key, label: c.label, type: c.type, min: c.min?.toString() ?? "", max: c.max?.toString() ?? "", unit: c.unit ?? "", tool: c.tool ?? "", expect: c.expect?.toString() ?? "", options: (c.options ?? []).join(", "), bad: c.bad ?? [], photo: !!c.photo, holdsPart: !!c.holdsPart, holds: !!c.holds });
const answersIn = (s: string) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))];
/** The check as it is kept, from what is typed. */
export const fromRow = (r: Row) => ({ ...r, options: answersIn(r.options) });
export const emptyRow = (key: string): Row => ({ key, label: "", type: "ok", min: "", max: "", unit: "", tool: "", expect: "", options: "", bad: [], photo: false, holdsPart: false, holds: false });

export const TypePicker = ({ label, value, onPick, className }: { label?: string; value: CheckType; onPick: (t: CheckType) => void; className?: string }) => (
  <select aria-label={label} value={value} onChange={(e) => onPick(e.target.value as CheckType)} className={cn(inputCls, "mt-0", className)}>{CHECK_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
);

/** One check's own fields. */
export function CheckFields({ row: r, set }: { row: Row; set: (p: Partial<Row>) => void }) {
  const num = (k: "min" | "max" | "expect", label: string, hint: string) => <label className={fieldLabel}>{label}<input type="number" step={k === "expect" ? 1 : "any"} value={r[k]} onChange={(e) => set({ [k]: e.target.value })} placeholder={hint} className={cn(inputCls, "mt-0")} /></label>;
  if (r.type === "measure") return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {num("min", "Lowest OK", "no limit")}{num("max", "Highest OK", "no limit")}
      <label className={fieldLabel}>Unit<input value={r.unit} onChange={(e) => set({ unit: e.target.value })} maxLength={16} placeholder="mm, g, %" className={cn(inputCls, "mt-0")} /></label>
      <label className={fieldLabel}>Measured with<input value={r.tool} onChange={(e) => set({ tool: e.target.value })} maxLength={40} placeholder="Vernier, scale" className={cn(inputCls, "mt-0")} /></label>
    </div>
  );
  if (r.type === "count") return <div className="max-w-64">{num("expect", "Expected count", "only write it down")}</div>;
  if (r.type !== "pick") return null;
  const options = answersIn(r.options);
  return (
    <div className="space-y-2.5">
      <label className={fieldLabel}>Answers to choose from, with commas<input value={r.options} onChange={(e) => set({ options: e.target.value })} placeholder="Match, Light, Dark" className={cn(inputCls, "mt-0")} /></label>
      {options.length > 1 && <div className="flex flex-wrap items-center gap-2"><span className="text-[15px] text-ink-2">Tap the answers that are not OK:</span>{options.map((o) => <TickChip key={o} on={r.bad.includes(o)} toggle={() => set({ bad: r.bad.includes(o) ? r.bad.filter((x) => x !== o) : [...r.bad, o] })}>{o}</TickChip>)}</div>}
    </div>
  );
}

/** What happens when the check fails: a photo, and holding the part or the whole lot (one of the two, or neither). */
export function FailOptions({ row: r, set, stages }: { row: Row; set: (p: Partial<Row>) => void; stages: readonly PresetStage[] }) {
  const iqc = stages.includes("IQC"), part = stages.length === 1 && iqc ? "What failed goes back to the supplier. The rest of the lot can pass." : `The parts that failed can't pass as good. The rest can.${iqc ? " At IQC, what failed goes back to the supplier." : ""}`;
  const told = [r.photo && "QA adds a photo of what is wrong.", r.holds ? "Nothing in the lot can pass as good." : r.holdsPart && part].filter(Boolean).join(" ") || "It is only written on the report.";
  return (
    <div role="group" aria-label="If it fails">
      <p className="mb-1.5 text-[15px] font-medium">If it fails</p>
      <div className="flex flex-wrap gap-2">
        <TickChip on={r.photo} toggle={() => set({ photo: !r.photo })}>Photo</TickChip>
        <TickChip on={r.holdsPart} toggle={() => set({ holdsPart: !r.holdsPart, holds: false })}>Hold the part</TickChip>
        <TickChip on={r.holds} toggle={() => set({ holds: !r.holds, holdsPart: false })}>Hold the lot</TickChip>
      </div>
      <p aria-live="polite" className="mt-1.5 text-sm text-ink-2">{told}</p>
    </div>
  );
}

export const Tick = ({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) => (
  <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="size-5 flex-none accent-[var(--color-primary)]" />{children}</label>
);
