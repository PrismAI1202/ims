"use client";

import { ExplainField } from "@/components/info-tip";
import type { FormAction } from "@/lib/action-result";
import { Form } from "@/components/form";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ReasonButton } from "@/components/notice";
import { AlertTriangle, Check, Minus, Plus } from "lucide-react";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { NewItemCard } from "@/components/new-item-card";
import { MultiSelect } from "@/components/ui/multi-select";
import { BOM_STAGES, isBlend, kindForCategory, stageFor, stageLabel, validateAlternates, validateBomLines, type BomAltInput, type BomLineInput, type BomLineKind, type BomStage } from "@/server/services/bom-math";
import type { MachineRate } from "@/lib/run-time";
import { BomAlternates, type AltState, type ApprovedGrade } from "@/components/bom/bom-alternates";

// The BOM editor: the default recipe as one numbered, colour-coded card per material, with the blend rules checked live, then the
// alternates the BOM allows (components/bom/bom-alternates.tsx). Rows post as repeated `itemId` and `value` fields (a percentage for
// resin and masterbatch, a quantity per part for inserts and packaging) and `stage`: when the material is needed. Only moulding materials
// hold up moulding; assembly and packaging ones are needed after First QC.

export interface BomItem { id: string; code: string; name: string; uom: string; category: string; polymerGrade: string | null; maxRegrindPct: number | null }
export interface BomInitial {
  fgItemId?: string; mouldId?: string; partWeightG?: number; secPerPart?: number; lines: { itemId: string; value: number; supplierId?: string | null; stage?: BomStage | null }[];
  model?: string; defaultQty?: number | null; customerIds?: string[];
  alternates?: ({ kind: "GRADE"; forItemId: string; gradeId: string } | { kind: "REGRIND"; forItemId: string; itemId: string; maxPct: number })[];
}

interface Row { key: number; cat: string; itemId: string; value: string; supplierId: string; stage: BomStage | "" } // "": the kind's usual step

// What each kind of material is called, how it is measured, and the colour that carries through the card, the summary and the BOM list.
const KINDS: { cat: string; kind: BomLineKind; label: string; short: string; add: string; color: string; unit: string }[] = [
  { cat: "RM_RESIN", kind: "RESIN", label: "Resin", short: "RM", add: "Resin", color: "#1D4ED8", unit: "% by weight" },
  { cat: "RM_MASTERBATCH", kind: "MASTERBATCH", label: "Masterbatch", short: "MB", add: "Masterbatch", color: "#15171A", unit: "% by weight" },
  { cat: "BOP", kind: "BOP", label: "Insert / bought-out", short: "BOP", add: "Insert", color: "#7A4E14", unit: "per part" },
  { cat: "PACKAGING", kind: "PACKAGING", label: "Packaging", short: "PKG", add: "Packaging", color: "#1E7A46", unit: "per good part" },
];
const BY_CAT = new Map(KINDS.map((k) => [k.cat, k]));

const g = (n: number) => `${(Math.round(n * 1000) / 1000).toLocaleString()} g`;
const pct = (n: number) => `${Math.round(n * 1000) / 1000}%`;

