"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { Form } from "@/components/form";
import { inputCls } from "@/components/flash";
import { addCls, fieldLabel, SetupCard, SetupFoot } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import { MultiSelect } from "@/components/ui/multi-select";
import type { FormAction } from "@/lib/action-result";
import { IqcPill, QcStrip, type QcPresets } from "./qc-strip";
import { StandIns, type StandInGroup } from "./stand-ins";

// The master BOM editor: an assembly and what goes into it. Parts are finished parts with their own moulding BOM; one not in the
// system yet can be named (code and name), and is created with a BOM draft to finish. Inserts and packing for the assembly come
// after, with their stand-ins. Everything posts as one JSON field, `payload` (MasterPayload); "Save as draft" keeps it as typed.

export interface MasterPart { mode: "pick" | "new"; itemId: string; code: string; name: string; qty: string }
export interface MasterMaterial { itemId: string; qty: string; supplierId: string }
export interface MasterPayload {
  fgItemId: string; newAssembly: { code: string; name: string } | null; model: string; defaultQty: string; customerIds: string[];
  parts: MasterPart[]; materials: MasterMaterial[];
  /** Ticked stand-ins ("materialId|gradeId") and the most of each material they may replace. Missing in older drafts. */
  alternates?: { grades: string[]; limits: Record<string, string> };
}
type Part = { id: string; code: string; name: string; state: "bom" | "draft" | "none"; bomId: string | null; blend: string; firstQc: string | null };
type Opt = { id: string; code: string; name: string };

const STATE: Record<Part["state"], string> = { bom: "", draft: " · BOM draft", none: " · no BOM yet" };
const textLink = "cursor-pointer text-sm font-semibold text-primary-ink underline-offset-2 hover:underline";
const iconBtn = "flex size-12 flex-none cursor-pointer items-center justify-center rounded-[10px] border border-border-strong bg-surface hover:bg-surface-sunken disabled:cursor-default disabled:opacity-40";
const pcs = (uom?: string) => (!uom || uom === "NOS" ? "pcs" : uom.toLowerCase());

