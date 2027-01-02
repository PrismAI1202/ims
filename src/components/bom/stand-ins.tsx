"use client";

import { Minus, Plus, Trash2 } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { inputCls } from "@/components/flash";
import { Switch } from "@/components/setup/controls";
import { addCls } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";
import type { BomItem } from "@/components/bom-form";
import { resinShares } from "@/server/services/bom-math";

// Card "Stand-ins" of the BOM and master BOM editors: what the store may give in place of each material, and how much of it. Ticked grades
// post as repeated `altGrade` = "materialId|gradeId" with one limit per material, `altPct_<material>` (% of that material, all its grades
// together; 100 = any amount). Regrind rows post as `altRegrindFor`, `altRegrindItem` and `altRegrindPct` (% of the shot weight).

export interface StandInGrade { id: string; name: string; supplier: string; /** Another make (a material of its own), or the same one from another supplier. */ kind: "make" | "supplier"; approved: boolean }
/** The equivalent group of a material, without what QA rejected. */
export interface StandInGroup { id: string; name: string; itemId: string; grades: StandInGrade[] }
export interface AltState { grades: string[]; /** By material, as typed. Missing: any amount. */ limits: Record<string, string>; regrind: { key: number; forItemId: string; itemId: string; pct: string }[] }

/** A material of the recipe, and how much of it goes into one part, for "= up to 18.9 g a part". */
export interface StandInFor { itemId: string; word: string; label: string; perPart: number | null; unit: string; grade?: string | null; /** Resin: its % of the shot and the most regrind it takes. */ resin?: { pct: number; maxRegrind: number | null } }

const r1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-IN");
const KIND = { make: "Other make", supplier: "Other supplier" };
const limitOf = (s: AltState, itemId: string) => { const v = s.limits[itemId]; return v === undefined ? 100 : Number(v); };

/** − 25% +, where the number can be typed too. */
export function PctStepper({ label, value, set, step, max, name }: { label: string; value: string; set: (v: string) => void; step: number; max: number; name?: string }) {
  const n = Number(value) || 0;
  const btn = "flex size-12 flex-none cursor-pointer items-center justify-center rounded-[10px] border border-border-strong bg-surface text-ink hover:bg-surface-sunken disabled:cursor-default disabled:opacity-40";
  const go = (d: number) => set(String(Math.min(max, Math.max(step, d > 0 ? Math.floor(n / step + 1e-9) * step + step : Math.ceil(n / step - 1e-9) * step - step))));
  return (
    <span className="flex items-center gap-2">
      <button type="button" aria-label={`Less ${label}`} disabled={n <= step} onClick={() => go(-1)} className={btn}><Minus size={18} aria-hidden /></button>
      <span className="relative block w-24">
        <input name={name} type="number" required step="any" min="0.001" max={max} inputMode="decimal" aria-label={`Most ${label}, in percent`} value={value} onChange={(e) => set(e.target.value)} className={cn(inputCls, "mt-0 h-12 pr-8 text-right text-lg font-semibold tabular-nums md:h-12")} />
        <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-semibold text-ink-3">%</span>
      </span>
      <button type="button" aria-label={`More ${label}`} disabled={n >= max} onClick={() => go(1)} className={btn}><Plus size={18} aria-hidden /></button>
    </span>
  );
}

const box = (on: boolean, tone: "blue" | "amber") => cn("flex flex-col gap-3 rounded-[10px] border p-4", !on ? "border-line bg-surface-sunken" : tone === "blue" ? "border-primary-soft bg-primary-soft" : "border-warn-bg bg-warn-bg");
const link = "font-semibold text-primary-ink underline-offset-2 hover:underline";