export function BomForm({ action, fgItems: fgProp, moulds, items: itemsProp, suppliers, canAddItems, initial, back, requested, grades = [], canGroups = false, cancel, customers = [], prices = [], withBom = [], pickExisting, draftAction, draftId, canSetup = canAddItems }: {
  action: FormAction;
  draftAction?: FormAction; // "Save as draft": keeps what is typed, unchecked, to finish later
  draftId?: string; // the draft this editor was opened from: saving the BOM (or the draft again) replaces it
  withBom?: string[]; // finished parts that have a BOM already
  pickExisting?: string; // New BOM: picking one of those opens this address + the part's id, which fills the form with its BOM
  customers?: { id: string; code: string; name: string }[]; // who the part can be made for; a BOM can be for several
  prices?: { itemId: string; supplierId: string }[]; // supplier prices on file: those suppliers are offered first for a material
  grades?: ApprovedGrade[]; // grades QA approved, of any material: the ones of this BOM's materials are offered as alternates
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
  const altInput: BomAltInput[] = [
    ...alts.grades.map((k) => k.split("|")).filter(([f]) => inRecipe.has(f)).map(([forItemId, gradeId]) => ({ kind: "GRADE" as const, forItemId, gradeId })),
    ...alts.regrind.filter((r) => r.itemId && inRecipe.has(r.forItemId)).map((r) => ({ kind: "REGRIND" as const, forItemId: r.forItemId, itemId: r.itemId, maxPct: Number(r.pct) || 0 })),
  ];
  errors.push(...validateAlternates(lines, altInput, (id) => byId.get(id)?.maxRegrindPct ?? undefined));
  if (alts.regrind.some((r) => !r.itemId)) errors.push("Choose the regrind for each regrind row, or remove the row.");
  const regrind = altInput.reduce((a, x) => a + (x.kind === "REGRIND" ? x.maxPct : 0), 0);
  const ready = errors.length === 0 && w > 0;
  const gap = Math.round((100 - total) * 1000) / 1000;

  return (
    <Form action={action} intents={draftAction ? { draft: draftAction } : undefined} className="space-y-4">
      <input type="hidden" name="back" value={back} />
      {draftId && <input type="hidden" name="draftId" value={draftId} />}
      {requested && <input type="hidden" name="requestId" value={requested.id} />}
      <div className="grid gap-3 md:grid-cols-3">
        {requested ? (
          <label className="text-[13px]">{requested.have ? "Finished part" : "New finished part"} {requested.code}
            <input name="partName" required maxLength={120} readOnly={requested.have} defaultValue={requested.name} aria-label="Part name" className={inputCls} />
          </label>
        ) : <label className="text-[13px]">
          <span className="flex items-baseline justify-between gap-2">Finished part
            {canAddItems && <button type="button" onClick={() => setAdding({ cat: "FG", lock: true })} className="cursor-pointer text-xs font-semibold text-accent">New part…</button>}
          </span>
          <select name="fgItemId" required value={fgId} onChange={(e) => pickPart(e.target.value)} className={inputCls}>
            <option value="">{fgItems.length === 0 ? "No finished parts yet" : "— choose a part —"}</option>
            {fgItems.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}{pickExisting && hasBom.has(i.id) ? " (has a BOM)" : ""}</option>)}
          </select>
        </label>}
        <label className="text-[13px]">Model / project
          <input name="model" maxLength={60} defaultValue={initial?.model ?? ""} placeholder="e.g. Sierra" className={inputCls} />
        </label>
        <label className="text-[13px]">Mould
          <select name="mouldId" required value={mouldId} onChange={(e) => setMouldId(e.target.value)} className={inputCls}>
            {moulds.map((m) => <option key={m.id} value={m.id}>{m.name && m.name !== m.code ? `${m.name} (${m.code})` : m.code} · {m.cavities}-cavity</option>)}
          </select>
        </label>
        <ExplainField word="Net part weight (g)"><label className="text-[13px]">Net part weight (g)
          <input name="partWeightG" type="number" step="any" min="0" required value={weight} onChange={(e) => setWeight(e.target.value)} className={inputCls} />
        </label></ExplainField>
        <div className="text-[13px]">
          Parts per hour
          <div className="mt-1 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg border border-border bg-canvas px-3 py-1.5 text-ink-2 md:min-h-10">
            {rates.length === 0 ? <span className="text-warn-ink">No run time yet</span>
              : rates.map((r) => <span key={r.machine ?? "any"} className="whitespace-nowrap"><b className="font-semibold tabular-nums">{r.perHour.toLocaleString("en-IN")}</b> <span className="text-xs text-ink-3">{r.machine === null ? "default" : `on ${r.machine}`}</span></span>)}
          </div>
          <p className="mt-1 text-xs text-ink-3">The mould&apos;s run times, set per machine under Moulds &amp; Machines. The plan uses them.</p>
        </div>
        <ExplainField word="Parts to make (default)"><label className="text-[13px]">Parts to make (default)
          <input name="defaultQty" type="number" step="1" min="1" inputMode="numeric" defaultValue={initial?.defaultQty ?? ""} placeholder="1000" className={inputCls} />
        </label></ExplainField>
        {customers.length > 0 && <div className="[&>div]:font-normal">
          <MultiSelect label="Customers" all="No customer yet" noun="customers" options={customers.map((c) => ({ value: c.id, label: c.name }))} value={customerIds} onChange={setCustomerIds} />
          {customerIds.map((id) => <input key={id} type="hidden" name="customerId" value={id} />)}
        </div>}
      </div>

      {adding?.cat === "FG" && (
        <NewItemCard cat="FG" lockType suppliers={suppliers} canSetup={canSetup} onCancel={() => setAdding(null)}
          onCreated={(it, setupNeeded) => { setAddedFg((a) => [...a, { id: it.id, code: it.code, name: it.name }]); setFgId(it.id); setAdding(null); setNote(`Created ${it.code}.${setupNeeded ? " The admin sets its stock levels later: it is on their list in Materials." : " Stores will track its stock against the levels you set."}`); }} />
      )}

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[13px] font-semibold">Materials</span>
          <span className="text-xs text-ink-3">The default recipe. Resin and masterbatch are % by weight and must total 100%. Inserts and packaging are a quantity per part. Stage says when each is needed: only moulding materials hold up moulding. A material used at two stages goes on two lines.</span>
        </div>

        <ol className="space-y-2.5">
          {rows.map((r, i) => {
            const it = byId.get(r.itemId);
            const k = BY_CAT.get(it?.category ?? r.cat);
            const blend = k ? isBlend(k.kind) : true;
            const v = Number(r.value);
            const kind = it ? kindForCategory(it.category) : k?.kind;
            const stage = kind ? stageFor(kind, r.stage || undefined) : (r.stage || "MOULDING");
            const options = r.cat ? items.filter((x) => x.category === r.cat || x.id === r.itemId) : items;
            return (
              <li key={r.key} className="overflow-hidden rounded-xl border border-border bg-canvas" style={{ borderLeft: `6px solid ${k?.color ?? "#C9C5BC"}` }}>
                <div className="grid items-start gap-x-3 gap-y-2.5 p-3 md:grid-cols-[2rem_minmax(0,1fr)_11rem_8.5rem_9.5rem_6.5rem_2rem]">
                  <div className="flex items-center justify-between gap-2 md:contents">
                    <span className="flex items-center gap-2 md:contents">
                      <span className="flex size-7 flex-none items-center justify-center rounded-full bg-ink font-mono text-xs font-bold text-white md:mt-2.5" aria-hidden>{i + 1}</span>
                      <span className="rounded-md px-2 py-0.5 text-[11px] font-bold text-white md:hidden" style={{ background: k?.color ?? "#6B7280" }}>{k?.label ?? "Material"}</span>
                    </span>
                    <ReasonButton type="button" onClick={() => remove(r.key)} why={rows.length === 1 && "A BOM needs at least one material."} aria-label={`Remove material ${i + 1}`}
                      className="flex size-8 flex-none cursor-pointer items-center justify-center rounded-full bg-danger text-white hover:bg-[#8f1a10] aria-disabled:bg-border aria-disabled:text-ink-3 md:order-last md:mt-1.5">
                      <Minus size={16} strokeWidth={3} aria-hidden />
                    </ReasonButton>
                  </div>

                  <label className="block min-w-0 text-[13px]">
                    <span className="mb-1 hidden items-center gap-1.5 text-[11px] font-bold md:flex" style={{ color: k?.color ?? "#6B7280" }}>{k?.label ?? "Material"}<span className="font-normal text-ink-3">· {k?.unit ?? "choose a material"}</span></span>
                    <span className="mb-1 block text-xs text-ink-3 md:hidden">Material</span>
                    <select name="itemId" required value={r.itemId} onChange={(e) => pick(r, e.target.value)} className={`${inputCls} mt-0`}>
                      <option value="">— choose {r.cat ? (BY_CAT.get(r.cat)?.label ?? "").toLowerCase() : "a material"} —</option>
                      {r.cat ? options.map((x) => <option key={x.id} value={x.id} disabled={blocked(x.id, r)}>{x.code} · {x.name}{taken(x.id, r)}</option>)
                        : KINDS.map((kk) => (
                          <optgroup key={kk.cat} label={`${kk.label} (${kk.unit})`}>
                            {items.filter((x) => x.category === kk.cat).map((x) => <option key={x.id} value={x.id} disabled={blocked(x.id, r)}>{x.code} · {x.name}{taken(x.id, r)}</option>)}
                          </optgroup>
                        ))}
                    </select>
                    {canAddItems && !it && <button type="button" onClick={() => setAdding({ cat: r.cat || "RM_RESIN", rowKey: r.key, lock: !!r.cat })} className="mt-1 cursor-pointer text-xs font-semibold text-accent">Not in the list? Add a new {(k?.label ?? "material").toLowerCase()}…</button>}
                  </label>

                  <label className="block min-w-0 text-[13px]">
                    <span className="mb-1 block text-xs text-ink-3 md:hidden">Supplier</span>
                    <span className="mb-1 hidden text-[11px] font-bold text-ink-3 md:block">Supplier</span>
                    <select name="supplierId" value={r.supplierId} onChange={(e) => set(r.key, { supplierId: e.target.value })} className={`${inputCls} mt-0`}>
                      <option value="">— none —</option>
                      {(() => {
                        const priced = pricedFor(r.itemId), on = suppliers.filter((x) => priced.has(x.id)), off = suppliers.filter((x) => !priced.has(x.id));
                        return <>
                          {on.length > 0 && <optgroup label="Price on file">{on.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
                          {off.length > 0 && <optgroup label={on.length ? "Other suppliers (no price yet)" : "No price on file yet"}>{off.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
                        </>;
                      })()}
                    </select>
                  </label>

                  <label className="block min-w-0 text-[13px]">
                    <span className="mb-1 block text-xs text-ink-3 md:hidden">Needed for</span>
                    <span className="mb-1 hidden text-[11px] font-bold text-ink-3 md:block">Needed for</span>
                    {blend ? <>
                      {/* Resin and masterbatch go into the shot: always moulding. */}
                      <input type="hidden" name="stage" value="MOULDING" />
                      <span className="flex min-h-12 items-center rounded-lg border border-border bg-white/60 px-3 text-ink-3 md:min-h-10">{stageLabel("MOULDING")}</span>
                    </> : (
                      <select name="stage" value={stage} onChange={(e) => set(r.key, { stage: e.target.value as BomStage })} className={`${inputCls} mt-0`}>
                        {BOM_STAGES.map((s) => { const used = !!r.itemId && stagesOf(r.itemId, r.key).includes(s.key); return <option key={s.key} value={s.key} disabled={used}>{s.label}{used ? " (on another line)" : ""}</option>; })}
                      </select>
                    )}
                  </label>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 md:contents">
                    <label className="block text-[13px]">
                      <span className="mb-1 block text-xs text-ink-3 md:hidden">{blend ? "Percentage" : "Quantity per part"}</span>
                      <span className="relative block md:mt-[1.375rem]">
                        <input name="value" type="number" required step="any" min="0" max={blend ? 100 : undefined} inputMode="decimal" placeholder={blend ? "0" : "1"} value={r.value}
                          onChange={(e) => set(r.key, { value: e.target.value })} className={`${inputCls} mt-0 ${blend ? "pr-9" : "pr-16"}`} />
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-ink-3">{blend ? "%" : `${it?.uom ?? ""}`}</span>
                      </span>
                    </label>
                    <div className="flex flex-col justify-end text-xs text-ink-3 md:mt-[1.375rem] md:min-h-12 md:justify-center">
                      {blend && w > 0 && Number.isFinite(v) && r.value !== "" ? <><span className="font-mono text-[13px] font-semibold text-ink-2">{g((v / 100) * w)}</span><span>per part</span></> : <span>{blend ? "g per part" : ""}</span>}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        {adding && adding.cat !== "FG" && <NewItemCard key={`${adding.rowKey ?? "x"}-${adding.cat}`} cat={adding.cat} lockType={adding.lock} suppliers={suppliers} canSetup={canSetup} forPart={fgItems.find((x) => x.id === fgId)?.code ?? requested?.code} onCancel={() => setAdding(null)} onCreated={created} />}
        {note && <p role="status" className="rounded-lg bg-ok-bg px-3 py-2 text-[13px] text-ok-ink">{note}</p>}

        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-ink-3">Add a material</p>
          <div className="flex flex-wrap gap-1.5">
            {KINDS.map((k) => (
              <button key={k.cat} type="button" onClick={() => add(k.cat)}
                className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border-2 border-dashed border-border bg-white px-3.5 text-[13px] font-semibold text-ink-2 hover:border-accent hover:text-accent">
                <span className="size-2.5 rounded-full" style={{ background: k.color }} aria-hidden /><Plus size={14} aria-hidden /> {k.add}
              </button>
            ))}
            {canAddItems
              ? <button type="button" onClick={() => setAdding({ cat: "RM_RESIN", lock: false })} className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border-2 border-dashed border-accent px-3.5 text-[13px] font-semibold text-accent hover:bg-white"><Plus size={14} aria-hidden /> New material not in the system…</button>
              : <span className="flex min-h-11 items-center text-xs text-ink-3">New materials are added by an admin under Materials.</span>}
          </div>
        </div>
      </div>

      <BomAlternates lines={lines} items={byId} grades={grades} state={alts} onChange={setAlts} canGroups={canGroups} />

      <section aria-live="polite" aria-label="Blend check" className="space-y-2.5 rounded-xl bg-canvas p-3.5">
        <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-[7px] bg-white" aria-hidden>
          {[{ p: virgin, c: "#1D4ED8" }, { p: mb, c: "#15171A" }].filter((x) => x.p > 0).map((x, i) => (
            <span key={i} style={{ width: `${Math.min(x.p, 100)}%`, background: x.c }} />
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px]">
          <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-ink-2">
            <span><span className="mr-1 inline-block size-2 rounded-full" style={{ background: "#1D4ED8" }} />Resin <b>{pct(virgin)}</b></span>
            <span><span className="mr-1 inline-block size-2 rounded-full" style={{ background: "#15171A" }} />Masterbatch <b>{pct(mb)}</b></span>
          </span>
          <span className={`flex items-center gap-1 font-semibold ${Math.abs(gap) < 0.01 ? "text-ok-ink" : gap > 0 ? "text-warn-ink" : "text-danger"}`}>
            {Math.abs(gap) < 0.01 ? <><Check size={15} aria-hidden /> Blend is 100%</> : gap > 0 ? <>Blend is {pct(total)}: add {pct(gap)} more</> : <>Blend is {pct(total)}: {pct(-gap)} over</>}
          </span>
        </div>
        {regrind > 0 && <p className="text-xs text-ink-3">Regrind may replace up to {pct(regrind)} of the shot weight, out of the resin.</p>}
        {errors.length > 0 && rows.some((r) => r.itemId || r.value) && (
          <ul className="space-y-0.5 text-[13px] text-warn-ink">
            {errors.map((e) => <li key={e} className="flex items-start gap-1.5"><AlertTriangle size={14} className="mt-0.5 flex-none" aria-hidden />{e}</li>)}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button className={`${btnCls} w-full disabled:cursor-not-allowed disabled:opacity-50 md:w-auto`} disabled={fgItems.length === 0 || !ready}>Save BOM</button>
        {draftAction && <button name="intent" value="draft" formNoValidate className={`${btnSecondaryCls} w-full md:w-auto`}>Save as draft</button>}
        {cancel}
        {!ready && <span className="text-xs text-ink-3">{w > 0 ? "Fix the points above to save" : "Enter the net part weight and a blend that adds up to 100%"}{draftAction ? ", or save it as a draft to finish later." : "."}</span>}
      </div>
    </Form>
  );
}
