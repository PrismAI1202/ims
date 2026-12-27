"use client";

import { Minus, Plus } from "lucide-react";
import Link from "next/link";
import { inputCls } from "@/components/flash";
import type { BomLineInput } from "@/server/services/bom-math";
import type { BomItem } from "@/components/bom-form";

// The second half of the BOM editor: what the BOM allows in place of each default material. Approved grades are ticked per material
// (only grades QA approved for it are offered); regrind is chosen per resin with the most it may replace, as a % of the shot weight.
// Ticked grades post as repeated `altGrade` = "materialId|gradeId"; regrind rows as `altRegrind` = "resinId|regrindId" with `altRegrindPct`.

export interface ApprovedGrade { id: string; itemId: string; gradeName: string; supplier: string }
export interface AltState { grades: string[]; regrind: { key: number; forItemId: string; itemId: string; pct: string }[] }

export function BomAlternates({ lines, items, grades, state, onChange, canGroups }: {
  lines: BomLineInput[]; items: Map<string, BomItem>; grades: ApprovedGrade[]; state: AltState; onChange: (s: AltState) => void; canGroups: boolean;
}) {
  const regrinds = [...items.values()].filter((i) => i.category === "REGRIND");
  const resins = lines.filter((l) => l.kind === "RESIN");
  const withGrades = lines.filter((l) => grades.some((g) => g.itemId === l.itemId));
  const nextKey = Math.max(0, ...state.regrind.map((r) => r.key)) + 1;
  const tick = (key: string) => onChange({ ...state, grades: state.grades.includes(key) ? state.grades.filter((k) => k !== key) : [...state.grades, key] });
  const setRow = (key: number, patch: Partial<AltState["regrind"][number]>) => onChange({ ...state, regrind: state.regrind.map((r) => (r.key === key ? { ...r, ...patch } : r)) });

  return (
    <section className="space-y-3 rounded-xl border-2 border-dashed border-border p-3.5" aria-label="Allowed alternates">
      <div>
        <h3 className="text-[13px] font-semibold">Allowed alternates</h3>
        <p className="text-xs text-ink-3">Not part of the recipe above. The store may issue these in place of a material for this part: approved grades instead of it, regrind for part of a resin (it already carries the masterbatch and an approved resin).</p>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold text-ink-2">Approved grades</p>
        {withGrades.length === 0 && <p className="text-xs text-ink-3">No material in this BOM has a grade QA approved yet.{canGroups && <> Add and approve grades under <Link href="/bom/groups" className="font-semibold text-accent">Equivalent groups</Link>.</>}</p>}
        {withGrades.map((l) => (
          <fieldset key={l.itemId} className="rounded-lg bg-canvas px-3 py-2">
            <legend className="sr-only">Grades for {items.get(l.itemId)?.code}</legend>
            <p className="text-[13px] font-semibold">{items.get(l.itemId)?.code} <span className="font-normal text-ink-3">{items.get(l.itemId)?.name}</span></p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {grades.filter((g) => g.itemId === l.itemId).map((g) => {
                const key = `${l.itemId}|${g.id}`, on = state.grades.includes(key);
                return (
                  <label key={g.id} className="flex min-h-9 items-center gap-2 text-[13px]">
                    <input type="checkbox" name="altGrade" value={key} checked={on} onChange={() => tick(key)} className="size-4 accent-[#c2410c]" />
                    {g.gradeName} <span className="text-ink-3">· {g.supplier}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold text-ink-2">Regrind</p>
        {resins.length === 0 ? <p className="text-xs text-ink-3">Add a resin first: regrind stands in for part of it.</p> : (
          <>
            {state.regrind.map((r) => {
              const resin = items.get(r.forItemId);
              const fits = regrinds.filter((x) => !resin?.polymerGrade || !x.polymerGrade || x.polymerGrade === resin.polymerGrade);
              return (
                <div key={r.key} className="grid items-end gap-2 rounded-lg bg-canvas p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_2rem]">
                  <label className="text-xs text-ink-3">In place of
                    <select name="altRegrindFor" value={r.forItemId} onChange={(e) => setRow(r.key, { forItemId: e.target.value })} className={`${inputCls} mt-1`}>
                      {resins.map((l) => <option key={l.itemId} value={l.itemId}>{items.get(l.itemId)?.code} ({l.pct ?? 0}%)</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-ink-3">Regrind
                    <select name="altRegrindItem" required value={r.itemId} onChange={(e) => setRow(r.key, { itemId: e.target.value })} className={`${inputCls} mt-1`}>
                      <option value="">— choose regrind —</option>
                      {fits.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-ink-3">Up to (% of shot)
                    <span className="relative mt-1 block">
                      <input name="altRegrindPct" type="number" required min="0.001" max={100} step="any" inputMode="decimal" value={r.pct} onChange={(e) => setRow(r.key, { pct: e.target.value })} className={`${inputCls} mt-0 pr-8`} />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-ink-3">%</span>
                    </span>
                  </label>
                  <button type="button" onClick={() => onChange({ ...state, regrind: state.regrind.filter((x) => x.key !== r.key) })} aria-label="Remove this regrind"
                    className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-danger text-white hover:bg-[#8f1a10]"><Minus size={16} strokeWidth={3} aria-hidden /></button>
                  {resin?.maxRegrindPct !== null && resin?.maxRegrindPct !== undefined && <p className="text-xs text-ink-3 sm:col-span-4">{resin.code} takes at most {resin.maxRegrindPct}% regrind.</p>}
                </div>
              );
            })}
            <button type="button" onClick={() => onChange({ ...state, regrind: [...state.regrind, { key: nextKey, forItemId: resins[0].itemId, itemId: "", pct: "" }] })}
              className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border-2 border-dashed border-border bg-white px-3.5 text-[13px] font-semibold text-ink-2 hover:border-accent hover:text-accent">
              <span className="size-2.5 rounded-full bg-[#E98A3E]" aria-hidden /><Plus size={14} aria-hidden /> Allow regrind
            </button>
          </>
        )}
      </div>
    </section>
  );
}
