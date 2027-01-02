"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { ReasonButton } from "@/components/notice";
import { CheckFields, emptyRow, FailOptions, fromRow, newKey, Tick, toRow, TypePicker, type Row } from "./check-fields";
import { CheckNameBox } from "./check-name-box";
import { TagItems } from "./tag-items";
import { PresetRows, usePresetAnswers } from "@/components/qc/preset-checks";
import { Segmented, TickChip } from "@/components/setup/controls";
import { addCls, fieldLabel, SetupCard, SetupFoot, StageTag } from "@/components/setup/setup";
import { TypeTag } from "@/components/mrp-table";
import { cn } from "@/components/ui/cn";
import { MultiSelect } from "@/components/ui/multi-select";
import { PickOne } from "@/components/ui/pick-one";
import type { FormAction } from "@/lib/action-result";
import { itemType } from "@/lib/item-types";
import { AQL_LEVELS, AQL_VALUES, cleanChecks, kindsFor, PRESET_STAGES, presetProblems, presetStage, sampleOf, samplingText, stagesText, toggleStage, type DefaultCheck, type PresetCheck, type PresetStage, type Sampling } from "@/lib/qc-presets";

export interface EditorItem { id: string; code: string; name: string; category: string; stages: PresetStage[]; presets: Partial<Record<PresetStage, { id: string; name: string; draft: boolean }>> }
export interface EditorPreset { id?: string; name: string; stages: PresetStage[]; categories: string[]; sampling: Sampling; needsCoa: boolean; checks: PresetCheck[]; draft: boolean; itemIds: string[] }

const HOW = [{ value: "fixed", label: "A fixed number" }, { value: "pct", label: "A share of the lot" }, { value: "aql", label: "AQL table" }, { value: "all", label: "Every piece" }] as const;
const EXAMPLE = 500;
/** A field with its name beside it. */
const besideCls = "flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] font-medium";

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

