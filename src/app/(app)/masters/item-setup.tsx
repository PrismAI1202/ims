"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, CircleAlert } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { CatalogueRows, type CatalogueOption } from "@/components/catalogue-rows";
import { inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { ExplainField } from "@/components/info-tip";
import { TypeTag } from "@/components/mrp-table";
import { choiceCls, fieldLabel, SetupCard, SetupFoot, StageTag } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";
import { asksFor, categoryChoices, defaultUom, isBought, SHOW_HSN, type OptionalItemField } from "@/lib/item-form";
import { itemType } from "@/lib/item-types";
import { presetStage, stagesFor, type PresetStage } from "@/lib/qc-presets";

export interface ItemDefaults {
  id?: string; code?: string; name?: string; category?: string; uom?: string; polymerGrade?: string | null;
  minStock?: number; reorderPoint?: number; maxStock?: number; safetyStock?: number;
  shelfLifeDays?: number | null; requiresCoa?: boolean; maxRegrindPct?: number | null;
  hsnCode?: string | null; unitPrice?: number | null; stockTracked?: boolean; packSize?: number | null;
}
export interface PresetChoice { id: string; name: string; stages: PresetStage[]; categories: string[]; draft: boolean; /** "5 pieces a lot". */ sample: string; checks: string[] }

/** Out of sight and not posted, but still mounted, so what was typed is there again if the category is switched back. */
function Only({ when, className = "contents", children }: { when: boolean; className?: string; children: React.ReactNode }) {
  return <fieldset disabled={!when} hidden={!when} className={when ? className : undefined}>{children}</fieldset>;
}

const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** The levels as one bar, with what is in stores now. */
function LevelBar({ min, reorder, max, have, uom }: { min: number; reorder: number; max: number; have: number | null; uom: string }) {
  const top = Math.max(max, reorder * 1.25, min * 1.5, (have ?? 0) * 1.05);
  if (!(top > 0)) return <p className="text-[15px] text-ink-2">With no levels, Stores can&apos;t say when it runs low and Materials to buy won&apos;t refill it.</p>;
  const at = (x: number) => `${Math.min(100, (x / top) * 100)}%`, state = have === null ? null : have < min ? ["Below minimum, order now", "text-danger-ink"] : have <= reorder ? ["Time to reorder", "text-warn-ink"] : ["Healthy", "text-ok-ink"];
  return (
    <div className="space-y-2">
      <div aria-hidden className="relative h-4 rounded-full bg-ok-bg">
        <span className="absolute inset-y-0 left-0 rounded-l-full bg-warn-ink/45" style={{ width: at(reorder) }} /><span className="absolute inset-y-0 left-0 rounded-l-full bg-danger/70" style={{ width: at(min) }} />
        {have !== null && <span className="absolute -inset-y-1 w-1 rounded bg-ink" style={{ left: `min(calc(100% - 4px), ${at(have)})` }} />}
      </div>
      <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2"><span>Red: below {nf(min)}</span><span>Amber: reorder at {nf(reorder)}</span>{max > 0 && <span>Full: {nf(max)}</span>}
        {have !== null && state && <span className={cn("font-semibold", state[1])}>In stores now: {nf(have)} {uom}. {state[0]}.</span>}</p>
    </div>
  );
}

/**
 * The whole set-up of one item: what it is, its stock levels, where it comes from and its quality checks. The category comes first and
 * decides what is asked (lib/item-form.ts). A saved item also shows any other field it has a value in, so nothing in force is out of
 * sight; the two that never show (HSN code, and the crate flag on other categories) are posted back unchanged, because saving clears
 * what isn't posted.
 */
export function ItemSetup({ d = {}, have, suppliers, prices, presets, current = {}, assembled = false, made, used, action, draftAction, back, here, canDraft }: {
  d?: ItemDefaults; /** Usable stock now; null for a new item. */ have: number | null; suppliers: CatalogueOption[]; prices: { id: string; price: string }[];
  presets: PresetChoice[]; current?: Partial<Record<PresetStage, string>>; /** Its BOM has something fitted at assembly. */ assembled?: boolean;
  /** Where a part made here comes from: its BOM and mould. */ made?: React.ReactNode; /** Where it is used. */ used?: React.ReactNode;
  action: FormAction; draftAction: FormAction; back: string; /** This page, for the way back from a preset. */ here: string; canDraft: boolean;
}) {
  const [category, setCategory] = useState(d.category ?? "");
  const [uom, setUom] = useState(d.uom); // undefined until typed: follows the category
  const [code, setCode] = useState(d.code ?? ""), [name, setName] = useState(d.name ?? ""), [listed, setListed] = useState(prices.length);
  const [lv, setLv] = useState({ min: String(d.minStock ?? 0), reorder: String(d.reorderPoint ?? 0), max: String(d.maxStock ?? 0) });
  const [picks, setPicks] = useState(current);
  const chosen = category !== "", unit = uom ?? defaultUom(category), bought = isBought(category);
  const has = (k: OptionalItemField) => asksFor(category, k) || (k !== "stockTracked" && Boolean(d[k])) || (k === "maxRegrindPct" && d.maxRegrindPct === 0); // 0% regrind is a real limit
  const min = Number(lv.min), reorder = Number(lv.reorder), max = Number(lv.max), levels = min > 0 || reorder > 0 || max > 0;
  // A check it has a preset for shows even when its kind doesn't ask for it any more.
  const stages = [...new Set([...stagesFor(category, assembled), ...(category === d.category ? (Object.keys(current) as PresetStage[]) : [])])];
  const wrong = min > reorder ? "The reorder point must be at least the minimum." : max > 0 && reorder > max ? "The maximum must be at least the reorder point." : null;
  const needsSupplier = bought && category !== "RETURNABLE", lowSet = levels || category === "FG" || category === "REGRIND";
  const steps = [
    { id: "kind", label: "What kind of item", ok: chosen }, { id: "basic", label: "Basic details", ok: !!code.trim() && !!name.trim() }, { id: "levels", label: "How much to keep in stock", ok: lowSet && !wrong },
    { id: "source", label: "Where it comes from", ok: !needsSupplier || listed > 0 }, ...(stages.length ? [{ id: "checks", label: "Quality checks", ok: stages.every((s) => picks[s]) }] : []), ...(used ? [{ id: "used", label: "Where it's used", ok: true }] : []),
  ];
  const left = steps.filter((s) => !s.ok).map((s) => s.label.toLowerCase());
  const problem = !chosen ? "Choose what kind of item it is." : !code.trim() || !name.trim() ? "It needs a code and a name." : wrong;
  const level = (k: keyof typeof lv, field: string, label: string, word: string) => <ExplainField word={word}><label className={fieldLabel}>{label}<input name={field} type="number" step="any" min="0" required value={lv[k]} onChange={(e) => setLv({ ...lv, [k]: e.target.value })} className={cn(inputCls, "mt-0")} /></label></ExplainField>;
  return (
    <Form action={action} intents={{ draft: draftAction }} className="space-y-4">
      {d.id && <input type="hidden" name="id" value={d.id} />}
      <input type="hidden" name="back" value={back} /><input type="hidden" name="category" value={category} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[14rem_minmax(0,1fr)] xl:items-start">
        <nav aria-label="Sections" className="sticky top-32 hidden rounded-[10px] border border-line bg-surface p-2 xl:block">
          {steps.map((s, i) => (
            <a key={s.id} href={`#${s.id}`} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-[15px] hover:bg-surface-sunken">
              {s.ok ? <Check size={18} className="flex-none text-ok-ink" aria-label="Done" /> : <CircleAlert size={18} className="flex-none text-warn-ink" aria-label="Not set yet" />}<span>{i + 1}. {s.label}</span>
            </a>
          ))}
        </nav>
        <div className="min-w-0 space-y-4">
          <SetupCard n={1} id="kind" title="What kind of item" note="It decides what is asked below.">
            <div role="radiogroup" aria-label="Category" className="grid grid-cols-2 gap-2.5 md:grid-cols-3 2xl:grid-cols-4">
              {categoryChoices(d.category).map((c) => <button key={c} type="button" role="radio" aria-checked={category === c} onClick={() => setCategory(c)} className={choiceCls(category === c, "flex min-h-14 items-center gap-2.5 px-3.5 text-[15px] font-semibold max-sm:flex-col max-sm:items-start max-sm:justify-center max-sm:gap-1 max-sm:py-2.5")}><TypeTag category={c} />{itemType(c).name}</button>)}
            </div>
          </SetupCard>

          <Only when={chosen} className="min-w-0 space-y-4">
            <SetupCard n={2} id="basic" title="Basic details">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <label className={fieldLabel}>Code<input name="code" required value={code} onChange={(e) => setCode(e.target.value)} className={cn(inputCls, "mt-0")} /></label>
                <label className={cn(fieldLabel, "md:col-span-2")}>Name<input name="name" required value={name} onChange={(e) => setName(e.target.value)} className={cn(inputCls, "mt-0")} /></label>
                <ExplainField word="UOM"><label className={fieldLabel}>Counted in<input name="uom" required value={unit} onChange={(e) => setUom(e.target.value)} className={cn(inputCls, "mt-0")} /></label></ExplainField>
                <Only when={has("polymerGrade")}><label className={fieldLabel}>Make of material<input name="polymerGrade" defaultValue={d.polymerGrade ?? ""} placeholder="PP, ABS…" className={cn(inputCls, "mt-0")} /></label></Only>
                <Only when={has("packSize")}><ExplainField word="Pack / sack size"><label className={fieldLabel}>Pack / sack size<input name="packSize" type="number" step="any" min="0" defaultValue={d.packSize ?? ""} placeholder={defaultUom(category) === "KG" ? "e.g. 25 (kg)" : "e.g. 500"} className={cn(inputCls, "mt-0")} /></label></ExplainField></Only>
                <Only when={has("shelfLifeDays")}><ExplainField word="Shelf life (days)"><label className={fieldLabel}>Shelf life (days)<input name="shelfLifeDays" type="number" min="1" defaultValue={d.shelfLifeDays ?? ""} className={cn(inputCls, "mt-0")} /></label></ExplainField></Only>
                <Only when={has("maxRegrindPct")}><ExplainField word="Max regrind %"><label className={fieldLabel}>Max regrind %<input name="maxRegrindPct" type="number" step="any" min="0" max="100" defaultValue={d.maxRegrindPct ?? ""} className={cn(inputCls, "mt-0")} /></label></ExplainField></Only>
                {SHOW_HSN
                  ? <label className={fieldLabel}>HSN code<input name="hsnCode" inputMode="numeric" defaultValue={d.hsnCode ?? ""} placeholder="for challan / e-way bill" className={cn(inputCls, "mt-0")} /></label>
                  : d.hsnCode && <input type="hidden" name="hsnCode" value={d.hsnCode} />}
                <Only when={has("unitPrice")}>
                  {d.unitPrice == null ? <label className={fieldLabel}>Unit price (selling)<input name="unitPrice" type="number" step="any" min="0" className={cn(inputCls, "mt-0")} /></label>
                    : <div className={fieldLabel}>Unit price (selling)<p className="flex min-h-11 flex-col justify-center"><b>₹{d.unitPrice}</b><span className="text-sm font-normal text-ink-2">Change it from a customer&apos;s page; an admin approves</span></p></div>}
                </Only>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-8">
                <Only when={has("requiresCoa")}><label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]"><input name="requiresCoa" type="checkbox" defaultChecked={d.requiresCoa} className="size-5 accent-[var(--color-primary)]" /> COA required at GRN</label></Only>
                <Only when={has("stockTracked")}><label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]"><input name="stockTracked" type="checkbox" defaultChecked={d.stockTracked} className="size-5 accent-[var(--color-primary)]" /> Returnable containers we own: track their stock (leave off for customer-owned)</label></Only>
                {d.stockTracked && !has("stockTracked") && <input type="hidden" name="stockTracked" value="on" />}
              </div>
            </SetupCard>

            <SetupCard n={3} id="levels" title="How much to keep in stock" note={category === "FG" ? "Leave at 0 for a part made only to order." : "Materials to buy refills it from these."}>
              <div className="mb-4 grid grid-cols-2 gap-4 md:grid-cols-4">
                {level("min", "minStock", "Minimum", "Min stock")}{level("reorder", "reorderPoint", "Reorder point", "Reorder point (ROP)")}{level("max", "maxStock", "Maximum", "Max stock")}
                <Only when={has("safetyStock")}><ExplainField word="Safety stock"><label className={fieldLabel}>Safety stock<input name="safetyStock" type="number" step="any" min="0" defaultValue={d.safetyStock ?? 0} className={cn(inputCls, "mt-0")} /></label></ExplainField></Only>
              </div>
              <LevelBar min={min || 0} reorder={reorder || 0} max={max || 0} have={have} uom={unit} />
            </SetupCard>

            <SetupCard n={4} id="source" title="Where it comes from" note={bought ? "Everyone you can buy it from. Materials to buy suggests the cheapest; the buyer can pick another. Each supplier's page shows the same list." : category === "FG" ? "Moulded or assembled here." : "Ground here from runners and rejected parts."}>
              {/* Also follows the saved category: a bought item switched to a made-here one still posts its suppliers, so the server can refuse it. */}
              <Only when={bought || (d.category !== undefined && isBought(d.category))} className="min-w-0">
                <input type="hidden" name="suppliers" value="1" />
                <CatalogueRows kind="supplier" unit={unit} options={suppliers} initial={prices} onRows={setListed} emptyNote="No supplier yet: it is tracked in Stores, but can't be put on a PO until one is added." />
                <p className="mt-2 text-sm text-ink-2">A price on file is changed from the supplier&apos;s page, and an admin approves it.</p>
              </Only>
              {category === "FG" && (made ?? <p className="text-[15px] text-ink-2">Its BOM says the mould, the weight and what goes into it. Save the item first, then add its BOM.</p>)}
              {category === "REGRIND" && <p className="text-[15px] text-ink-2">It comes into stock when a job books runners or QA sends failed parts to regrind. How much may go back into a part is set on each BOM.</p>}
            </SetupCard>

            {stages.length > 0 && (
              <SetupCard n={5} id="checks" title="Quality checks" note="What QA checks at every lot of it. Without a preset the standard checks are used." right={<Link href="/masters/presets" className={actionButton("text")}>Manage QC presets</Link>}>
                <div className="space-y-3">
                  {stages.map((s) => {
                    const options = presets.filter((p) => p.stages.includes(s) && (p.categories.includes(category) || p.id === picks[s])), p = presets.find((x) => x.id === picks[s]);
                    return (
                      <div key={s} className={cn("rounded-[10px] border p-4", p ? "border-line" : "border-warn-ink/40 bg-warn-bg/40")}>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                          <span className="flex min-w-44 items-center gap-2"><StageTag stage={s} /><span className="text-sm text-ink-2">{presetStage(s).when}</span></span>
                          <select name={`preset_${s}`} aria-label={`${presetStage(s).label} preset`} value={picks[s] ?? ""} onChange={(e) => setPicks({ ...picks, [s]: e.target.value || undefined })} className={cn(inputCls, "mt-0 min-w-0 flex-[1_1_14rem]")}>
                            <option value="">No preset, the standard checks</option>{options.map((o) => <option key={o.id} value={o.id}>{o.name}{o.draft ? " (draft, not used yet)" : ""}</option>)}
                          </select>
                          {d.id && <Link href={p ? `/masters/presets/${p.id}?back=${encodeURIComponent(here)}` : `/masters/presets/new?stage=${s}&item=${d.id}&back=${encodeURIComponent(here)}`} className={actionButton("text")}>{p ? "Open" : "New preset"}</Link>}
                        </div>
                        {p && <p className="mt-2 text-[15px] text-ink-2"><b className="font-semibold text-ink">{p.sample}.</b> {p.checks.join(", ")}</p>}
                      </div>
                    );
                  })}
                </div>
              </SetupCard>
            )}
            {used && <SetupCard n={stages.length ? 6 : 5} id="used" title="Where it's used">{used}</SetupCard>}
          </Only>
        </div>
      </div>
      <SetupFoot problem={problem} told={left.length ? <span className="text-warn-ink">Can be saved. Not set yet: {left.join(", ")}.</span> : "Everything is set."}>
        {canDraft && chosen && <button name="intent" value="draft" className={actionButton("soft")}>Save as draft</button>}
        <button disabled={!!problem} className={actionButton("main", "min-w-36")}>Save item</button>
      </SetupFoot>
    </Form>
  );
}
