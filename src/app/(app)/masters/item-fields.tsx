"use client";

import { ExplainField } from "@/components/info-tip";
import { useState } from "react";
import { inputCls } from "@/components/flash";
import { Card, Eyebrow } from "@/components/ui";
import { asksFor, categoryChoices, defaultUom, isBought, SHOW_HSN, type OptionalItemField } from "@/lib/item-form";

type Defaults = {
  code?: string; name?: string; category?: string; uom?: string; polymerGrade?: string | null;
  minStock?: number; reorderPoint?: number; maxStock?: number; safetyStock?: number;
  shelfLifeDays?: number | null; requiresCoa?: boolean; maxRegrindPct?: number | null;
  hsnCode?: string | null; unitPrice?: number | null; stockTracked?: boolean; packSize?: number | null;
};

/** Out of sight and not posted, but still mounted, so what was typed is there again if the category is switched back. */
function Only({ when, className = "contents", children }: { when: boolean; className?: string; children: React.ReactNode }) {
  return <fieldset disabled={!when} hidden={!when} className={when ? className : undefined}>{children}</fieldset>;
}

/**
 * The item form's fields: category first, then what that category needs (lib/item-form.ts). Shared by New item and an open item.
 * A saved item also shows any other field it has a value in, so nothing in force is out of sight; the two that never show
 * (HSN code, and the crate flag on other categories) are posted back unchanged, because saving clears what isn't posted.
 */
export function ItemFields({ d = {}, suppliers, submit }: { d?: Defaults; suppliers: React.ReactNode; submit: React.ReactNode }) {
  const [category, setCategory] = useState(d.category ?? "");
  const [uom, setUom] = useState(d.uom); // undefined until typed: follows the category
  const f = "text-[13px]";
  const chosen = category !== "";
  const has = (k: OptionalItemField) => {
    if (asksFor(category, k)) return true;
    return k !== "stockTracked" && Boolean(d[k]) || (k === "maxRegrindPct" && d.maxRegrindPct === 0); // 0% regrind is a real limit
  };

  return (
    <>
      <Card>
        <label className="flex flex-col gap-1.5 text-sm font-semibold md:max-w-sm">Category
          <select name="category" required value={category} onChange={(e) => setCategory(e.target.value)} className={`${inputCls} font-normal`}>
            {!d.category && <option value="">— choose a category —</option>}
            {categoryChoices(d.category).map((c) => <option key={c} value={c}>{c.replace("_", " ")}</option>)}
          </select>
        </label>
        {!chosen && <p className="mt-2 text-[13px] text-ink-3">The form for that category opens below.</p>}
      </Card>

      <Only when={chosen} className="min-w-0 space-y-4">
        <Card className="space-y-3">
          <Eyebrow>DETAILS</Eyebrow>
          <div className="grid gap-3 md:grid-cols-3">
            <label className={f}>Code<input name="code" required defaultValue={d.code} className={inputCls} /></label>
            <label className={`${f} md:col-span-2`}>Name<input name="name" required defaultValue={d.name} className={inputCls} /></label>
            <ExplainField word="UOM"><label className={f}>UOM<input name="uom" required value={uom ?? defaultUom(category)} onChange={(e) => setUom(e.target.value)} className={inputCls} /></label></ExplainField>
            <Only when={has("polymerGrade")}>
              <label className={f}>Make of material<input name="polymerGrade" defaultValue={d.polymerGrade ?? ""} placeholder="PP, ABS…" className={inputCls} /></label>
            </Only>
            <Only when={has("packSize")}>
              <ExplainField word="Pack / sack size"><label className={f}>Pack / sack size<input name="packSize" type="number" step="any" min="0" defaultValue={d.packSize ?? ""} placeholder={defaultUom(category) === "KG" ? "e.g. 25 (kg)" : "e.g. 500"} className={inputCls} /></label></ExplainField>
            </Only>
            <Only when={has("shelfLifeDays")}>
              <ExplainField word="Shelf life (days)"><label className={f}>Shelf life (days)<input name="shelfLifeDays" type="number" min="1" defaultValue={d.shelfLifeDays ?? ""} className={inputCls} /></label></ExplainField>
            </Only>
            <Only when={has("maxRegrindPct")}>
              <ExplainField word="Max regrind %"><label className={f}>Max regrind %<input name="maxRegrindPct" type="number" step="any" min="0" max="100" defaultValue={d.maxRegrindPct ?? ""} className={inputCls} /></label></ExplainField>
            </Only>
            {SHOW_HSN
              ? <label className={f}>HSN code<input name="hsnCode" inputMode="numeric" defaultValue={d.hsnCode ?? ""} placeholder="for challan / e-way bill" className={inputCls} /></label>
              : d.hsnCode && <input type="hidden" name="hsnCode" value={d.hsnCode} />}
            <Only when={has("unitPrice")}>
              {d.unitPrice == null
                ? <label className={f}>Unit price (selling)<input name="unitPrice" type="number" step="any" min="0" className={inputCls} /></label>
                : <div className={f}>Unit price (selling)<p className="mt-1 flex min-h-12 flex-col justify-center md:min-h-10"><b className="font-mono">₹{d.unitPrice}</b><span className="text-xs text-ink-3">Change it from a customer&apos;s page; an admin approves</span></p></div>}
            </Only>
            <Only when={has("requiresCoa")}>
              <label className={`${f} flex items-end gap-2 pb-2`}>
                <input name="requiresCoa" type="checkbox" defaultChecked={d.requiresCoa} className="size-5 accent-[#c2410c]" /> COA required at GRN
              </label>
            </Only>
            <Only when={has("stockTracked")}>
              <label className={`${f} flex items-end gap-2 pb-2 md:col-span-2`}>
                <input name="stockTracked" type="checkbox" defaultChecked={d.stockTracked} className="size-5 accent-[#c2410c]" /> Returnable containers we own: track their stock (leave off for customer-owned)
              </label>
            </Only>
            {d.stockTracked && !has("stockTracked") && <input type="hidden" name="stockTracked" value="on" />}
          </div>
        </Card>

        <Card className="space-y-3">
          <Eyebrow>STOCK LEVELS</Eyebrow>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <ExplainField word="Min stock"><label className={f}>Min stock<input name="minStock" type="number" step="any" min="0" required defaultValue={d.minStock ?? 0} className={inputCls} /></label></ExplainField>
            <ExplainField word="Reorder point (ROP)"><label className={f}>Reorder point (ROP)<input name="reorderPoint" type="number" step="any" min="0" required defaultValue={d.reorderPoint ?? 0} className={inputCls} /></label></ExplainField>
            <ExplainField word="Max stock"><label className={f}>Max stock<input name="maxStock" type="number" step="any" min="0" required defaultValue={d.maxStock ?? 0} className={inputCls} /></label></ExplainField>
            <Only when={has("safetyStock")}>
              <ExplainField word="Safety stock"><label className={f}>Safety stock<input name="safetyStock" type="number" step="any" min="0" defaultValue={d.safetyStock ?? 0} className={inputCls} /></label></ExplainField>
            </Only>
          </div>
        </Card>

        {/* Also follows the saved category: a bought item switched to a made-here one still posts its suppliers, so the server can refuse it. */}
        <Only when={isBought(category) || (d.category !== undefined && isBought(d.category))} className="min-w-0">{suppliers}</Only>
        {submit}
      </Only>
    </>
  );
}
