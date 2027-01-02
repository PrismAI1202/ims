"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Plus, Search, Trash2 } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { CheckFields, emptyRow, FailOptions, fromRow, newKey, Tick, toRow, TypePicker, type Row } from "./check-fields";
import { CheckNameBox } from "./check-name-box";
import { PresetRows, usePresetAnswers } from "@/components/qc/preset-checks";
import { ChoiceCards, Segmented, TickChip } from "@/components/setup/controls";
import { addCls, choiceCls, fieldLabel, SetupCard, SetupFoot, StageTag } from "@/components/setup/setup";
import { TypeTag } from "@/components/mrp-table";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";
import { itemType } from "@/lib/item-types";
import { AQL_LEVELS, AQL_VALUES, cleanChecks, kindsFor, PRESET_STAGES, presetProblems, presetStage, sampleOf, stagesText, toggleStage, type DefaultCheck, type PresetCheck, type PresetStage, type Sampling } from "@/lib/qc-presets";

export interface EditorItem { id: string; code: string; name: string; category: string; stages: PresetStage[]; presets: Partial<Record<PresetStage, { id: string; name: string; draft: boolean }>> }
export interface EditorPreset { id?: string; name: string; stages: PresetStage[]; categories: string[]; sampling: Sampling; needsCoa: boolean; checks: PresetCheck[]; draft: boolean; itemIds: string[] }

const HOW = [
  { key: "fixed", title: "A fixed number", note: "The same number of pieces from every lot" }, { key: "pct", title: "A share of the lot", note: "More pieces from a bigger lot" },
  { key: "aql", title: "AQL table", note: "Sample and refusal number from ISO 2859-1" }, { key: "all", title: "Every piece", note: "The whole lot is checked" },
] as const;
const EXAMPLE = 500;

/** What the inspector will see, live: it answers like the real one, and posts nothing. */
function Preview({ checks, text }: { checks: PresetCheck[]; text: string }) {
  const state = usePresetAnswers(checks);
  return (
    <div className="space-y-3">
      <p className="text-[15px]"><b className="font-semibold">In a lot of {EXAMPLE}:</b> <span className="text-ink-2">{text}</span></p>
      {checks.length ? <PresetRows checks={checks} state={state} preview /> : <p className="rounded-[10px] bg-surface-sunken px-4 py-3 text-[15px] text-ink-2">The checks you add show here.</p>}
      {checks.length > 0 && <p className="text-sm text-ink-3">Try it: what you answer here isn&apos;t saved.</p>}
    </div>
  );
}

const WHERE: Record<PresetStage, string[]> = {
  IQC: ["On the lot, for the store: approved, on deviation or rejected.", "On the IQC report, with every value, the preset's name and the supplier's certificate."],
  FIRST_QC: ["On the lot: good parts go to staging, failed ones to regrind or scrap.", "On the First QC report, with every value and photo."],
  FINAL_QC: ["On the lot at assembly: passed parts can go to FG.", "On the Final QC report, with every value and photo."],
  PDI: ["On the packed lot: released for dispatch, or held.", "On the PDI report, with every value and photo."],
};

