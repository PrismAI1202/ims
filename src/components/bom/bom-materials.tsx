"use client";

import { useState } from "react";
import { inputCls } from "@/components/flash";
import { TypeTag } from "@/components/mrp-table";
import { num, plural } from "@/components/partners/format";
import { BLEND_COLORS, Badge, DataTable, StackedBar } from "@/components/ui";
import { amountText, counted, needsFor, shortBy, shotsFor } from "@/lib/bom-need";
import { mouldingMin } from "@/lib/machine-plan";
import { fmtDuration, fmtMoment } from "@/lib/plant-time";
import type { BomRow } from "@/server/services/bom-view";
import { stageFor, stageLabel } from "@/server/services/bom-math";

const unit = (uom: string, n: number) => (uom === "NOS" ? (n === 1 ? "pc" : "pcs") : uom.toLowerCase());
const ORDER = ["RESIN", "MASTERBATCH", "BOP", "PACKAGING"];
const STAGE_ORDER = ["MOULDING", "ASSEMBLY", "PACKING"];

/**
 * The BOM page's one table: every default material with its supplier, how much the BOM puts in, and, for the parts typed at the top,
 * what to bring from the stores and whether they have it. The quantity opens at the BOM's own (set in Edit BOM); typing another here
 * only works the sums out again, it saves nothing.
 */
