"use client";

import { useState } from "react";
import { inputCls } from "@/components/flash";
import { TypeTag } from "@/components/mrp-table";
import { num, plural } from "@/components/partners/format";
import { Badge, Card } from "@/components/ui";
import { needsFor, shortBy, shotsFor } from "@/lib/bom-need";
import { fmtMoment } from "@/lib/plant-time";
import type { BomRow } from "@/server/services/bom-view";
import { Blend } from "./recipe";

const unit = (uom: string, n: number) => (uom === "NOS" ? (n === 1 ? "pc" : "pcs") : uom.toLowerCase());

/** One part's recipe worked out for a quantity: what to bring from the stores, and whether they have it. */
export function WhatToBring({ bom }: { bom: BomRow }) {
  const [text, setText] = useState(String(bom.plan?.qty || 1000));
  const parts = Number(text), valid = Number.isInteger(parts) && parts > 0 && parts <= 1e8;
  const needs = needsFor(bom, valid ? parts : 0);
  const kg = needs.reduce((a, x) => a + (x.line.pct !== null ? x.qty : 0), 0);
  return (
    <div className="space-y-4">
      {bom.plan && (
        <Card className="space-y-1 text-sm">
          <h3 className="font-semibold">On the machines</h3>
          <ul className="space-y-1">
            {bom.plan.runs.map((r) => <li key={`${r.machine}${r.start}`} className="flex flex-wrap items-center gap-x-2"><b className="font-semibold">{r.machine}</b>{r.running ? <><Badge tone="info">Running now</Badge> until {fmtMoment(r.end)}</> : <>{fmtMoment(r.start)} to {fmtMoment(r.end)}</>}</li>)}
          </ul>
        </Card>
      )}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block text-[13px] font-semibold">Parts to make
            <input value={text} onChange={(e) => setText(e.target.value.replace(/[,\s]/g, ""))} inputMode="numeric" aria-invalid={!valid || undefined} aria-describedby="bring-sum" className={`${inputCls} block max-w-44`} />
          </label>
          <p id="bring-sum" className="text-sm text-ink-3" aria-live="polite">
            {valid ? <>{plural(shotsFor(parts, bom.cavities), "shot")}, <b className="font-semibold text-ink">{num(kg)} kg</b> with runners</> : <span className="text-danger-ink">Enter a whole number above 0.</span>}
          </p>
        </div>
        <h3 className="border-t border-line pt-3 font-semibold">What to bring</h3>
        <ul className="divide-y divide-line">
          {needs.map(({ line, qty, packs }) => {
            const stock = bom.stock[line.itemId] ?? 0, before = Math.min(stock, bom.before[line.itemId] ?? 0), short = shortBy(qty, stock, before);
            return (
              <li key={line.itemId} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-2.5 text-sm first:pt-0 last:pb-0">
                <TypeTag category={line.category} />
                <span className="min-w-0"><span className="block font-semibold">{line.name}</span><span className="block text-[13px] text-ink-3">{line.name.includes(line.code) ? "" : `${line.code}, `}{line.pct !== null ? `${line.pct}% of the blend` : line.qtyPerPart! >= 1 ? `${num(line.qtyPerPart!)} in every part` : `1 for every ${num(Math.round(1 / line.qtyPerPart!))} parts`}</span></span>
                <span className="text-right"><span className="block text-base font-semibold tabular-nums">{valid ? `${num(qty)} ${unit(line.uom, qty)}` : "—"}</span>{valid && packs !== null && <span className="block text-[13px] text-ink-3">{plural(packs, "sack")} of {num(line.packSize!)} {unit(line.uom, 2)}</span>}</span>
                <span className="col-start-2 col-end-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
                  {valid && (short > 0 ? <Badge tone="danger">Short by {num(short)} {unit(line.uom, short)}</Badge> : <Badge tone="ok">Enough</Badge>)}
                  <span>{num(stock)} {unit(line.uom, stock)} in stores{before > 0 && `, ${num(before)} of it for ${bom.plan ? "jobs before this one" : "jobs on the plan"}`}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="border-t border-line pt-3 text-[13px] text-ink-3">Good parts only: allow extra for rejects. Stores counts stock that has passed QC, not what is already at the machine.</p>
      </Card>
      <Card className="space-y-2 text-sm">
        <h3 className="font-semibold">Blend</h3>
        <Blend lines={bom.lines} bar="w-full" />
        {bom.maxRegrindPct !== null && <p className="text-ink-2">Never use more than <b className="font-semibold">{num(bom.maxRegrindPct)}% regrind</b> with this resin.</p>}
      </Card>
    </div>
  );
}