export function PresetEditor({ preset, items, others, defaults, action, draftAction, back }: {
  preset: EditorPreset; items: EditorItem[]; /** Presets whose checks can be copied. */ others: { id: string; name: string; stages: PresetStage[]; checks: PresetCheck[] }[]; /** What a check's name can be picked from. */ defaults: DefaultCheck[]; action: FormAction; draftAction: FormAction; back: string;
}) {
  const next = useRef(1);
  const [name, setName] = useState(preset.name), [stages, setStages] = useState(preset.stages), [cats, setCats] = useState(preset.categories), [coa, setCoa] = useState(preset.needsCoa);
  const [how, setHow] = useState<Sampling["how"]>(preset.sampling.how), [pieces, setPieces] = useState(preset.sampling.how === "fixed" ? String(preset.sampling.pieces) : "5"), [pct, setPct] = useState(preset.sampling.how === "pct" ? String(preset.sampling.pct) : "10");
  const [level, setLevel] = useState(preset.sampling.how === "aql" ? preset.sampling.level : "II"), [aql, setAql] = useState(preset.sampling.how === "aql" ? preset.sampling.aql : 1);
  const [rows, setRows] = useState<Row[]>(preset.checks.map(toRow)), [picked, setPicked] = useState(() => new Set(preset.itemIds)), [q, setQ] = useState(""), [all, setAll] = useState(false), [added, setAdded] = useState(""); // the check just added takes the cursor

  const iqc = stages.includes("IQC"), kinds = kindsFor(stages);
  const pickStage = (s: PresetStage) => {
    const to = toggleStage(stages, s), now = kindsFor(to);
    setStages(to);
    if (to.length && !cats.every((c) => now.includes(c))) { setCats(now.includes("FG") ? ["FG"] : []); setPicked(new Set()); } // other products
    else if (now.includes("FG")) setCats(["FG"]);
  };
  const fresh = (c: Partial<Row>): Row => ({ ...emptyRow(newKey(next.current++)), ...c });
  const edit = (key: string, p: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const move = (i: number, by: number) => { const list = [...rows], [r] = list.splice(i, 1); list.splice(i + by, 0, r); setRows(list); };

  const sampling = (how === "fixed" ? { how, pieces: Number(pieces) } : how === "pct" ? { how, pct: Number(pct) } : how === "aql" ? { how, level, aql } : { how }) as Sampling;
  const checks = cleanChecks(rows.map(fromRow));
  const forStage = items.filter((i) => cats.includes(i.category) && (i.stages.some((s) => stages.includes(s)) || picked.has(i.id)));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), found = forStage.filter((i) => words.every((w) => `${i.code} ${i.name}`.toLowerCase().includes(w)));
  const shown = all || words.length ? found : found.slice(0, 40), tagged = forStage.filter((i) => picked.has(i.id));
  const was = new Set(preset.draft ? [] : preset.itemIds);
  /** The checks where the item follows another preset, and whether saving takes it over: one given another preset on purpose keeps it. */
  const othersOf = (i: EditorItem) => stages.flatMap((s) => { const p = i.presets[s]; return p && p.id !== preset.id && !p.draft ? [{ stage: s, name: p.name, keeps: was.has(i.id) && preset.stages.includes(s) }] : []; });
  const without = forStage.filter((i) => !picked.has(i.id) && i.stages.some((s) => stages.includes(s) && (!i.presets[s] || i.presets[s]!.draft))), replaces = tagged.filter((i) => othersOf(i).some((o) => !o.keeps)).length;
  const pick = (ids: string[], on: boolean) => { const s = new Set(picked); for (const id of ids) if (on) s.add(id); else s.delete(id); setPicked(s); };
  const problems = presetProblems({ name, stages, categories: cats, sampling, checks });
  const body = JSON.stringify({ id: preset.id, name, stages, categories: cats, sampling, needsCoa: coa, checks, itemIds: tagged.map((i) => i.id) });

  return (
    <Form action={action} intents={{ draft: draftAction }} className="space-y-4">
      <input type="hidden" name="payload" value={body} /><input type="hidden" name="back" value={back} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_25rem] xl:items-start">
        <div className="min-w-0 space-y-4">
          <SetupCard n={1} title="Name and stage">
            <label className={fieldLabel}>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Resin, natural PP" className={cn(inputCls, "mt-0")} /></label>
            <p className="mt-4 text-[15px] font-medium">When is it done?</p>
            <p className="mb-2 text-sm text-ink-2">Choose several when the same products get the same checks. IQC is for bought material, so it stands alone.</p>
            <div role="group" aria-label="When is it done?" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {PRESET_STAGES.map((x) => {
                const on = stages.includes(x.key);
                return (
                  <button key={x.key} type="button" aria-pressed={on} onClick={() => pickStage(x.key)} className={choiceCls(on, "flex min-h-16 items-center gap-3 px-4 py-3")}>
                    <span aria-hidden className={cn("flex size-5 flex-none items-center justify-center rounded border", on ? "border-on-primary" : "border-border-strong")}>{on && <Check size={15} strokeWidth={3} />}</span>
                    <span><span className="block text-base font-semibold">{x.label}</span><span className={cn("block text-sm", on ? "text-on-primary/85" : "text-ink-2")}>{x.when}</span></span>
                  </button>
                );
              })}
            </div>
          </SetupCard>

          <SetupCard n={2} title="Which kinds of item" note={!stages.length ? "Choose when it is done first." : `${stagesText(stages)} ${stages.length > 1 ? "check finished goods" : `checks ${presetStage(stages[0]).what}`}.`}>
            <div className="flex flex-wrap gap-2">
              {kinds.filter((c) => cats.includes(c) || items.some((i) => i.category === c)).map((c) => <TickChip key={c} on={cats.includes(c)} toggle={() => iqc && setCats(cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c])}>{itemType(c).name}</TickChip>)}
            </div>
          </SetupCard>

          <SetupCard n={3} title="How much to check">
            <ChoiceCards label="How much to check" value={how} onPick={setHow} options={HOW} />
            <div className="mt-4 flex flex-wrap items-end gap-4">
              {how === "fixed" && <label className={fieldLabel}>Pieces from every lot<input type="number" min={1} step={1} value={pieces} onChange={(e) => setPieces(e.target.value)} className={cn(inputCls, "mt-0 w-36")} /></label>}
              {how === "pct" && <label className={fieldLabel}>% of the lot<input type="number" min={0} max={100} step="any" value={pct} onChange={(e) => setPct(e.target.value)} className={cn(inputCls, "mt-0 w-36")} /></label>}
              {how === "aql" && <>
                <span className={fieldLabel}>Inspection level<Segmented label="Inspection level" value={level} onPick={setLevel} options={AQL_LEVELS.map((l) => ({ key: l, label: l }))} /></span>
                <span className={fieldLabel}>AQL<Segmented label="AQL" value={String(aql) as "1"} onPick={(v) => setAql(Number(v) as typeof aql)} options={AQL_VALUES.map((a) => ({ key: String(a) as "1", label: String(a) }))} /></span>
              </>}
              <p className="min-h-11 content-center text-[15px] text-ink-2">In a lot of {EXAMPLE}: <b className="font-semibold text-ink">{sampleOf(sampling, { qty: EXAMPLE, uom: "NOS" }).text}</b></p>
            </div>
            {iqc && <div className="mt-2"><Tick on={coa} set={setCoa}>The supplier&apos;s certificate (COA) must be attached before the lot can pass</Tick></div>}
          </SetupCard>

          <SetupCard n={4} title="The checks" note="Search the default checks by name, or type a new one. Whether an answer is OK is worked out from the limits you set here.">
            <ol className="space-y-3">
              {rows.map((r, i) => (
                <li key={r.key} className="space-y-3 rounded-[10px] border border-line p-3 md:p-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span aria-hidden className="flex size-8 flex-none items-center justify-center rounded-full bg-surface-sunken text-[15px] font-semibold">{i + 1}</span>
                    <CheckNameBox label={`Name of check ${i + 1}`} value={r.label} onType={(label) => edit(r.key, { label })} onPick={(d) => edit(r.key, { ...toRow(d.check), key: r.key })}
                      options={defaults} stages={stages} used={rows.filter((x) => x.key !== r.key).map((x) => x.label)} start={r.key === added} />
                    <TypePicker label={`How check ${i + 1} is answered`} value={r.type} onPick={(type) => edit(r.key, { type })} className="w-auto flex-none" />
                    <span className="flex flex-none">
                      <button type="button" aria-label={`Move check ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} className={actionButton("text", "px-2.5")}><ArrowUp size={18} aria-hidden /></button>
                      <button type="button" aria-label={`Move check ${i + 1} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)} className={actionButton("text", "px-2.5")}><ArrowDown size={18} aria-hidden /></button>
                      <button type="button" aria-label={`Remove check ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))} className={actionButton("text", "px-2.5 text-danger-ink hover:bg-danger-bg")}><Trash2 size={18} aria-hidden /></button>
                    </span>
                  </div>
                  <CheckFields row={r} set={(p) => edit(r.key, p)} />
                  <FailOptions row={r} set={(p) => edit(r.key, p)} stages={stages} />
                </li>
              ))}
            </ol>
            <button type="button" onClick={() => { const r = fresh({}); setRows([...rows, r]); setAdded(r.key); }} className={cn(addCls, rows.length > 0 && "mt-3")}><Plus size={18} aria-hidden />Check</button>
            {others.length > 0 && (
              <label className={cn(fieldLabel, "mt-4 max-w-md")}>Copy checks from another preset
                <select value="" onChange={(e) => { const from = others.find((o) => o.id === e.target.value); if (from) setRows([...rows, ...from.checks.filter((c) => !rows.some((r) => r.label.trim().toLowerCase() === c.label.toLowerCase())).map((c) => fresh({ ...toRow(c), key: newKey(next.current++) }))]); }} className={cn(inputCls, "mt-0")}>
                  <option value="">Choose a preset</option>{others.map((o) => <option key={o.id} value={o.id}>{o.name} ({stagesText(o.stages)}, {o.checks.length} checks)</option>)}
                </select>
              </label>
            )}
          </SetupCard>

          <SetupCard n={5} title="Tag it to items" note={cats.length && stages.length ? `${tagged.length} of ${forStage.length} items follow it. The inspector sees these checks at every lot of theirs.` : stages.length ? "Choose the kinds of item first." : "Choose when it is done first."}>
            {forStage.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative min-w-0 flex-[1_1_14rem]"><span className="sr-only">Search items</span><Search size={18} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code or name" className={cn(inputCls, "mt-0 pl-10")} /></label>
                  {without.length > 0 && <button type="button" onClick={() => pick(without.map((i) => i.id), true)} className={actionButton("soft")}>All without a preset ({without.length})</button>}
                  {words.length > 0 && found.length > 0 && <button type="button" onClick={() => pick(found.map((i) => i.id), true)} className={actionButton("soft")}>All {found.length} found</button>}
                  {tagged.length > 0 && <button type="button" onClick={() => setPicked(new Set())} className={actionButton("text")}>Clear</button>}
                </div>
                <ul className="max-h-96 divide-y divide-line overflow-y-auto rounded-[10px] border border-line">
                  {shown.map((i) => {
                    const on = picked.has(i.id), others = othersOf(i);
                    return (
                      <li key={i.id}>
                        <label className={cn("flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2", on ? "bg-primary-soft/50" : "hover:bg-surface-sunken/60")}>
                          <input type="checkbox" checked={on} onChange={(e) => pick([i.id], e.target.checked)} className="size-5 flex-none accent-[var(--color-primary)]" />
                          <TypeTag category={i.category} /><span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{i.code}</span><span className="block truncate text-sm text-ink-2">{i.name}</span></span>
                          {others.length > 0 && <span className="max-w-[45%] text-right text-sm font-medium text-warn-ink">{others.map((o) => <span key={o.stage} className="block">{!on ? "Has" : o.keeps ? "Keeps" : "Replaces"} “{o.name}”{stages.length > 1 && ` at ${presetStage(o.stage).label}`}</span>)}</span>}
                        </label>
                      </li>
                    );
                  })}
                  {shown.length === 0 && <li className="px-4 py-3 text-[15px] text-ink-2">No item matches.</li>}
                </ul>
                {shown.length < found.length && <button type="button" onClick={() => setAll(true)} className={actionButton("text")}>Show all {found.length}</button>}
              </div>
            )}
          </SetupCard>
        </div>

        <div className="min-w-0 space-y-4 xl:sticky xl:top-28 xl:max-h-[calc(100dvh-8rem)] xl:overflow-y-auto">
          <SetupCard title="What the inspector sees"><Preview checks={checks} text={sampleOf(sampling, { qty: EXAMPLE, uom: "NOS" }).text} /></SetupCard>
          <SetupCard title="Where results go"><ul className="list-disc space-y-1.5 pl-5 text-[15px] text-ink-2">{stages.map((s) => WHERE[s].map((w, i) => <li key={`${s}${i}`}>{stages.length > 1 && i === 0 && <span className="mr-1.5"><StageTag stage={s} /></span>}{w}</li>))}<li>Changing the preset later keeps old results as they were.</li></ul></SetupCard>
        </div>
      </div>
      <SetupFoot problem={problems[0]} told={tagged.length ? `Ready. ${tagged.length} ${tagged.length === 1 ? "item follows" : "items follow"} it${replaces ? `; for ${replaces} it replaces another preset` : ""}.` : "Ready. No item follows it yet."}>
        {(preset.draft || !preset.id) && <button name="intent" value="draft" formNoValidate className={actionButton("soft")}>Save as draft</button>}
        <button disabled={problems.length > 0} className={actionButton("main", "min-w-36")}>Save preset</button>
      </SetupFoot>
    </Form>
  );
}