/** The preset in short: what it is, how much is checked, what the inspector will see (`children`), and the items that follow it. Follows what is being edited. */
function Summary({ saved, stages, cats, sampling, coa, tagged, children }: { saved: boolean; stages: PresetStage[]; cats: string[]; sampling: string; coa: boolean; tagged: EditorItem[]; children: React.ReactNode }) {
  const rows: [string, React.ReactNode][] = [
    ["Status", saved ? "In use" : "Draft, not used at QC yet"],
    ["Stage", stages.length ? <span className="flex flex-wrap gap-1.5">{stages.map((s) => <StageTag key={s} stage={s} />)}</span> : "Not chosen"],
    ...(stages.includes("IQC") ? [["Part type", cats.map((c) => itemType(c).name).join(", ") || "Not chosen"] as [string, string]] : []), ["How much to check", sampling],
    ...(stages.includes("IQC") ? [["Mandatory COA", coa ? "Yes" : "No"] as [string, string]] : []),
  ];
  return (
    <>
      <dl className="space-y-2.5 text-[15px]">{rows.map(([k, v]) => <div key={k} className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-3"><dt className="text-ink-2">{k}</dt><dd className="font-semibold [overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
      <h3 className="mt-4 border-t border-line pt-4 text-[15px] font-semibold">Try out checks</h3>
      <div className="mt-2">{children}</div>
      <h3 className="mt-4 border-t border-line pt-4 text-[15px] font-semibold">Tagged to {tagged.length} {tagged.length === 1 ? "item" : "items"}</h3>
      {tagged.length ? (
        <ul aria-label="Items that follow it" className="mt-2 max-h-64 space-y-2 overflow-y-auto">
          {tagged.map((i) => <li key={i.id} className="flex items-start gap-2.5"><TypeTag category={i.category} /><span className="min-w-0"><span className="block text-[15px] font-semibold [overflow-wrap:anywhere]">{i.code}</span><span className="block text-sm text-ink-2">{i.name}</span></span></li>)}
        </ul>
      ) : <p className="mt-1 text-[15px] text-ink-2">Nobody sees these checks until an item follows them.</p>}
      <p className="mt-4 rounded-[10px] bg-danger-bg px-4 py-3 text-[15px] font-semibold text-danger-ink">Changing the preset keeps old QC reports as they were.</p>
    </>
  );
}

export function PresetEditor({ preset, items, others, defaults, action, draftAction, removeAction, back }: {
  preset: EditorPreset; items: EditorItem[]; /** Presets whose checks can be copied. */ others: { id: string; name: string; stages: PresetStage[]; checks: PresetCheck[] }[]; /** What a check's name can be picked from. */ defaults: DefaultCheck[]; action: FormAction; draftAction: FormAction; /** For a preset that is saved already. */ removeAction: FormAction; back: string;
}) {
  const next = useRef(1), [asking, setAsking] = useState(false); // to remove it
  const [name, setName] = useState(preset.name), [stages, setStages] = useState(preset.stages), [cats, setCats] = useState(preset.categories), [coa, setCoa] = useState(preset.needsCoa);
  const [how, setHow] = useState<Sampling["how"]>(preset.sampling.how), [pieces, setPieces] = useState(preset.sampling.how === "fixed" ? String(preset.sampling.pieces) : "5"), [pct, setPct] = useState(preset.sampling.how === "pct" ? String(preset.sampling.pct) : "10");
  const [level, setLevel] = useState(preset.sampling.how === "aql" ? preset.sampling.level : "II"), [aql, setAql] = useState(preset.sampling.how === "aql" ? preset.sampling.aql : 1);
  const [rows, setRows] = useState<Row[]>(preset.checks.map(toRow)), [picked, setPicked] = useState(() => new Set(preset.itemIds)), [added, setAdded] = useState(""); // the check just added takes the cursor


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
  const tagged = forStage.filter((i) => picked.has(i.id));
  const was = new Set(preset.draft ? [] : preset.itemIds);
  /** The checks where the item follows another preset, and whether saving takes it over: one given another preset on purpose keeps it. */
  const othersOf = (i: EditorItem) => stages.flatMap((s) => { const p = i.presets[s]; return p && p.id !== preset.id && !p.draft ? [{ stage: s, name: p.name, keeps: was.has(i.id) && preset.stages.includes(s) }] : []; });
  const noteOf = (i: EditorItem) => othersOf(i).map((o) => `${!picked.has(i.id) ? "Has" : o.keeps ? "Keeps" : "Replaces"} “${o.name}”${stages.length > 1 ? ` at ${presetStage(o.stage).label}` : ""}`).join(", ") || undefined;
  const without = forStage.filter((i) => !picked.has(i.id) && i.stages.some((s) => stages.includes(s) && (!i.presets[s] || i.presets[s]!.draft)));
  const pick = (ids: string[], on: boolean) => { const s = new Set(picked); for (const id of ids) if (on) s.add(id); else s.delete(id); setPicked(s); };
  const problems = presetProblems({ name, stages, categories: cats, sampling, checks });
  const missing = problems.length > 0 && `Not ready to save. ${problems.slice(0, 3).join(" ")}${problems.length > 3 ? ` And ${problems.length - 3} more.` : ""}`; // told when the greyed Save is pressed
  const body = JSON.stringify({ id: preset.id, name, stages, categories: cats, sampling, needsCoa: coa, checks, itemIds: tagged.map((i) => i.id) });

  return (
    <Form action={action} intents={{ draft: draftAction, remove: removeAction }} className="space-y-4">
      <input type="hidden" name="payload" value={body} /><input type="hidden" name="back" value={back} />{preset.id && <input type="hidden" name="id" value={preset.id} />}
      {/* Measured by its own width, not the window's: the left panels take their share, and can be closed. */}
      <div className="@container"><div className="grid grid-cols-1 gap-4 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:items-start @6xl:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="min-w-0 space-y-4">
          <SetupCard n={1} title="Name and stage">
            <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-[minmax(0,1fr)_18rem]">
              <label className={fieldLabel}>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Resin, natural PP" className={cn(inputCls, "mt-0")} /></label>
              <div className={fieldLabel}><span aria-hidden>Stage</span>
                <MultiSelect label="Stage" hideLabel names all="Choose the stage" noun="stages" options={PRESET_STAGES.map((x) => ({ value: x.key, label: x.label }))} value={stages}
                  onChange={(v) => { const s = PRESET_STAGES.find((x) => v.includes(x.key) !== stages.includes(x.key)); if (!v.length) setStages([]); else if (s) pickStage(s.key); }} />
              </div>
            </div>
          </SetupCard>

          {/* The other stages check finished goods, so there is nothing to choose. */}
          {iqc && <SetupCard n={2} title="Part Type" beside={
            <div role="group" aria-label="Part Type" className="flex flex-wrap gap-2">
              {kinds.filter((c) => cats.includes(c) || items.some((i) => i.category === c)).map((c) => <TickChip key={c} on={cats.includes(c)} toggle={() => setCats(cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c])}>{itemType(c).name}</TickChip>)}
            </div>} />}

          <SetupCard n={iqc ? 3 : 2} title="How much to check" right={iqc && <div className="-my-1.5"><Tick on={coa} set={setCoa}>Mandatory COA</Tick></div>}>
            {/* One row, every part of it 48px high, so the dropdown stays where it is whatever is chosen. */}
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2 *:min-h-12">
              <div className="flex w-full items-center @2xl:w-64"><PickOne label="How much to check" value={how} onPick={setHow} options={HOW} /></div>
              {how === "fixed" && <label className={besideCls}>Pieces from every lot<input type="number" min={1} step={1} value={pieces} onChange={(e) => setPieces(e.target.value)} className={cn(inputCls, "mt-0 w-28")} /></label>}
              {how === "pct" && <label className={besideCls}>% of the lot<input type="number" min={0} max={100} step="any" value={pct} onChange={(e) => setPct(e.target.value)} className={cn(inputCls, "mt-0 w-28")} /></label>}
              {how === "aql" && <>
                <span className={besideCls}>Inspection level<Segmented label="Inspection level" value={level} onPick={setLevel} options={AQL_LEVELS.map((l) => ({ key: l, label: l }))} /></span>
                <span className={besideCls}>AQL<Segmented label="AQL" value={String(aql) as "1"} onPick={(v) => setAql(Number(v) as typeof aql)} options={AQL_VALUES.map((a) => ({ key: String(a) as "1", label: String(a) }))} /></span>
              </>}
              <p className="content-center text-[15px] text-ink-2">In a lot of {EXAMPLE}: <b className="font-semibold text-ink">{sampleOf(sampling, { qty: EXAMPLE, uom: "NOS" }).text}</b></p>
            </div>
          </SetupCard>

          <SetupCard n={iqc ? 4 : 3} title="The checks" right={others.length > 0 && (
            <div className="-my-1 w-full sm:w-72"><PickOne label="Copy checks from another preset" placeholder="Copy checks from a preset" value="" options={others.map((o) => ({ value: o.id, label: o.name, hint: `${stagesText(o.stages)}, ${o.checks.length} ${o.checks.length === 1 ? "check" : "checks"}` }))}
              onPick={(id) => { const from = others.find((o) => o.id === id); if (from) setRows([...rows, ...from.checks.filter((c) => !rows.some((r) => r.label.trim().toLowerCase() === c.label.toLowerCase())).map((c) => fresh({ ...toRow(c), key: newKey(next.current++) }))]); }} /></div>
          )}>
            <ol className="space-y-3">
              {rows.map((r, i) => (
                <li key={r.key} className="space-y-3 rounded-[10px] border border-line p-3 md:p-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span aria-hidden className="flex size-8 flex-none items-center justify-center rounded-full bg-surface-sunken text-[15px] font-semibold">{i + 1}</span>
                    <CheckNameBox label={`Name of check ${i + 1}`} value={r.label} onType={(label) => edit(r.key, { label })} onPick={(d) => edit(r.key, { ...toRow(d.check), key: r.key })}
                      options={defaults} stages={stages} used={rows.filter((x) => x.key !== r.key).map((x) => x.label)} start={r.key === added} />
                    <TypePicker label={`How check ${i + 1} is answered`} value={r.type} onPick={(type) => edit(r.key, { type })} className="w-auto min-w-32 flex-1 sm:w-44 sm:flex-none" />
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
          </SetupCard>

          <SetupCard n={iqc ? 5 : 4} title="Tag it to items" note={cats.length && stages.length ? `${tagged.length} of ${forStage.length} items follow it. The inspector sees these checks at every lot of theirs.` : stages.length ? "Choose the part type first." : "Choose the stage first."}
            right={(without.length > 0 || tagged.length > 1) && <span className="flex flex-wrap gap-1">
              {without.length > 0 && <button type="button" onClick={() => pick(without.map((i) => i.id), true)} className={actionButton("soft")}>Add all without a preset ({without.length})</button>}
              {tagged.length > 1 && <button type="button" onClick={() => setPicked(new Set())} className={actionButton("text")}>Clear</button>}
            </span>}>
            {forStage.length > 0 && <TagItems key={cats.join()} items={forStage.map((i) => ({ ...i, note: noteOf(i) }))} picked={picked} pick={pick} />}
          </SetupCard>
        </div>

        <div className="min-w-0 @4xl:sticky @4xl:top-28 @4xl:max-h-[calc(100dvh-8rem)] @4xl:overflow-y-auto">
          <SetupCard title="Summary"><Summary saved={!!preset.id && !preset.draft} stages={stages} cats={cats} sampling={samplingText(sampling)} coa={coa} tagged={tagged}>
            <Preview checks={checks} text={sampleOf(sampling, { qty: EXAMPLE, uom: "NOS" }).text} />
          </Summary></SetupCard>
        </div>
      </div></div>
      {asking ? (
        <div className="sticky bottom-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[10px] border border-danger-ink bg-danger-bg px-4 py-3.5 max-md:static md:px-6">
          <button disabled hidden /> {/* The form's first submit button, so Enter in a field never removes the preset. */}
          <p role="status" className="min-w-0 flex-[1_1_18rem] text-[15px]"><b className="font-semibold">Remove {preset.name}?</b> {preset.itemIds.length > 0 && `${preset.itemIds.length} ${preset.itemIds.length === 1 ? "item goes" : "items go"} back to the standard checks. `}This can&apos;t be undone. Old QC reports keep what was checked.</p>
          <div className="flex flex-wrap gap-2"><button type="button" autoFocus onClick={() => setAsking(false)} className={actionButton("text")}>Keep it</button><button name="intent" value="remove" formNoValidate className={actionButton("risk")}>Yes, remove it</button></div>
        </div>
      ) : <SetupFoot>
        {preset.id && <button type="button" aria-label="Remove this preset" title="Remove this preset" onClick={() => setAsking(true)} className={actionButton("risk", "flex-none! px-3")}><Trash2 size={20} aria-hidden /></button>}
        {(preset.draft || !preset.id) && <button name="intent" value="draft" formNoValidate className={actionButton("soft")}>Save as draft</button>}
        <ReasonButton why={missing} className={actionButton("main", cn("min-w-36", missing && "opacity-50 hover:bg-primary hover:shadow-none active:scale-100"))}>Save preset</ReasonButton>
      </SetupFoot>}
    </Form>
  );
}
