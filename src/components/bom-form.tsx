"use client";

import { ExplainField } from "@/components/info-tip";
import type { FormAction } from "@/lib/action-result";
import { Form } from "@/components/form";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ReasonButton } from "@/components/notice";
import { AlertTriangle, Minus, Plus } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { inputCls } from "@/components/flash";
import { addCls, fieldLabel, SetupCard, SetupFoot } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import { NewItemCard } from "@/components/new-item-card";
import { MultiSelect } from "@/components/ui/multi-select";
import { BOM_STAGES, isBlend, kindForCategory, stageFor, stageLabel, validateAlternates, validateBomLines, type BomAltInput, type BomLineInput, type BomLineKind, type BomStage } from "@/server/services/bom-math";
import type { MachineRate } from "@/lib/run-time";
import { StandIns, type AltState, type StandInFor, type StandInGroup } from "@/components/bom/stand-ins";
import { IqcPill, QcStrip, type QcPresets } from "@/components/bom/qc-strip";
import type { PresetStage } from "@/lib/qc-presets";

// The BOM editor, three numbered cards: the part, its default recipe (one row per material, the blend rules checked live), and the
// stand-ins the BOM allows with how much of each (components/bom/stand-ins.tsx). Rows post as repeated `itemId` and `value` fields (a percentage for
// resin and masterbatch, a quantity per part for inserts and packaging) and `stage`: when the material is needed. Only moulding materials
// hold up moulding; assembly and packaging ones are needed after First QC.

export interface BomItem { id: string; code: string; name: string; uom: string; category: string; polymerGrade: string | null; maxRegrindPct: number | null; /** Its IQC preset; null: none. */ iqc?: string | null }
export interface BomInitial {
  fgItemId?: string; mouldId?: string; partWeightG?: number; secPerPart?: number; lines: { itemId: string; value: number; supplierId?: string | null; stage?: BomStage | null }[];
  model?: string; defaultQty?: number | null; customerIds?: string[];
  alternates?: ({ kind: "GRADE"; forItemId: string; gradeId: string; maxPct?: number | null } | { kind: "REGRIND"; forItemId: string; itemId: string; maxPct: number })[];
}

interface Row { key: number; cat: string; itemId: string; value: string; supplierId: string; stage: BomStage | "" } // "": the kind's usual step

// What each kind of material is called, how it is measured, and the colour of its dot and of the blend bar.
const KINDS: { cat: string; kind: BomLineKind; label: string; add: string; dot: string; unit: string }[] = [
  { cat: "RM_RESIN", kind: "RESIN", label: "Resin", add: "Resin", dot: "bg-primary", unit: "% by weight" },
  { cat: "RM_MASTERBATCH", kind: "MASTERBATCH", label: "Masterbatch", add: "Masterbatch", dot: "bg-ink", unit: "% by weight" },
  { cat: "BOP", kind: "BOP", label: "Insert / BOP", add: "Insert / BOP", dot: "bg-warn-ink", unit: "per part" },
  { cat: "PACKAGING", kind: "PACKAGING", label: "Packing", add: "Packing", dot: "bg-ok", unit: "per good part" },
];
const BY_CAT = new Map(KINDS.map((k) => [k.cat, k]));

const g = (n: number) => `${(Math.round(n * 1000) / 1000).toLocaleString()} g`;
const pct = (n: number) => `${Math.round(n * 1000) / 1000}%`;

