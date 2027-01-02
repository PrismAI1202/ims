import { StageTag } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import { stagesFor, type PresetStage } from "@/lib/qc-presets";

/** The preset an item follows at each check, by check. */
export type QcPresets = Partial<Record<PresetStage, { id: string; name: string; draft: boolean }>>;
/** The checks it goes through, and the preset at each. */
export interface ItemQc { stages: PresetStage[]; presets: QcPresets }
/** A check with no preset in use (a draft isn't used yet). */
export const qcMissing = (qc: ItemQc | undefined) => !!qc && qc.stages.some((s) => !qc.presets[s] || qc.presets[s]!.draft);

/** The QC presets a part follows, under the title of its BOM. They are changed in Materials, which opens in a new tab so nothing typed here is lost. */
export function QcStrip({ title, qc, itemId, edit }: { title: string; qc: ItemQc; itemId?: string; /** May change presets. */ edit: boolean }) {
  return (
    <section aria-label={title} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[10px] border border-line bg-surface px-4 py-3">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {qc.stages.map((s) => {
        const p = qc.presets[s];
        return <span key={s} className="inline-flex min-h-9 max-w-full items-center gap-2 rounded-full bg-surface-sunken py-1 pl-1.5 pr-3 text-sm"><StageTag stage={s} /><b className={cn("min-w-0 truncate font-semibold", !p && "text-danger-ink")}>{p ? `${p.name}${p.draft ? " (draft)" : ""}` : "Not set"}</b></span>;
      })}
      {edit && itemId && <a href={`/masters/items/${itemId}`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-ink underline-offset-2 hover:underline sm:ml-auto">Change in Materials</a>}
    </section>
  );
}

/** In a list: each check with its preset, or "Not set" in red. */
export function QcCell({ qc }: { qc: ItemQc | undefined }) {
  if (!qc || qc.stages.length === 0) return <span className="text-ink-3">—</span>;
  return (
    <span className="flex flex-col gap-1">
      {qc.stages.map((s) => {
        const p = qc.presets[s];
        return <span key={s} className="flex min-w-0 items-center gap-1.5"><StageTag stage={s} /><span className={cn("min-w-0 max-w-36 truncate text-[13px]", p && !p.draft ? "text-ink" : "font-semibold text-danger-ink")} title={p?.name}>{p ? (p.draft ? "Draft" : p.name) : "Not set"}</span></span>;
      })}
    </span>
  );
}

/** The preset a material follows at IQC: red when it should have one. Packing and regrind go by the standard checks. */
export function IqcPill({ name, category }: { name: string | null | undefined; category: string }) {
  const wants = stagesFor(category).includes("IQC");
  return <span title={name ?? "QA uses the standard checks"} className={cn("inline-block max-w-full truncate rounded-md px-2 py-1 text-sm font-medium", name || !wants ? "bg-surface" : "bg-danger-bg text-danger-ink", !name && !wants && "text-ink-2")}>{name ?? (wants ? "No IQC preset" : "Standard checks")}</span>;
}