export function BomMaterials({ bom }: { bom: BomRow }) {
  const [text, setText] = useState(String(bom.defaultQty));
  const parts = Number(text), valid = Number.isInteger(parts) && parts > 0 && parts <= 1e8;
  const stageAt = (l: (typeof bom.lines)[number]) => STAGE_ORDER.indexOf(stageFor(l.kind, l.stage));
  const lines = [...bom.lines].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || stageAt(a) - stageAt(b) || (b.pct ?? 0) - (a.pct ?? 0));
  const needs = needsFor({ ...bom, lines }, valid ? parts : 0); // one per line, in line order (a material can be on two stages)
  const kg = needs.reduce((a, x) => a + (x.line.pct !== null ? x.qty : 0), 0);
  const perPart = bom.partWeightG + bom.runnerWeightG / Math.max(1, bom.cavities); // g from the hopper for one part, runner included

  const pctOf = (kind: string) => bom.lines.filter((l) => l.kind === kind).reduce((a, l) => a + (l.pct ?? 0), 0);
  const virgin = pctOf("RESIN"), mb = pctOf("MASTERBATCH"), regrind = Math.min(bom.regrindPct, virgin);
  const codes = (kind: string) => bom.lines.filter((l) => l.kind === kind).map((l) => l.code).join(" + ");
  const regrindCodes = bom.alternates.filter((a) => a.kind === "REGRIND").map((a) => a.label).join(" + ");
  const planQty = bom.plan ? Math.round(bom.plan.qty) : 0;

  return (
    <section className="space-y-3" aria-label="Default BOM">
      <h2 className="text-sm font-semibold">Default BOM</h2>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <label className="block text-[13px] font-semibold">Parts to make
          <input value={text} onChange={(e) => setText(e.target.value.replace(/[,\s]/g, ""))} inputMode="numeric" aria-invalid={!valid || undefined} aria-describedby="bom-sum"
            className={`${inputCls} block w-40`} />
        </label>
        <p id="bom-sum" className="pb-2.5 text-sm text-ink-3" aria-live="polite">
          {valid ? <>{plural(shotsFor(parts, bom.cavities), "shot")}, <b className="font-semibold text-ink">{num(kg)} kg</b> of blend with runners{bom.secPerPart !== null && <>, <b className="font-semibold text-ink">{fmtDuration(mouldingMin(parts, bom.secPerPart))}</b> on the machine plus the mould change</>}</> : <span className="text-danger-ink">Enter a whole number above 0.</span>}
        </p>
        <span className="flex flex-wrap items-center gap-2 pb-2.5 text-[13px]">
          {parts !== bom.defaultQty && <button type="button" onClick={() => setText(String(bom.defaultQty))} className="cursor-pointer font-semibold text-accent">Back to {num(bom.defaultQty)}</button>}
          {planQty > 0 && parts !== planQty && <button type="button" onClick={() => setText(String(planQty))} className="cursor-pointer font-semibold text-accent">On the machines: {num(planQty)}</button>}
        </span>
      </div>
      {bom.plan && (
        <p className="text-[13px] text-ink-2">
          {bom.plan.runs.map((r, i) => <span key={`${r.machine}${r.start}`}>{i > 0 && " · "}<b className="font-semibold">{r.machine}</b> {r.running ? <><Badge tone="info">Running now</Badge> until {fmtMoment(r.end)}</> : <>{fmtMoment(r.start)} to {fmtMoment(r.end)}</>}</span>)}
        </p>
      )}

      {virgin + mb > 0 && (
        <StackedBar parts={[
          { pct: virgin - regrind, color: BLEND_COLORS.virgin, label: `${virgin}%`, head: "RM", headNote: codes("RESIN"), title: `Resin ${codes("RESIN")}: ${virgin}% of the shot${regrind > 0 ? `, at least ${virgin - regrind}% with the most regrind` : ""}` },
          { pct: regrind, color: BLEND_COLORS.regrind, label: `≤${regrind}%`, head: "Regrind", headNote: `≤${regrind}%`, title: `Regrind ${regrindCodes}: up to ${regrind}% of the shot, in place of resin` },
          { pct: mb, color: BLEND_COLORS.masterbatch, label: `${mb}%`, head: "MB", headNote: `${mb}%`, title: `Masterbatch ${codes("MASTERBATCH")}: ${mb}% of the shot` },
        ]} />
      )}

      <DataTable>
        <thead>
          <tr>
            <th>Type</th><th>Material</th><th>Supplier</th><th>Needed for</th><th>In the BOM</th><th className="text-right">Per part</th>
            <th className="text-right">For {valid ? num(parts) : "—"}</th><th className="text-right">In stores</th><th>Stores</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => {
            const need = needs[i], qty = need?.qty ?? 0;
            // The same material at an earlier stage of this BOM takes its share of the stock first.
            const earlier = needs.slice(0, i).reduce((a, x) => a + (x.line.itemId === line.itemId ? x.qty : 0), 0);
            const stock = bom.stock[line.itemId] ?? 0, before = Math.min(stock, (bom.before[line.itemId] ?? 0) + earlier), short = shortBy(qty, stock, before);
            const one = line.pct !== null ? `${num(Math.round(line.pct * perPart * 10) / 1000)} g` : `${counted(line.uom) ? num(line.qtyPerPart!) : Number(line.qtyPerPart!.toFixed(4))} ${unit(line.uom, line.qtyPerPart!)}`;
            return (
              <tr key={`${line.itemId}-${line.stage ?? ""}`}>
                <td data-sort={ORDER.indexOf(line.kind)}><TypeTag category={line.category} /></td>
                <td data-sort={line.code}><span className="flex flex-col"><strong>{line.code}</strong><span className="text-xs text-ink-3">{line.name}</span></span></td>
                <td>{line.supplier ?? <span className="text-ink-3">—</span>}</td>
                <td data-sort={STAGE_ORDER.indexOf(stageFor(line.kind, line.stage))}>{stageLabel(stageFor(line.kind, line.stage))}</td>
                <td data-sort={line.pct ?? line.qtyPerPart ?? 0}>{amountText(line)}</td>
                <td className="whitespace-nowrap text-right font-mono" data-sort={line.pct !== null ? line.pct * perPart : line.qtyPerPart ?? 0}>{one}</td>
                <td className="whitespace-nowrap text-right" data-sort={qty}>
                  <span className="block font-semibold tabular-nums">{valid ? `${num(qty)} ${unit(line.uom, qty)}` : "—"}</span>
                  {valid && need?.packs !== null && need?.packs !== undefined && <span className="block text-xs text-ink-3">{plural(need.packs, "pack")} of {num(line.packSize!)} {unit(line.uom, 2)}</span>}
                </td>
                <td className="whitespace-nowrap text-right tabular-nums" data-sort={stock}>
                  {num(stock)} {unit(line.uom, stock)}
                  {before > 0 && <span className="block text-xs text-ink-3" title={bom.plan ? "Taken by jobs on the machines before this one" : "Taken by jobs on the machine plan"}>{num(before)} for {bom.plan ? "jobs before" : "the plan"}</span>}
                </td>
                <td data-sort={short}>{!valid ? "—" : short > 0 ? <Badge tone="danger">Short {num(short)} {unit(line.uom, short)}</Badge> : <Badge tone="ok">Enough</Badge>}</td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      <p className="text-xs text-ink-3">Good parts only, so allow extra for rejects. In stores is stock that passed QC, not what is already at a machine.</p>
    </section>
  );
}