export function BomForm({ action, fgItems: fgProp, moulds, items: itemsProp, suppliers, canAddItems, initial, back, requested, groups = [], canGroups = false, qcOf = {}, canPresets = false, cancel, customers = [], prices = [], withBom = [], pickExisting, draftAction, draftId, canSetup = canAddItems }: {
  action: FormAction;
  draftAction?: FormAction; // "Save as draft": keeps what is typed, unchecked, to finish later
  draftId?: string; // the draft this editor was opened from: saving the BOM (or the draft again) replaces it
  withBom?: string[]; // finished parts that have a BOM already
  pickExisting?: string; // New BOM: picking one of those opens this address + the part's id, which fills the form with its BOM
  customers?: { id: string; code: string; name: string }[]; // who the part can be made for; a BOM can be for several
  prices?: { itemId: string; supplierId: string }[]; // supplier prices on file: those suppliers are offered first for a material
  groups?: StandInGroup[]; // equivalent groups: the ones of this BOM's materials are offered as stand-ins
  qcOf?: Record<string, QcPresets>; // the QC presets of every finished part
  canPresets?: boolean; // may change them in Materials
  canGroups?: boolean; // may open Equivalent groups
  cancel?: React.ReactNode;
  fgItems: { id: string; code: string; name: string }[];
  moulds: { id: string; code: string; name: string; cavities: number; rates: MachineRate[] }[]; // parts per hour: default, then machines with their own (Moulds & Machines)
  items: BomItem[];
  suppliers: { id: string; name: string }[];
  canAddItems: boolean; // may create new parts and materials (Materials, or BOM editing: then with a code and name only)
  canSetup?: boolean; // may also set their stock levels and supplier price (Materials); else the admin completes them from their list
  initial?: BomInitial;
  requested?: { id: string; code: string; name: string; have: boolean }; // a BOM the planner asked for; `have`: the part exists already
  back: string; // where the page returns on an error, so the editor stays open
}) {
  // Parts and materials created from inside this form join the lists straight away, without a reload that would lose the BOM.
  const [added, setAdded] = useState<BomItem[]>([]);
  const [addedFg, setAddedFg] = useState<{ id: string; code: string; name: string }[]>([]);
  const items = [...itemsProp, ...added];
  const fgItems = [...fgProp, ...addedFg];
  const router = useRouter();
  const [fgId, setFgId] = useState(initial?.fgItemId ?? "");
  const hasBom = new Set(withBom);
  const loaded = !!initial?.fgItemId && hasBom.has(initial.fgItemId) && (initial.lines?.length ?? 0) > 0; // filled in from that part's BOM
  const pickPart = (id: string) => {
    // A part with a BOM brings it in; leaving a part whose BOM was brought in starts the new part afresh instead of copying it unseen.
    if (pickExisting && id && (hasBom.has(id) || loaded)) router.replace(`${pickExisting}${id}`, { scroll: false });
    else setFgId(id);
  };
  const [adding, setAdding] = useState<{ cat: string; rowKey?: number; lock: boolean } | null>(null);
  const [note, setNote] = useState("");
  const byId = new Map(items.map((i) => [i.id, i]));
  const [{ rows }, setState] = useState(() => {
    const seeded = (initial?.lines ?? []).map((l, i) => ({ key: i, cat: byId.get(l.itemId)?.category ?? "", itemId: l.itemId, value: String(l.value), supplierId: l.supplierId ?? "", stage: (l.stage ?? "") as Row["stage"] }));
    return { next: seeded.length || 1, rows: seeded.length ? seeded : [{ key: 0, cat: "RM_RESIN", itemId: "", value: "", supplierId: "", stage: "" as const }] };
  });
  const [customerIds, setCustomerIds] = useState<string[]>(initial?.customerIds ?? []);
  const [weight, setWeight] = useState(initial?.partWeightG ? String(initial.partWeightG) : "");
  // How fast the part is made belongs to the mould and machine (Moulds & Machines run times), not the BOM: shown here, not typed.
  const [mouldId, setMouldId] = useState(initial?.mouldId ?? moulds[0]?.id ?? "");
  const rates = moulds.find((m) => m.id === mouldId)?.rates ?? [];
  const [alts, setAlts] = useState<AltState>(() => ({
    grades: (initial?.alternates ?? []).flatMap((a) => (a.kind === "GRADE" ? [`${a.forItemId}|${a.gradeId}`] : [])),
    regrind: (initial?.alternates ?? []).flatMap((a, i) => (a.kind === "REGRIND" ? [{ key: i + 1, forItemId: a.forItemId, itemId: a.itemId, pct: String(a.maxPct) }] : [])),
    limits: Object.fromEntries((initial?.alternates ?? []).flatMap((a) => (a.kind === "GRADE" && a.maxPct != null ? [[a.forItemId, String(a.maxPct)]] : []))),
  }));
  type St = { next: number; rows: Row[] };
  const change = (f: (s: St) => St) => setState((s) => f(s));
  const add = (cat = "") => change((s) => ({ next: s.next + 1, rows: [...s.rows, { key: s.next, cat, itemId: "", value: "", supplierId: "", stage: "" }] }));
  // Suppliers with a price on file for an item: the ones a PO can go to, so they are offered first and the only one is picked for you.
  const pricedFor = (itemId: string) => new Set(prices.filter((p) => p.itemId === itemId).map((p) => p.supplierId));
  const firstSupplier = (itemId: string) => { const s = suppliers.filter((x) => pricedFor(itemId).has(x.id)); return s.length === 1 ? s[0].id : ""; };
  const remove = (key: number) => change((s) => (s.rows.length > 1 ? { ...s, rows: s.rows.filter((r) => r.key !== key) } : s));
  const later = (it: BomItem, setupNeeded: boolean) => setupNeeded ? ` The admin adds its stock levels and supplier price later: it is on their list in Materials.` : "";
  const created = (it: BomItem, setupNeeded: boolean) => {
    const rowKey = adding?.rowKey;
    setAdded((a) => [...a, it]);
    if (rowKey !== undefined) change((st) => ({ ...st, rows: st.rows.map((r) => (r.key === rowKey ? { ...r, cat: it.category, itemId: it.id } : r)) }));
    else change((st) => ({ next: st.next + 1, rows: [...st.rows, { key: st.next, cat: it.category, itemId: it.id, value: "", supplierId: "", stage: "" }] }));
    setAdding(null);
    setNote(`Created ${it.code}. It is in the item master now, so Stores tracks it.${later(it, setupNeeded) || " It can be put on a PO."}`);
  };
  const set = (key: number, patch: Partial<Omit<Row, "key">>) => change((s) => ({ ...s, rows: s.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));

  // A material can be on the BOM once per stage (a screw moulded in, and the same screw fitted at assembly).
  const kindOf = (itemId: string) => { const it = byId.get(itemId); return it ? kindForCategory(it.category) : undefined; };
  const stageOfRow = (r: Row) => { const k = kindOf(r.itemId); return k ? stageFor(k, r.stage || undefined) : (r.stage || "MOULDING"); };
  const stagesOf = (itemId: string, exceptKey: number) => rows.filter((r) => r.key !== exceptKey && r.itemId === itemId).map(stageOfRow);
  /** Why an item can't go on this row: resin and masterbatch only once; anything else once at every stage. */
  const taken = (itemId: string, r: Row) => {
    if (itemId === r.itemId) return "";
    const on = stagesOf(itemId, r.key), k = kindOf(itemId);
    if (!on.length || !k) return "";
    if (isBlend(k) || on.length >= BOM_STAGES.length) return " (already used)";
    return ` (also at ${on.map(stageLabel).join(", ").toLowerCase()})`;
  };
  const blocked = (itemId: string, r: Row) => taken(itemId, r) === " (already used)";
  /** Picking a material already on the BOM at this row's stage moves the row to a stage it isn't on yet. */
  const pick = (r: Row, itemId: string) => {
    const k = kindOf(itemId), on = stagesOf(itemId, r.key);
    const want = k ? stageFor(k, r.stage || undefined) : "MOULDING";
    const stage = k && !isBlend(k) && on.includes(want) ? (BOM_STAGES.find((s) => !on.includes(s.key))?.key ?? r.stage) : r.stage;
    set(r.key, { itemId, supplierId: firstSupplier(itemId), stage });
  };
  const w = Number(weight);

  // The same rules the server applies on save, run on what is typed so far.
  const lines: BomLineInput[] = [];
  for (const r of rows) {
    const it = byId.get(r.itemId);
    const kind = it && kindForCategory(it.category);
    if (!it || !kind) continue;
    const v = Number(r.value);
    const stage = stageFor(kind, r.stage || undefined);
    lines.push(isBlend(kind) ? { itemId: it.id, kind, stage, pct: Number.isFinite(v) && r.value !== "" ? v : undefined } : { itemId: it.id, kind, stage, qtyPerPart: Number.isFinite(v) && r.value !== "" ? v : undefined });
  }
  const sum = (kind: BomLineKind) => lines.filter((l) => l.kind === kind).reduce((a, l) => a + (l.pct ?? 0), 0);
  const virgin = sum("RESIN"), mb = sum("MASTERBATCH");
  const total = virgin + mb;
  const errors = validateBomLines(lines);
  // Alternates of materials no longer in the recipe are dropped; the rest are checked as the server will.
  const inRecipe = new Set(lines.map((l) => l.itemId));
  const approved = new Set(groups.flatMap((x) => x.grades.filter((y) => y.approved).map((y) => y.id))); // a decision taken back: it can't be saved
  const limitOf = (itemId: string) => { const v = alts.limits[itemId]; return v === undefined || Number(v) === 100 ? null : Number(v); };
  const altInput: BomAltInput[] = [
    ...alts.grades.map((k) => k.split("|")).filter(([f, id]) => inRecipe.has(f) && approved.has(id)).map(([forItemId, gradeId]) => ({ kind: "GRADE" as const, forItemId, gradeId, maxPct: limitOf(forItemId) })),
    ...alts.regrind.filter((r) => r.itemId && inRecipe.has(r.forItemId)).map((r) => ({ kind: "REGRIND" as const, forItemId: r.forItemId, itemId: r.itemId, maxPct: Number(r.pct) || 0 })),
  ];
  errors.push(...validateAlternates(lines, altInput, (id) => byId.get(id)?.maxRegrindPct ?? undefined));
  if (alts.regrind.some((r) => !r.itemId)) errors.push("Choose the regrind for each regrind row, or remove the row.");
  const ready = errors.length === 0 && w > 0;
  const gap = Math.round((100 - total) * 1000) / 1000, full = Math.abs(gap) < 0.01;
  const started = rows.some((r) => r.itemId || r.value);

  // The checks this recipe's part goes through: Final QC only when something is fitted at assembly.
  const stages: PresetStage[] = ["FIRST_QC", ...(lines.some((l) => l.stage === "ASSEMBLY") ? ["FINAL_QC" as const] : []), "PDI"];
  const partId = fgId || "", materials: StandInFor[] = [];
  for (const l of lines) {
    const it = byId.get(l.itemId)!, k = BY_CAT.get(it.category), seen = materials.find((m) => m.itemId === it.id);
    const perPart = l.pct !== undefined ? (w > 0 ? (l.pct / 100) * w : null) : isBlend(l.kind) ? null : l.qtyPerPart ?? null;
    if (seen) { seen.perPart = (seen.perPart ?? 0) + (perPart ?? 0); continue; } // the same material at a second stage
    materials.push({
      itemId: it.id, word: (k?.label ?? "material").toLowerCase(), label: `${it.code} · ${it.name}`, perPart, unit: isBlend(l.kind) ? "g" : it.uom === "NOS" ? "pcs" : it.uom.toLowerCase(), grade: it.polymerGrade,
      ...(l.kind === "RESIN" && { resin: { pct: l.pct ?? 0, maxRegrind: it.maxRegrindPct } }),
    });
  }

  const supplierOptions = (itemId: string) => {
    const priced = pricedFor(itemId), on = suppliers.filter((x) => priced.has(x.id)), off = suppliers.filter((x) => !priced.has(x.id));
    return <>
      {on.length > 0 && <optgroup label="Price on file">{on.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
      {off.length > 0 && <optgroup label={on.length ? "Other suppliers (no price yet)" : "No price on file yet"}>{off.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
    </>;
  };
  const field = cn(inputCls, "mt-0 min-h-12 md:min-h-12"), cellName = "mb-1 block text-sm font-medium text-ink-2 @5xl:sr-only";
  const textLink = "cursor-pointer text-sm font-semibold text-primary-ink underline-offset-2 hover:underline";

  return (
    <Form action={action} intents={draftAction ? { draft: draftAction } : undefined} className="space-y-4">
      <input type="hidden" name="back" value={back} />
      {draftId && <input type="hidden" name="draftId" value={draftId} />}
      {requested && <input type="hidden" name="requestId" value={requested.id} />}
      {partId && <QcStrip title="QC for this part" qc={{ stages, presets: qcOf[partId] ?? {} }} itemId={partId} edit={canPresets} />}

      <SetupCard n={1} title="Part">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {requested ? (
            <label className={fieldLabel}>{requested.have ? "Finished part" : "New finished part"} {requested.code}
              <input name="partName" required maxLength={120} readOnly={requested.have} defaultValue={requested.name} aria-label="Part name" className={field} />
            </label>
          ) : <label className={fieldLabel}>
            <span className="flex items-baseline justify-between gap-2">Finished part
              {canAddItems && <button type="button" onClick={() => setAdding({ cat: "FG", lock: true })} className={textLink}>New part…</button>}
            </span>
            <select name="fgItemId" required value={fgId} onChange={(e) => pickPart(e.target.value)} className={field}>
              <option value="">{fgItems.length === 0 ? "No finished parts yet" : "Choose a part"}</option>
              {fgItems.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}{pickExisting && hasBom.has(i.id) ? " (has a BOM)" : ""}</option>)}
            </select>
          </label>}
          <label className={fieldLabel}>Mould
            <select name="mouldId" required value={mouldId} onChange={(e) => setMouldId(e.target.value)} className={field}>
              {moulds.map((m) => <option key={m.id} value={m.id}>{m.name && m.name !== m.code ? `${m.name} (${m.code})` : m.code} · {m.cavities} {m.cavities === 1 ? "cavity" : "cavities"}</option>)}
            </select>
          </label>
          {customers.length > 0 && <div className="[&>div]:text-[15px] [&>div]:font-medium">
            <MultiSelect label="Customers" all="No customer yet" noun="customers" options={customers.map((c) => ({ value: c.id, label: c.name }))} value={customerIds} onChange={setCustomerIds} />
            {customerIds.map((id) => <input key={id} type="hidden" name="customerId" value={id} />)}
          </div>}
          <ExplainField word="Net part weight (g)"><label className={fieldLabel}>Net part weight (g)
            <input name="partWeightG" type="number" step="any" min="0" required value={weight} onChange={(e) => setWeight(e.target.value)} className={field} />
          </label></ExplainField>
          <label className={fieldLabel}>Model / project
            <input name="model" maxLength={60} defaultValue={initial?.model ?? ""} placeholder="Such as Sierra" className={field} />
          </label>
          <ExplainField word="Parts to make (default)"><label className={fieldLabel}>Parts to make (default)
            <input name="defaultQty" type="number" step="1" min="1" inputMode="numeric" defaultValue={initial?.defaultQty ?? ""} placeholder="1000" className={field} />
          </label></ExplainField>
        </div>
        <p className="mt-4 text-[15px] text-ink-2">
          {rates.length === 0 ? <span className="text-warn-ink">This mould has no run time yet. Set it under Moulds &amp; Machines.</span>
            : <>{rates.map((r, i) => <span key={r.machine ?? "any"}>{i > 0 && ", "}<b className="font-semibold text-ink tabular-nums">{r.perHour.toLocaleString("en-IN")}</b>{i === 0 && " parts an hour"}{r.machine !== null ? ` on ${r.machine}` : rates.length > 1 ? " by default" : ""}</span>)}, from the mould&apos;s run times in Moulds &amp; Machines.</>}
        </p>
        {adding?.cat === "FG" && (
          <div className="mt-4"><NewItemCard cat="FG" lockType suppliers={suppliers} canSetup={canSetup} onCancel={() => setAdding(null)}
            onCreated={(it, setupNeeded) => { setAddedFg((a) => [...a, { id: it.id, code: it.code, name: it.name }]); setFgId(it.id); setAdding(null); setNote(`Created ${it.code}.${setupNeeded ? " The admin sets its stock levels later: it is on their list in Materials." : " Stores will track its stock against the levels you set."}`); }} /></div>
        )}
      </SetupCard>

      <SetupCard n={2} title="Recipe" note="Resin and masterbatch in % of the weight, 100% together. Inserts and packing per part; one used at two steps goes on two lines.">
        <div className="@container space-y-3">
          <div aria-hidden className="hidden gap-3 px-3 text-sm font-semibold text-ink-2 @5xl:grid @5xl:grid-cols-[7.5rem_minmax(0,1fr)_9rem_8.5rem_10.5rem_8rem_2.75rem]">
            <span>Type</span><span>Material</span><span>Supplier</span><span>Needed for</span><span>Amount</span><span>IQC preset</span><span />
          </div>
          <ol className="space-y-2">
            {rows.map((r, i) => {
              const it = byId.get(r.itemId), k = BY_CAT.get(it?.category ?? r.cat), blend = k ? isBlend(k.kind) : true, v = Number(r.value);
              const kind = it ? kindForCategory(it.category) : k?.kind, stage = kind ? stageFor(kind, r.stage || undefined) : (r.stage || "MOULDING");
              const options = r.cat ? items.filter((x) => x.category === r.cat || x.id === r.itemId) : items;
              return (
                <li key={r.key} className="grid grid-cols-2 items-end gap-x-3 gap-y-3 rounded-[10px] bg-surface-sunken p-3 @2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)] @5xl:grid-cols-[7.5rem_minmax(0,1fr)_9rem_8.5rem_10.5rem_8rem_2.75rem] @5xl:items-center">
                  <span className="col-span-2 flex items-center justify-between gap-2 @2xl:col-span-3 @5xl:col-span-1">
                    <span className="flex items-center gap-2 text-[15px] font-semibold"><span aria-hidden className={cn("size-3 flex-none rounded-full", k?.dot ?? "bg-border-strong")} /><span className="sr-only">{i + 1}. </span>{k?.label ?? "Material"}</span>
                    <ReasonButton type="button" onClick={() => remove(r.key)} why={rows.length === 1 && "A BOM needs at least one material."} aria-label={`Remove material ${i + 1}`}
                      className="flex size-11 flex-none cursor-pointer items-center justify-center rounded-[10px] border border-border-strong bg-surface text-danger-ink hover:bg-danger-bg aria-disabled:cursor-default aria-disabled:opacity-40 @5xl:hidden"><Minus size={18} aria-hidden /></ReasonButton>
                  </span>

                  <label className="col-span-2 block min-w-0 @2xl:col-span-1"><span className={cellName}>Material</span>
                    <select name="itemId" required value={r.itemId} title={it ? `${it.code} · ${it.name}` : undefined} onChange={(e) => pick(r, e.target.value)} className={field}>
                      <option value="">Choose {r.cat ? (BY_CAT.get(r.cat)?.label ?? "").toLowerCase() : "a material"}</option>
                      {r.cat ? options.map((x) => <option key={x.id} value={x.id} disabled={blocked(x.id, r)}>{x.code} · {x.name}{taken(x.id, r)}</option>)
                        : KINDS.map((kk) => (
                          <optgroup key={kk.cat} label={`${kk.label} (${kk.unit})`}>
                            {items.filter((x) => x.category === kk.cat).map((x) => <option key={x.id} value={x.id} disabled={blocked(x.id, r)}>{x.code} · {x.name}{taken(x.id, r)}</option>)}
                          </optgroup>
                        ))}
                    </select>
                    {canAddItems && !it && <button type="button" onClick={() => setAdding({ cat: r.cat || "RM_RESIN", rowKey: r.key, lock: !!r.cat })} className={cn(textLink, "mt-1")}>Not in the list? Add it</button>}
                  </label>

                  <label className="block min-w-0"><span className={cellName}>Supplier</span>
                    <select name="supplierId" value={r.supplierId} onChange={(e) => set(r.key, { supplierId: e.target.value })} className={field}><option value="">Any</option>{supplierOptions(r.itemId)}</select>
                  </label>

                  <label className="block min-w-0"><span className={cellName}>Needed for</span>
                    {blend ? <>
                      {/* Resin and masterbatch go into the shot: always moulding. */}
                      <input type="hidden" name="stage" value="MOULDING" />
                      <span className="flex min-h-12 items-center px-1 text-[15px] text-ink-2">{stageLabel("MOULDING")}</span>
                    </> : (
                      <select name="stage" value={stage} onChange={(e) => set(r.key, { stage: e.target.value as BomStage })} className={field}>
                        {BOM_STAGES.map((s) => { const used = !!r.itemId && stagesOf(r.itemId, r.key).includes(s.key); return <option key={s.key} value={s.key} disabled={used}>{s.label}{used ? " (on another line)" : ""}</option>; })}
                      </select>
                    )}
                  </label>

                  <label className="block min-w-0"><span className={cellName}>{blend ? "Percentage" : "Quantity per part"}</span>
                    <span className="flex items-center gap-2">
                      <input name="value" type="number" required step="any" min="0" max={blend ? 100 : undefined} inputMode="decimal" placeholder={blend ? "0" : "1"} value={r.value} onChange={(e) => set(r.key, { value: e.target.value })} className={cn(field, "w-21 flex-none px-2.5 text-right")} />
                      <span className="text-sm leading-tight text-ink-2">{blend ? <>%{w > 0 && v > 0 && <span className="whitespace-nowrap"> · {g((v / 100) * w)}</span>}</> : `${it ? (it.uom === "NOS" ? "pcs" : it.uom.toLowerCase()) : ""} per part`}</span>
                    </span>
                  </label>

                  <div className="min-w-0"><span className={cellName}>IQC preset</span>
                    {it ? <IqcPill name={it.iqc} category={it.category} /> : <span className="text-sm text-ink-3">—</span>}
                  </div>

                  <ReasonButton type="button" onClick={() => remove(r.key)} why={rows.length === 1 && "A BOM needs at least one material."} aria-label={`Remove material ${i + 1}`}
                    className="hidden size-11 flex-none cursor-pointer items-center justify-center rounded-[10px] border border-border-strong bg-surface text-danger-ink hover:bg-danger-bg aria-disabled:cursor-default aria-disabled:opacity-40 @5xl:flex"><Minus size={18} aria-hidden /></ReasonButton>
                </li>
              );
            })}
          </ol>

          {adding && adding.cat !== "FG" && <NewItemCard key={`${adding.rowKey ?? "x"}-${adding.cat}`} cat={adding.cat} lockType={adding.lock} suppliers={suppliers} canSetup={canSetup} forPart={fgItems.find((x) => x.id === fgId)?.code ?? requested?.code} onCancel={() => setAdding(null)} onCreated={created} />}
          {note && <p role="status" className="rounded-[10px] bg-ok-bg px-4 py-3 text-[15px] text-ok-ink">{note}</p>}

          <div className="flex flex-wrap gap-2">
            {KINDS.map((k) => <button key={k.cat} type="button" onClick={() => add(k.cat)} className={addCls}><Plus size={16} aria-hidden /> {k.add}</button>)}
            {canAddItems
              ? <button type="button" onClick={() => setAdding({ cat: "RM_RESIN", lock: false })} className={actionButton("text")}>New material, not in the system</button>
              : <span className="flex min-h-11 items-center text-sm text-ink-2">New materials are added by an admin under Materials.</span>}
          </div>

          <section aria-live="polite" aria-label="Blend check" className={cn("space-y-2 rounded-[10px] px-4 py-3", full ? "bg-ok-bg" : "bg-warn-bg")}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div aria-hidden className="flex h-3 flex-[1_1_16rem] overflow-hidden rounded-full bg-surface"><span className="bg-primary" style={{ width: `${Math.min(virgin, 100)}%` }} /><span className="bg-ink" style={{ width: `${Math.min(mb, 100)}%` }} /></div>
              <p className={cn("text-[15px] font-semibold", full ? "text-ok-ink" : "text-warn-ink")}>Resin {pct(virgin)}{mb > 0 && ` + Masterbatch ${pct(mb)}`} = {pct(total)}{!full && (gap > 0 ? `. Add ${pct(gap)} more` : `. ${pct(-gap)} too much`)}</p>
            </div>
          </section>
        </div>
      </SetupCard>

      <SetupCard n={3} title="Stand-ins" note="What the store may give instead, and how much.">
        <StandIns materials={materials} groups={groups} regrinds={items.filter((i) => i.category === "REGRIND")} state={alts} onChange={setAlts} canGroups={canGroups} />
      </SetupCard>

      {errors.length > 1 && started && (
        <ul className="space-y-1 rounded-[10px] bg-warn-bg px-4 py-3 text-[15px] text-warn-ink">
          {errors.map((e) => <li key={e} className="flex items-start gap-2"><AlertTriangle size={16} className="mt-1 flex-none" aria-hidden />{e}</li>)}
        </ul>
      )}

      <SetupFoot problem={ready ? null : !(w > 0) ? "Enter the net part weight." : started ? errors[0] : "Add the recipe."} told="Ready. Only stand-ins QA approved can be issued.">
        {cancel}
        {draftAction && <button name="intent" value="draft" formNoValidate className={actionButton("soft")}>Save as draft</button>}
        <button className={actionButton("main")} disabled={fgItems.length === 0 && !requested || !ready}>Save BOM</button>
      </SetupFoot>
    </Form>
  );
}
