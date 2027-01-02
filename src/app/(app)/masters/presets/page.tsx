import Link from "next/link";
import { Plus } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { Flash } from "@/components/flash";
import { MastersFrame } from "@/components/masters-frame";
import { SearchBar } from "@/components/search-bar";
import { StageTag } from "@/components/setup/setup";
import { Badge, DataTable, PageHeader } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { itemType } from "@/lib/item-types";
import { isPresetStage, PRESET_STAGES, samplingText, type PresetStage } from "@/lib/qc-presets";
import { href, matches } from "@/lib/url";
import { requireView } from "@/server/auth/guard";
import { checkedItems, listPresets, missingStages } from "@/server/services/qc-presets";

export const instant = false;

const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export default async function QcPresets({ searchParams }: { searchParams: Promise<{ q?: string; stage?: string; error?: string; ok?: string }> }) {
  await requireView("masters");
  const { q, stage: rawStage, error, ok } = await searchParams, stage = isPresetStage(rawStage) ? rawStage : undefined;
  const [presets, items] = await Promise.all([listPresets(), checkedItems()]);
  const gaps = (s: PresetStage) => items.filter((i) => missingStages(i).includes(s)).length;
  const shown = presets.filter((p) => (!stage || p.stages.includes(stage)) && matches(q, p.name, ...p.checks.map((c) => c.label)));
  const u = (s?: string) => href("/masters/presets", { q, stage: s });
  return (
    <MastersFrame open="presets">
      <PageHeader title="QC presets" subtitle="A preset is a ready checklist. Tag it to items once; inspectors see it at every lot." right={<>
        <Link href={href("/masters/presets/new", { stage })} className={actionButton("main")}><Plus size={18} aria-hidden />New preset</Link>
      </>} />
      <Flash error={error} ok={ok} />
      <nav aria-label="Stage" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {PRESET_STAGES.map((s) => {
          const on = stage === s.key, n = presets.filter((p) => p.stages.includes(s.key)).length, missing = gaps(s.key);
          return (
            <Link key={s.key} href={u(on ? undefined : s.key)} scroll={false} aria-current={on ? "true" : undefined} className={cn("rounded-[10px] border bg-surface p-4", on ? "border-primary bg-primary-soft/40" : "border-line hover:bg-surface-sunken/60")}>
              <span className="flex flex-wrap items-center justify-between gap-2"><StageTag stage={s.key} /><span className="text-sm text-ink-2">{n} {n === 1 ? "preset" : "presets"}</span></span>
              <span className="mt-2 block text-[15px] font-medium">{s.when}</span>
              <span className={cn("block text-sm font-semibold", missing ? "text-warn-ink" : "text-ok-ink")}>{missing ? `${missing} ${missing === 1 ? "item" : "items"} still without a preset` : "Every item has one"}</span>
            </Link>
          );
        })}
      </nav>
      <SearchBar q={q} keep={{ stage }} clearHref={href("/masters/presets", { stage })} placeholder="Search presets or checks" />
      {shown.length === 0 ? <p className="rounded-[10px] border border-line bg-surface p-6 text-center text-[15px] text-ink-2">{presets.length ? "No preset matches." : "No preset yet. Until an item has one, QA uses the standard checks."}</p> : (
        <DataTable>
          <thead><tr><th>Preset</th><th>Stage</th><th>For</th><th>How much to check</th><th>Tagged to</th><th>Last changed</th></tr></thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className="relative hover:bg-surface-sunken/60">
                <td data-sort={p.name}>
                  <Link href={`/masters/presets/${p.id}`} className="font-semibold after:absolute after:inset-0">{p.name}</Link>{p.draft && <span className="ml-2"><Badge tone="warn">Draft</Badge></span>}
                  <span className="block text-sm text-ink-2">{p.checks.length} {p.checks.length === 1 ? "check" : "checks"}{p.checks.length > 0 && `: ${p.checks.slice(0, 3).map((c) => c.label || "unnamed").join(", ")}${p.checks.length > 3 ? " …" : ""}`}</span>
                </td>
                <td data-sort={PRESET_STAGES.findIndex((s) => s.key === p.stages[0])}><span className="flex flex-wrap gap-1.5">{p.stages.map((s) => <StageTag key={s} stage={s} />)}</span></td>
                <td>{p.categories.map((c) => itemType(c).name).join(", ") || "—"}</td>
                <td>{samplingText(p.sampling)}{p.needsCoa && <span className="block text-sm text-ink-2">Mandatory COA</span>}</td>
                <td data-sort={p.items.length}>{p.items.length ? <>{p.items.length} {p.items.length === 1 ? "item" : "items"}<span className="block max-w-56 truncate text-sm text-ink-2">{p.items.slice(0, 3).map((i) => i.code).join(", ")}</span></> : <span className="font-semibold text-warn-ink">Nothing yet</span>}</td>
                <td data-sort={p.updatedAt.getTime()}>{day(p.updatedAt)}{p.updatedBy && <span className="block text-sm text-ink-2">{p.updatedBy}</span>}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </MastersFrame>
  );
}
