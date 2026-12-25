"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import type { FormAction } from "@/lib/action-result";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { TypeTag } from "@/components/mrp-table";

// The master BOM editor: an assembly and what goes into it. Parts are finished parts with their own moulding BOM; one not in the
// system yet can be named (code and name), and is created with a BOM draft to finish. Inserts and packing for the assembly come
// after. Everything posts as one JSON field, `payload` (MasterPayload); "Save as draft" keeps it as typed.

export interface MasterPart { mode: "pick" | "new"; itemId: string; code: string; name: string; qty: string }
export interface MasterMaterial { itemId: string; qty: string; supplierId: string }
export interface MasterPayload {
  fgItemId: string; newAssembly: { code: string; name: string } | null; model: string; defaultQty: string; customerIds: string[];
  parts: MasterPart[]; materials: MasterMaterial[];
}
type Part = { id: string; code: string; name: string; state: "bom" | "draft" | "none" };
type Opt = { id: string; code: string; name: string };

const STATE: Record<Part["state"], string> = { bom: "", draft: " · BOM draft", none: " · no BOM yet" };

export function MasterBomForm({ action, draft, assemblies, parts, materials, suppliers, customers, prices, initial, draftId, back, cancel }: {
  action: FormAction; draft: FormAction;
  assemblies: Opt[]; // finished parts that can be an assembly (no moulding BOM)
  parts: Part[]; // finished parts that can go into one
  materials: (Opt & { category: string; uom: string })[]; // inserts and packing
  suppliers: Opt[]; customers: Opt[]; prices: { itemId: string; supplierId: string }[];
  initial?: Partial<MasterPayload>; draftId?: string; back: string; cancel?: React.ReactNode;
}) {
  const [s, setS] = useState<MasterPayload>(() => ({
    fgItemId: initial?.fgItemId ?? "", newAssembly: initial?.newAssembly ?? null, model: initial?.model ?? "", defaultQty: initial?.defaultQty ?? "",
    customerIds: initial?.customerIds ?? [],
    parts: initial?.parts?.length ? initial.parts : [{ mode: "pick", itemId: "", code: "", name: "", qty: "1" }, { mode: "pick", itemId: "", code: "", name: "", qty: "1" }],
    materials: initial?.materials ?? [],
  }));
  const set = (patch: Partial<MasterPayload>) => setS((x) => ({ ...x, ...patch }));
  const setPart = (i: number, patch: Partial<MasterPart>) => set({ parts: s.parts.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const setMat = (i: number, patch: Partial<MasterMaterial>) => set({ materials: s.materials.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const priced = (itemId: string) => new Set(prices.filter((p) => p.itemId === itemId).map((p) => p.supplierId));
  const picked = new Set([...s.parts.map((p) => p.itemId), ...s.materials.map((m) => m.itemId)].filter(Boolean));
  const usable = parts.filter((p) => p.id !== s.fgItemId);
  const unfinished = s.parts.filter((p) => p.mode === "new" ? p.code.trim() : parts.find((x) => x.id === p.itemId)?.state !== "bom" && p.itemId).length;

  return (
    <Form action={action} intents={{ draft }} className="space-y-5">
      <input type="hidden" name="payload" value={JSON.stringify(s)} />
      <input type="hidden" name="back" value={back} />
      {draftId && <input type="hidden" name="draftId" value={draftId} />}

      <div className="grid gap-3 md:grid-cols-4">
        <div className="text-[13px] md:col-span-2">
          <span className="flex items-baseline justify-between gap-2">Assembly
            <button type="button" onClick={() => set(s.newAssembly ? { newAssembly: null } : { newAssembly: { code: "", name: "" }, fgItemId: "" })} className="cursor-pointer text-xs font-semibold text-accent">
              {s.newAssembly ? "Pick an existing part" : "New part…"}
            </button>
          </span>
          {s.newAssembly ? (
            <span className="grid grid-cols-[10rem_minmax(0,1fr)] gap-2">
              <input required aria-label="Assembly part code" placeholder="Part code" value={s.newAssembly.code} onChange={(e) => set({ newAssembly: { ...s.newAssembly!, code: e.target.value } })} className={inputCls} />
              <input required aria-label="Assembly part name" placeholder="Part name" value={s.newAssembly.name} onChange={(e) => set({ newAssembly: { ...s.newAssembly!, name: e.target.value } })} className={inputCls} />
            </span>
          ) : (
            <select required aria-label="Assembly" value={s.fgItemId} onChange={(e) => set({ fgItemId: e.target.value })} className={inputCls}>
              <option value="">— choose a finished part —</option>
              {assemblies.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
            </select>
          )}
        </div>
        <label className="text-[13px]">Model / project
          <input maxLength={60} value={s.model} onChange={(e) => set({ model: e.target.value })} placeholder="e.g. Sierra" className={inputCls} />
        </label>
        <label className="text-[13px]">Assemblies to make (default)
          <input type="number" min="1" step="1" inputMode="numeric" value={s.defaultQty} onChange={(e) => set({ defaultQty: e.target.value })} placeholder="1000" className={inputCls} />
        </label>
      </div>

      {customers.length > 0 && (
        <fieldset className="text-[13px]">
          <legend className="mb-1">Customers</legend>
          <div className="flex flex-wrap gap-1.5">
            {customers.map((c) => (
              <label key={c.id} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-border bg-white px-3 has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                <input type="checkbox" checked={s.customerIds.includes(c.id)} onChange={(e) => set({ customerIds: e.target.checked ? [...s.customerIds, c.id] : s.customerIds.filter((x) => x !== c.id) })} className="size-4" />{c.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <section className="space-y-2" aria-label="Parts">
        <h3 className="text-sm font-semibold">Parts</h3>
        <ol className="space-y-2">
          {s.parts.map((p, i) => (
            <li key={i} className="grid items-end gap-2 rounded-xl border border-border bg-canvas p-3 md:grid-cols-[minmax(0,1fr)_8rem_2.25rem]">
              <div className="min-w-0 text-[13px]">
                <span className="flex items-baseline justify-between gap-2"><span className="text-xs text-ink-3">Part {i + 1}</span>
                  <button type="button" onClick={() => setPart(i, p.mode === "new" ? { mode: "pick", code: "", name: "" } : { mode: "new", itemId: "" })} className="cursor-pointer text-xs font-semibold text-accent">
                    {p.mode === "new" ? "Pick an existing part" : "Not in the list? Name a new part…"}
                  </button>
                </span>
                {p.mode === "new" ? (
                  <span className="grid grid-cols-[10rem_minmax(0,1fr)] gap-2">
                    <input required aria-label={`Part ${i + 1} code`} placeholder="Part code" value={p.code} onChange={(e) => setPart(i, { code: e.target.value })} className={inputCls} />
                    <input required aria-label={`Part ${i + 1} name`} placeholder="Part name" value={p.name} onChange={(e) => setPart(i, { name: e.target.value })} className={inputCls} />
                  </span>
                ) : (
                  <select required aria-label={`Part ${i + 1}`} value={p.itemId} onChange={(e) => setPart(i, { itemId: e.target.value })} className={inputCls}>
                    <option value="">— choose a part —</option>
                    {usable.map((x) => <option key={x.id} value={x.id} disabled={picked.has(x.id) && x.id !== p.itemId}>{x.code} · {x.name}{STATE[x.state]}</option>)}
                  </select>
                )}
              </div>
              <label className="text-[13px]"><span className="text-xs text-ink-3">Per assembly</span>
                <input required type="number" min="0" step="any" inputMode="decimal" value={p.qty} onChange={(e) => setPart(i, { qty: e.target.value })} className={inputCls} />
              </label>
              <button type="button" onClick={() => set({ parts: s.parts.filter((_, j) => j !== i) })} disabled={s.parts.length === 1} aria-label={`Remove part ${i + 1}`}
                className="mb-1 flex size-9 cursor-pointer items-center justify-center rounded-full bg-danger text-white disabled:cursor-not-allowed disabled:bg-border disabled:text-ink-3"><Minus size={16} strokeWidth={3} aria-hidden /></button>
            </li>
          ))}
        </ol>
        <button type="button" onClick={() => set({ parts: [...s.parts, { mode: "pick", itemId: "", code: "", name: "", qty: "1" }] })} className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border-2 border-dashed border-border bg-white px-3.5 text-[13px] font-semibold text-ink-2 hover:border-accent hover:text-accent"><Plus size={14} aria-hidden /> Part</button>
        {unfinished > 0 && <p className="text-xs text-warn-ink">{unfinished === 1 ? "One part has" : `${unfinished} parts have`} no finished BOM yet. They go to the drafts on the BOMs list, to finish there.</p>}
      </section>

      <section className="space-y-2" aria-label="Inserts and packing">
        <h3 className="text-sm font-semibold">Inserts and packing for the assembly</h3>
        {s.materials.length === 0 && <p className="text-xs text-ink-3">None.</p>}
        <ol className="space-y-2">
          {s.materials.map((m, i) => {
            const it = materials.find((x) => x.id === m.itemId), on = priced(m.itemId);
            return (
              <li key={i} className="grid items-end gap-2 rounded-xl border border-border bg-canvas p-3 md:grid-cols-[minmax(0,1fr)_12rem_8rem_2.25rem]">
                <label className="min-w-0 text-[13px]"><span className="flex items-center gap-2 text-xs text-ink-3">{it ? <TypeTag category={it.category} /> : null}Material</span>
                  <select required value={m.itemId} onChange={(e) => { const id = e.target.value, sup = suppliers.filter((x) => priced(id).has(x.id)); setMat(i, { itemId: id, supplierId: sup.length === 1 ? sup[0].id : "" }); }} className={inputCls}>
                    <option value="">— choose an insert or packing —</option>
                    {materials.map((x) => <option key={x.id} value={x.id} disabled={picked.has(x.id) && x.id !== m.itemId}>{x.code} · {x.name}</option>)}
                  </select>
                </label>
                <label className="text-[13px]"><span className="text-xs text-ink-3">Supplier</span>
                  <select value={m.supplierId} onChange={(e) => setMat(i, { supplierId: e.target.value })} className={inputCls}>
                    <option value="">— none —</option>
                    {suppliers.filter((x) => on.has(x.id)).length > 0 && <optgroup label="Price on file">{suppliers.filter((x) => on.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
                    <optgroup label="No price on file yet">{suppliers.filter((x) => !on.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
                  </select>
                </label>
                <label className="text-[13px]"><span className="text-xs text-ink-3">Per assembly{it ? ` (${it.uom === "NOS" ? "pcs" : it.uom.toLowerCase()})` : ""}</span>
                  <input required type="number" min="0" step="any" inputMode="decimal" value={m.qty} onChange={(e) => setMat(i, { qty: e.target.value })} className={inputCls} />
                </label>
                <button type="button" onClick={() => set({ materials: s.materials.filter((_, j) => j !== i) })} aria-label={`Remove material ${i + 1}`}
                  className="mb-1 flex size-9 cursor-pointer items-center justify-center rounded-full bg-danger text-white"><Minus size={16} strokeWidth={3} aria-hidden /></button>
              </li>
            );
          })}
        </ol>
        <button type="button" onClick={() => set({ materials: [...s.materials, { itemId: "", qty: "1", supplierId: "" }] })} className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border-2 border-dashed border-border bg-white px-3.5 text-[13px] font-semibold text-ink-2 hover:border-accent hover:text-accent"><Plus size={14} aria-hidden /> Insert or packing</button>
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <button className={btnCls}>Save master BOM</button>
        <button name="intent" value="draft" formNoValidate className={btnSecondaryCls}>Save as draft</button>
        {cancel}
      </div>
    </Form>
  );
}