export function StandIns({ materials, groups, regrinds, state, onChange, canGroups }: {
  materials: StandInFor[]; groups: StandInGroup[]; /** Regrind items; none on a master BOM. */ regrinds: BomItem[]; state: AltState; onChange: (s: AltState) => void; canGroups: boolean;
}) {
  const grouped = materials.flatMap((m) => { const g = groups.find((x) => x.itemId === m.itemId); return g && g.grades.length ? [{ m, g }] : []; });
  const bare = materials.filter((m) => !grouped.some((x) => x.m.itemId === m.itemId)), resins = materials.filter((m) => m.resin);
  const key = (m: StandInFor, x: StandInGrade) => `${m.itemId}|${x.id}`;
  const ticked = (m: StandInFor, g: StandInGroup) => g.grades.filter((x) => x.approved && state.grades.includes(key(m, x)));
  const setLimit = (itemId: string, v: string) => onChange({ ...state, limits: { ...state.limits, [itemId]: v } });
  const setRow = (k: number, patch: Partial<AltState["regrind"][number]>) => onChange({ ...state, regrind: state.regrind.map((r) => (r.key === k ? { ...r, ...patch } : r)) });
  const fits = (m: StandInFor) => regrinds.filter((x) => !m.grade || !x.polymerGrade || x.polymerGrade === m.grade || state.regrind.some((r) => r.forItemId === m.itemId && r.itemId === x.id));

  if (materials.length === 0) return <p className="text-[15px] text-ink-2">Choose the materials above first.</p>;
  return (
    <div className="space-y-3">
      {grouped.map(({ m, g }) => {
        const ok = g.grades.filter((x) => x.approved), on = ticked(m, g), limit = state.limits[m.itemId] ?? "100", n = Number(limit);
        const toggle = (yes: boolean) => onChange({ ...state, grades: [...state.grades.filter((k) => !k.startsWith(`${m.itemId}|`)), ...(yes ? ok.map((x) => key(m, x)) : [])] });
        return (
          <div key={m.itemId} role="group" aria-label={`Stand-ins for ${m.label}`} className={box(on.length > 0, "blue")}>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <div className="min-w-0 flex-[1_1_18rem]">
                <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">For {m.word}: {m.label}</p>
                <p className="text-lg font-semibold">Group: {canGroups ? <a href={`/bom/groups?id=${g.id}`} target="_blank" rel="noopener" className="underline-offset-2 hover:underline">{g.name}</a> : g.name}</p>
              </div>
              <Switch label="Allow" on={on.length > 0} set={toggle} disabled={ok.length === 0} />
            </div>
            <div className="flex flex-wrap gap-2">
              {g.grades.map((x) => {
                const k = key(m, x), yes = state.grades.includes(k) && x.approved;
                return (
                  <label key={x.id} className={cn("flex min-h-11 max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border bg-surface px-3 py-1.5 text-sm", yes ? "border-primary" : "border-border-strong", x.approved ? "cursor-pointer" : "opacity-75")}>
                    <input type="checkbox" name="altGrade" value={k} checked={yes} disabled={!x.approved} className="size-4.5 accent-primary" onChange={() => onChange({ ...state, grades: yes ? state.grades.filter((y) => y !== k) : [...state.grades, k] })} />
                    <b className="min-w-0 font-semibold [overflow-wrap:anywhere]">{x.name}</b><span className="text-ink-2">{x.supplier}</span>
                    <span className="rounded-md bg-surface-sunken px-1.5 py-0.5 text-[13px] font-medium text-ink-2">{KIND[x.kind]}</span>
                    <span className={cn("rounded-md px-1.5 py-0.5 text-[13px] font-semibold", x.approved ? "bg-ok-bg text-ok-ink" : "bg-warn-bg text-warn-ink")}>{x.approved ? "QA approved" : "Waiting for QA"}</span>
                  </label>
                );
              })}
            </div>
            {ok.length === 0 && <p className="text-sm text-ink-2">It can be allowed once QA approves one.</p>}
            {on.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="text-lg font-semibold">Up to</span>
                <PctStepper name={`altPct_${m.itemId}`} label={`stand-in for ${m.label}`} value={limit} set={(v) => setLimit(m.itemId, v)} step={5} max={100} />
                <span className="flex flex-wrap gap-1.5">
                  {[10, 25, 50, 100].map((p) => <button key={p} type="button" aria-pressed={n === p} onClick={() => setLimit(m.itemId, String(p))} className={cn("min-h-11 cursor-pointer rounded-full border px-4 text-[15px] font-semibold", n === p ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface hover:bg-surface-sunken")}>{p === 100 ? "Any" : `${p}%`}</button>)}
                </span>
                <span className="text-[15px] text-ink-2">{n >= 100 ? "Can fully replace it." : m.perPart && n > 0 ? `of it, up to ${r1((m.perPart * n) / 100)} ${m.unit} a part` : "of it"}</span>
              </div>
            )}
          </div>
        );
      })}

      {bare.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[10px] border-2 border-dashed border-border-strong px-4 py-3 text-[15px]">
          <p className="min-w-0 flex-[1_1_18rem] text-ink-2 [overflow-wrap:anywhere]"><b className="font-semibold text-ink">{bare.map((m) => m.label).join(", ")}</b> {bare.length === 1 ? "has" : "have"} no stand-ins to choose from yet.</p>
          {canGroups && <a href={bare.length === 1 && !groups.some((g) => g.itemId === bare[0].itemId) ? `/bom/groups?panel=new&item=${bare[0].itemId}` : "/bom/groups"} target="_blank" rel="noopener" className={cn(link, "inline-flex min-h-11 items-center")}>{bare.length === 1 ? "Make a group" : "Equivalent groups"}</a>}
        </div>
      )}

      {resins.map((m) => {
        const rows = state.regrind.filter((r) => r.forItemId === m.itemId), limit = m.resin!.maxRegrind, options = fits(m);
        const free = options.filter((x) => !rows.some((r) => r.itemId === x.id));
        const add = () => onChange({ ...state, regrind: [...state.regrind, { key: Math.max(0, ...state.regrind.map((r) => r.key)) + 1, forItemId: m.itemId, itemId: free.length === 1 ? free[0].id : "", pct: String(Math.min(10, limit ?? 10, m.resin!.pct || 10)) }] });
        return regrinds.length === 0 && rows.length === 0 ? null : (
          <div key={m.itemId} role="group" aria-label={`Regrind for ${m.label}`} className={box(rows.length > 0, "amber")}>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <div className="min-w-0 flex-[1_1_18rem]"><p className="text-sm text-ink-2 [overflow-wrap:anywhere]">For resin: {m.label}</p><p className="text-lg font-semibold">Regrind</p></div>
              <Switch label="Allow" on={rows.length > 0} set={(yes) => (yes ? add() : onChange({ ...state, regrind: state.regrind.filter((r) => r.forItemId !== m.itemId) }))} />
            </div>
            {rows.map((r) => (
              <div key={r.key} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <input type="hidden" name="altRegrindFor" value={m.itemId} />
                <select name="altRegrindItem" required aria-label={`Regrind for ${m.label}`} value={r.itemId} onChange={(e) => setRow(r.key, { itemId: e.target.value })} className={cn(inputCls, "mt-0 min-h-12 w-auto min-w-0 flex-[1_1_14rem]")}>
                  <option value="">Choose the regrind</option>
                  {options.map((x) => <option key={x.id} value={x.id} disabled={rows.some((y) => y.key !== r.key && y.itemId === x.id)}>{x.code} · {x.name}</option>)}
                </select>
                <span className="text-lg font-semibold">Up to</span>
                <PctStepper name="altRegrindPct" label="regrind" value={r.pct} set={(v) => setRow(r.key, { pct: v })} step={1} max={limit ?? 100} />
                <span className="text-[15px] text-ink-2">of the shot weight{limit !== null ? `. This resin allows ${limit}% at most.` : ""}</span>
                {rows.length > 1 && <button type="button" aria-label="Remove this regrind" onClick={() => onChange({ ...state, regrind: state.regrind.filter((x) => x.key !== r.key) })} className={actionButton("text", "text-danger-ink")}><Trash2 size={18} aria-hidden /></button>}
              </div>
            ))}
            {rows.length > 0 && options.length > rows.length && <button type="button" onClick={add} className={cn(addCls, "self-start bg-surface")}><Plus size={16} aria-hidden /> Another regrind</button>}
          </div>
        );
      })}

      {resins.map((m) => {
        const g = groups.find((x) => x.itemId === m.itemId), grades = g ? ticked(m, g).length > 0 : false;
        const rg = state.regrind.filter((r) => r.forItemId === m.itemId).reduce((a, r) => a + (Number(r.pct) || 0), 0), pct = m.resin!.pct;
        if (!(pct > 0) || (!grades && rg === 0)) return null;
        const limit = limitOf(state, m.itemId), s = resinShares(pct, grades ? (limit >= 100 ? null : limit) : 0, rg), over = s.grades + s.regrind > pct + 1e-6;
        const of = (x: number) => Math.round((Math.min(x, pct) / pct) * 1000) / 10, parts = [{ label: m.label, n: of(s.stays), cls: "bg-primary" }, { label: "Stand-in", n: of(s.grades), cls: "bg-primary/40" }, { label: "Regrind", n: of(s.regrind), cls: "bg-warn-ink/45" }];
        return (
          <div key={m.itemId} className="space-y-2 rounded-[10px] border border-line p-4">
            <p className="flex flex-wrap justify-between gap-x-4 text-[15px]"><b className="font-semibold">Most the resin can change</b><span className={cn("font-semibold", over ? "text-danger-ink" : "text-ok-ink")}>{over ? "Stand-in and regrind together are more than the resin" : s.stays > 0 ? `At least ${of(s.stays)}% stays ${m.label}` : "All of it can be replaced"}</span></p>
            <div aria-hidden className="flex h-4 overflow-hidden rounded-full bg-surface-sunken">{parts.map((p) => <span key={p.label} className={p.cls} style={{ width: `${p.n}%` }} />)}</div>
            <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2">{parts.filter((p) => p.n > 0).map((p) => <span key={p.label} className="inline-flex items-center gap-2"><span aria-hidden className={cn("size-3 rounded-full", p.cls)} />{p.label} {p.label === m.label ? "" : "up to "}{p.n}%</span>)}</p>
          </div>
        );
      })}
    </div>
  );
}
