import { notFound } from "next/navigation";
import { CrumbTail } from "@/components/breadcrumbs";
import { PresetEditor, type EditorPreset } from "@/components/presets/preset-editor";
import { RemoveButton } from "@/components/setup/remove-button";
import { SetupHead } from "@/components/setup/setup";
import { Badge } from "@/components/ui";
import { categoriesFor, isPresetStage } from "@/lib/qc-presets";
import { requireView } from "@/server/auth/guard";
import { listDefaultChecks } from "@/server/services/default-checks";
import { checkedItems, listPresets } from "@/server/services/qc-presets";
import { draftPresetAction, removePresetAction, savePresetAction } from "../actions";

export const instant = false;

/** One QC preset, or a new one (`new`). `?stage=` and `?item=` start it for a check and an item; `?back=` is where saving returns to. */
export default async function PresetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ stage?: string; item?: string; back?: string }> }) {
  await requireView("masters");
  const [{ id }, sp] = await Promise.all([params, searchParams]), isNew = id === "new";
  const [presets, items, defaults] = await Promise.all([listPresets(), checkedItems(), listDefaultChecks()]);
  const p = isNew ? null : presets.find((x) => x.id === id);
  if (!isNew && !p) notFound();
  const stage = isPresetStage(sp.stage) ? sp.stage : "IQC", item = items.find((i) => i.id === sp.item && i.stages.includes(stage));
  const back = /^\/masters([/?]|$)/.test(sp.back ?? "") ? sp.back! : "/masters/presets";
  const preset: EditorPreset = p ? { ...p, itemIds: p.items.map((i) => i.id) }
    : { name: "", stages: [stage], categories: item ? [item.category] : stage === "IQC" ? [] : categoriesFor(stage), sampling: { how: "fixed", pieces: 5 }, needsCoa: false, checks: [], draft: true, itemIds: item ? [item.id] : [] };
  return (
    <div className="space-y-4">
      <CrumbTail items={[{ label: "QC presets", href: "/masters/presets" }, { label: p?.name ?? "New preset" }]} />
      <SetupHead back={back} backLabel="Back" title={p?.name ?? "New QC preset"} tag={p?.draft && <Badge tone="warn">Draft</Badge>}
        sub={p ? (p.draft ? "Not used at QC until you save it" : `${p.items.length} ${p.items.length === 1 ? "item follows" : "items follow"} it`) : "Set the checks once, then tag the preset to items"}
        right={p && <RemoveButton action={removePresetAction} fields={{ id: p.id }} label="Remove" title={`Remove ${p.name}?`} yes="Yes, remove it" text={`${p.items.length ? `${p.items.length} ${p.items.length === 1 ? "item goes" : "items go"} back to the standard checks. ` : ""}This can't be undone. Old QC reports keep what was checked.`} />} />
      <PresetEditor key={p?.id ?? "new"} preset={preset} items={items} others={presets.filter((x) => x.id !== p?.id && x.checks.length > 0).map((x) => ({ id: x.id, name: x.name, stages: x.stages, checks: x.checks }))}
        defaults={defaults} action={savePresetAction} draftAction={draftPresetAction} back={back} />
    </div>
  );
}