export function MasterBomForm({ action, draft, assemblies, parts, materials, suppliers, customers, prices, groups, qcOf, canPresets = false, initial, draftId, back, cancel }: {
  action: FormAction; draft: FormAction;
  assemblies: Opt[]; // finished parts that can be an assembly (no moulding BOM)
  parts: Part[]; // finished parts that can go into one
  materials: (Opt & { category: string; uom: string; iqc: string | null })[]; // inserts and packing
  suppliers: Opt[]; customers: Opt[]; prices: { itemId: string; supplierId: string }[];
  groups: StandInGroup[]; qcOf: Record<string, QcPresets>; canPresets?: boolean;
  initial?: Partial<MasterPayload>; draftId?: string; back: string; cancel?: React.ReactNode;
}) {
  const [s, setS] = useState<MasterPayload>(() => ({
    fgItemId: initial?.fgItemId ?? "", newAssembly: initial?.newAssembly ?? null, model: initial?.model ?? "", defaultQty: initial?.defaultQty ?? "",
    customerIds: initial?.customerIds ?? [],
    parts: initial?.parts?.length ? initial.parts : [{ mode: "pick", itemId: "", code: "", name: "", qty: "1" }, { mode: "pick", itemId: "", code: "", name: "", qty: "1" }],
    materials: initial?.materials ?? [], alternates: initial?.alternates ?? { grades: [], limits: {} },
  }));
  const set = (patch: Partial<MasterPayload>) => setS((x) => ({ ...x, ...patch }));
  const setPart = (i: number, patch: Partial<MasterPart>) => set({ parts: s.parts.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const setMat = (i: number, patch: Partial<MasterMaterial>) => set({ materials: s.materials.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const priced = (itemId: string) => new Set(prices.filter((p) => p.itemId === itemId).map((p) => p.supplierId));
  const picked = new Set([...s.parts.map((p) => p.itemId), ...s.materials.map((m) => m.itemId)].filter(Boolean));
  const usable = parts.filter((p) => p.id !== s.fgItemId), part = (id: string) => parts.find((x) => x.id === id);
  const unfinished = s.parts.filter((p) => (p.mode === "new" ? p.code.trim() : p.itemId && part(p.itemId)?.state !== "bom")).length;

  // What is missing, in the order of the cards, and what one assembly takes once nothing is.
  const problem = s.newAssembly ? (!s.newAssembly.code.trim() || !s.newAssembly.name.trim() ? "Give the assembly a code and a name." : null) : !s.fgItemId ? "Choose the assembly." : null;
  const partsBad = s.parts.some((p) => !(p.mode === "new" ? p.code.trim() && p.name.trim() : p.itemId) || !(Number(p.qty) > 0)) ? "Choose each part and how many go into one assembly." : null;
  const matsBad = s.materials.some((m) => !m.itemId || !(Number(m.qty) > 0)) ? "Choose each insert or packing and how many go into one assembly." : null;
  const inserts = s.materials.filter((m) => materials.find((x) => x.id === m.itemId)?.category === "BOP").reduce((a, m) => a + (Number(m.qty) || 0), 0), total = s.parts.reduce((a, p) => a + (Number(p.qty) || 0), 0);
  const rows = s.materials.flatMap((m) => { const it = materials.find((x) => x.id === m.itemId); return it ? [{ itemId: it.id, word: it.category === "BOP" ? "BOP" : "packing", label: `${it.code} · ${it.name}`, perPart: Number(m.qty) || null, unit: pcs(it.uom) }] : []; });
  const alts = { grades: s.alternates?.grades ?? [], limits: s.alternates?.limits ?? {}, regrind: [] };
  // Only what QA approved and the assembly still uses is posted.
  const approved = new Set(groups.flatMap((g) => g.grades.filter((x) => x.approved).map((x) => `${g.itemId}|${x.id}`)));
  const posted: MasterPayload = { ...s, alternates: { grades: alts.grades.filter((k) => approved.has(k) && rows.some((r) => k.startsWith(`${r.itemId}|`))), limits: alts.limits } };
  const field = cn(inputCls, "mt-0 min-h-12 md:min-h-12"), cellName = "mb-1 block text-sm font-medium text-ink-2 @4xl:sr-only";

  return (
    <Form action={action} intents={{ draft }} className="space-y-4">
      <input type="hidden" name="payload" value={JSON.stringify(posted)} />
      <input type="hidden" name="back" value={back} />
      {draftId && <input type="hidden" name="draftId" value={draftId} />}
      {s.fgItemId && <QcStrip title="QC for the assembly" qc={{ stages: ["FINAL_QC", "PDI"], presets: qcOf[s.fgItemId] ?? {} }} itemId={s.fgItemId} edit={canPresets} />}

      <SetupCard n={1} title="Assembly">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className={cn(fieldLabel, "sm:col-span-2")}>
            <span className="flex items-baseline justify-between gap-2">Assembly part
              <button type="button" onClick={() => set(s.newAssembly ? { newAssembly: null } : { newAssembly: { code: "", name: "" }, fgItemId: "" })} className={textLink}>{s.newAssembly ? "Pick an existing part" : "New part…"}</button>
            </span>
            {s.newAssembly ? (
              <span className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2">
                <input required aria-label="Assembly part code" placeholder="Part code" value={s.newAssembly.code} onChange={(e) => set({ newAssembly: { ...s.newAssembly!, code: e.target.value } })} className={field} />
                <input required aria-label="Assembly part name" placeholder="Part name" value={s.newAssembly.name} onChange={(e) => set({ newAssembly: { ...s.newAssembly!, name: e.target.value } })} className={field} />
              </span>
            ) : (
              <select required aria-label="Assembly" value={s.fgItemId} onChange={(e) => set({ fgItemId: e.target.value })} className={field}>
                <option value="">Choose a finished part</option>
                {assemblies.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
            )}
          </div>
          <label className={fieldLabel}>Model / project
            <input maxLength={60} value={s.model} onChange={(e) => set({ model: e.target.value })} placeholder="Such as Sierra" className={field} />
          </label>
          <label className={fieldLabel}>Assemblies to make (default)
            <input type="number" min="1" step="1" inputMode="numeric" value={s.defaultQty} onChange={(e) => set({ defaultQty: e.target.value })} placeholder="1000" className={field} />
          </label>
          {customers.length > 0 && <div className="sm:col-span-2 [&>div]:text-[15px] [&>div]:font-medium">
            <MultiSelect label="Customers" all="No customer yet" noun="customers" options={customers.map((c) => ({ value: c.id, label: c.name }))} value={s.customerIds} onChange={(customerIds) => set({ customerIds })} />
          </div>}
        </div>
      </SetupCard>

      <SetupCard n={2} title="Parts in it" note="Each part is moulded on its own BOM.">
        <ol className="space-y-2">
          {s.parts.map((p, i) => {
            const it = p.mode === "pick" ? part(p.itemId) : undefined, n = Number(p.qty) || 0;
            return (
              <li key={i} className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[10px] bg-surface-sunken p-3">
                <div className="min-w-0 flex-[2_1_18rem] space-y-1">
                  {p.mode === "new" ? (
                    <span className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2">
                      <input required aria-label={`Part ${i + 1} code`} placeholder="Part code" value={p.code} onChange={(e) => setPart(i, { code: e.target.value })} className={field} />
                      <input required aria-label={`Part ${i + 1} name`} placeholder="Part name" value={p.name} onChange={(e) => setPart(i, { name: e.target.value })} className={field} />
                    </span>
                  ) : (
                    <select required aria-label={`Part ${i + 1}`} value={p.itemId} onChange={(e) => setPart(i, { itemId: e.target.value })} className={field}>
                      <option value="">Choose a part</option>
                      {usable.map((x) => <option key={x.id} value={x.id} disabled={picked.has(x.id) && x.id !== p.itemId}>{x.code} · {x.name}{STATE[x.state]}</option>)}
                    </select>
                  )}
                  <button type="button" onClick={() => setPart(i, p.mode === "new" ? { mode: "pick", code: "", name: "" } : { mode: "new", itemId: "" })} className={textLink}>{p.mode === "new" ? "Pick an existing part" : "Not in the list? Name a new part"}</button>
                </div>
                <div className="min-w-0 flex-[1_1_14rem] text-sm">
                  {it ? it.state === "bom" ? <>
                    <span className="block text-ink-2 [overflow-wrap:anywhere]">{it.blend}</span>
                    <span className="block"><span className="text-ink-2">First QC </span><span className={it.firstQc ? "font-medium" : "font-semibold text-danger-ink"}>{it.firstQc ?? "Not set"}</span></span>
                    <a href={`/bom/${it.bomId}`} target="_blank" rel="noopener" className={cn(textLink, "inline-flex min-h-9 items-center")}>Open BOM</a>
                  </> : <span className="font-semibold text-warn-ink">{it.state === "draft" ? "Its BOM is a draft, to finish" : "No BOM yet"}</span> : p.mode === "new" ? <span className="text-ink-2">A BOM draft is made for it</span> : null}
                </div>
                <span className="flex items-center gap-2">
                  <button type="button" aria-label="One less" disabled={n <= 1} onClick={() => setPart(i, { qty: String(Math.max(1, Math.ceil(n) - 1)) })} className={iconBtn}><Minus size={18} aria-hidden /></button>
                  <input required type="number" min="0" step="any" inputMode="decimal" aria-label={`Part ${i + 1}, per assembly`} value={p.qty} onChange={(e) => setPart(i, { qty: e.target.value })} className={cn(field, "w-18 px-2 text-center text-lg font-semibold")} />
                  <button type="button" aria-label="One more" onClick={() => setPart(i, { qty: String(Math.floor(n) + 1) })} className={iconBtn}><Plus size={18} aria-hidden /></button>
                  <span className="text-sm text-ink-2">per<br />assembly</span>
                  <button type="button" onClick={() => set({ parts: s.parts.filter((_, j) => j !== i) })} disabled={s.parts.length === 1} aria-label={`Remove part ${i + 1}`} className={actionButton("text", "text-danger-ink")}>Remove</button>
                </span>
              </li>
            );
          })}
        </ol>
        <button type="button" onClick={() => set({ parts: [...s.parts, { mode: "pick", itemId: "", code: "", name: "", qty: "1" }] })} className={cn(addCls, "mt-3")}><Plus size={16} aria-hidden /> Part</button>
        {unfinished > 0 && <p className="mt-3 text-[15px] text-warn-ink">{unfinished === 1 ? "One part has" : `${unfinished} parts have`} no finished BOM yet. They go to the drafts on the BOMs list, to finish there.</p>}
      </SetupCard>

      <SetupCard n={3} title="Fitted at assembly" note="Inserts, BOPs and packing for the assembly itself.">
        <div className="@container space-y-3">
          <ol className="space-y-2">
            {s.materials.map((m, i) => {
              const it = materials.find((x) => x.id === m.itemId), on = priced(m.itemId);
              return (
                <li key={i} className="grid grid-cols-2 items-end gap-3 rounded-[10px] bg-surface-sunken p-3 @4xl:grid-cols-[6rem_minmax(0,1fr)_10rem_8.5rem_8.5rem_2.75rem] @4xl:items-center">
                  <span className="col-span-2 flex items-center gap-2 text-[15px] font-semibold @4xl:col-span-1"><span aria-hidden className={cn("size-3 flex-none rounded-full", !it ? "bg-border-strong" : it.category === "BOP" ? "bg-warn-ink" : "bg-ok")} />{!it ? "Material" : it.category === "BOP" ? "BOP" : "Packing"}</span>
                  <label className="col-span-2 min-w-0 @4xl:col-span-1"><span className={cellName}>Material</span>
                    <select required value={m.itemId} onChange={(e) => { const id = e.target.value, sup = suppliers.filter((x) => priced(id).has(x.id)); setMat(i, { itemId: id, supplierId: sup.length === 1 ? sup[0].id : "" }); }} className={field}>
                      <option value="">Choose an insert or packing</option>
                      {materials.map((x) => <option key={x.id} value={x.id} disabled={picked.has(x.id) && x.id !== m.itemId}>{x.code} · {x.name}</option>)}
                    </select>
                  </label>
                  <label className="min-w-0"><span className={cellName}>Supplier</span>
                    <select value={m.supplierId} onChange={(e) => setMat(i, { supplierId: e.target.value })} className={field}>
                      <option value="">Any</option>
                      {suppliers.some((x) => on.has(x.id)) && <optgroup label="Price on file">{suppliers.filter((x) => on.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
                      <optgroup label="No price on file yet">{suppliers.filter((x) => !on.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
                    </select>
                  </label>
                  <label className="min-w-0"><span className={cellName}>Per assembly</span>
                    <span className="flex items-center gap-2"><input required type="number" min="0" step="any" inputMode="decimal" aria-label="Per assembly" value={m.qty} onChange={(e) => setMat(i, { qty: e.target.value })} className={cn(field, "w-20 flex-none px-2.5 text-right")} /><span className="text-sm text-ink-2">{pcs(it?.uom)}</span></span>
                  </label>
                  <div className="min-w-0"><span className={cellName}>IQC preset</span>{it && <IqcPill name={it.iqc} category={it.category} />}</div>
                  <button type="button" onClick={() => set({ materials: s.materials.filter((_, j) => j !== i) })} aria-label={`Remove material ${i + 1}`} className="flex size-11 cursor-pointer items-center justify-center justify-self-end rounded-[10px] border border-border-strong bg-surface text-danger-ink hover:bg-danger-bg"><Minus size={18} aria-hidden /></button>
                </li>
              );
            })}
          </ol>
          {s.materials.length === 0 && <p className="text-[15px] text-ink-2">None.</p>}
          <button type="button" onClick={() => set({ materials: [...s.materials, { itemId: "", qty: "1", supplierId: "" }] })} className={addCls}><Plus size={16} aria-hidden /> Insert, BOP or packing</button>
        </div>
      </SetupCard>

      <SetupCard n={4} title="Stand-ins" note="For what is fitted at assembly. Stand-ins for each moulded part are set in that part's BOM.">
        <StandIns materials={rows} groups={groups} regrinds={[]} state={alts} onChange={(a) => set({ alternates: { grades: a.grades, limits: a.limits } })} canGroups />
      </SetupCard>

      <SetupFoot problem={problem ?? partsBad ?? matsBad} told={`One assembly takes ${total.toLocaleString("en-IN")} moulded ${total === 1 ? "part" : "parts"}${inserts ? ` and ${inserts.toLocaleString("en-IN")} ${inserts === 1 ? "insert" : "inserts"}` : ""}.`}>
        {cancel}
        <button name="intent" value="draft" formNoValidate className={actionButton("soft")}>Save as draft</button>
        <button className={actionButton("main")}>Save master BOM</button>
      </SetupFoot>
    </Form>
  );
}
