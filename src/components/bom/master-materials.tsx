"use client";

import { useState } from "react";
import Link from "next/link";
import { inputCls } from "@/components/flash";
import { TypeTag } from "@/components/mrp-table";
import { num, plural } from "@/components/partners/format";
import { Badge, DataTable } from "@/components/ui";
import { counted, needsFor } from "@/lib/bom-need";
import { roundToPacks } from "@/lib/stores";
import type { BomRow } from "@/server/services/bom-view";
import type { MasterRow } from "@/server/services/master-bom";

const unit = (uom: string, n: number) => (uom === "NOS" ? (n === 1 ? "pc" : "pcs") : uom.toLowerCase());
const status = (short: number, uom: string) => (short > 0 ? <Badge tone="danger">Short {num(short)} {unit(uom, short)}</Badge> : <Badge tone="ok">Enough</Badge>);

/**
 * A master BOM worked out for a number of assemblies: the parts (and whether each has its BOM), the assembly's own inserts and packing,
 * and the raw materials to mould the parts that aren't in stock. The number opens at the master BOM's own; typing another saves nothing.
 */
export function MasterMaterials({ master, boms, stock }: { master: MasterRow; boms: BomRow[]; stock: Record<string, number> }) {
  const [text, setText] = useState(String(master.defaultQty));
  const n = Number(text), valid = Number.isInteger(n) && n > 0 && n <= 1e7;
  const k = valid ? n : 0;

  // Parts still to mould, and what they take, added up by material over all the parts.
  const toMould = new Map(master.parts.map((p) => [p.itemId, Math.max(0, Math.ceil(p.qty * k - (stock[p.itemId] ?? 0)))]));
  const raw = new Map<string, { line: BomRow["lines"][number]; qty: number; stock: number; parts: string[] }>();
  for (const c of boms) {
    const parts = toMould.get(c.fgItemId) ?? 0;
    if (!parts) continue;
    for (const need of needsFor(c, parts)) {
      const r = raw.get(need.line.itemId) ?? { line: need.line, qty: 0, stock: c.stock[need.line.itemId] ?? 0, parts: [] };
      r.qty += need.qty; r.parts.push(c.code);
      raw.set(need.line.itemId, r);
    }
  }
  const rawRows = [...raw.values()].sort((a, b) => ["RESIN", "MASTERBATCH", "BOP", "PACKAGING"].indexOf(a.line.kind) - ["RESIN", "MASTERBATCH", "BOP", "PACKAGING"].indexOf(b.line.kind) || b.qty - a.qty);
  const missing = master.parts.filter((p) => !p.state || "draftId" in p.state);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <label className="block text-[13px] font-semibold">Assemblies to make
          <input value={text} onChange={(e) => setText(e.target.value.replace(/[,\s]/g, ""))} inputMode="numeric" aria-invalid={!valid || undefined} className={`${inputCls} block w-40`} />
        </label>
        {!valid && <p className="pb-2.5 text-sm text-danger-ink">Enter a whole number above 0.</p>}
        {valid && n !== master.defaultQty && <button type="button" onClick={() => setText(String(master.defaultQty))} className="cursor-pointer pb-2.5 text-[13px] font-semibold text-accent">Back to {num(master.defaultQty)}</button>}
      </div>

      <section className="space-y-2" aria-label="Parts">
        <h2 className="text-sm font-semibold">Parts</h2>
        <DataTable>
          <thead><tr><th>Type</th><th>Part</th><th>BOM</th><th className="text-right">Per assembly</th><th className="text-right">For {valid ? num(n) : "—"}</th><th className="text-right">In stock</th><th className="text-right">To mould</th></tr></thead>
          <tbody>
            {master.parts.map((p) => {
              const need = Math.ceil(p.qty * k), have = stock[p.itemId] ?? 0;
              return (
                <tr key={p.itemId}>
                  <td><TypeTag category="FG" /></td>
                  <td data-sort={p.code}><span className="flex flex-col"><strong>{p.code}</strong><span className="text-xs text-ink-3">{p.name}</span></span></td>
                  <td>{p.state && "bomId" in p.state ? <Link href={`/bom/${p.state.bomId}`} className="text-[13px] font-semibold text-accent">Open BOM</Link>
                    : p.state ? <Link href={`/bom?draft=${p.state.draftId}`} className="text-[13px] font-semibold text-warn-ink">Draft: finish it →</Link>
                      : <Badge tone="danger">No BOM yet</Badge>}</td>
                  <td className="text-right font-mono">{num(p.qty)}</td>
                  <td className="text-right font-semibold tabular-nums">{valid ? num(need) : "—"}</td>
                  <td className="text-right tabular-nums">{num(have)}</td>
                  <td className="text-right" data-sort={toMould.get(p.itemId) ?? 0}>{!valid ? "—" : (toMould.get(p.itemId) ?? 0) > 0 ? <b className="font-semibold">{num(toMould.get(p.itemId)!)}</b> : <Badge tone="ok">In stock</Badge>}</td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
        {missing.length > 0 && <p className="text-xs text-warn-ink">{missing.map((p) => p.code).join(", ")} {missing.length === 1 ? "has" : "have"} no finished BOM, so {missing.length === 1 ? "its" : "their"} materials aren&apos;t counted below.</p>}
      </section>

      <section className="space-y-2" aria-label="Inserts and packing">
        <h2 className="text-sm font-semibold">Inserts and packing for the assembly</h2>
        {master.materials.length === 0 ? <p className="rounded-xl border border-line bg-white p-3 text-sm text-ink-3">None.</p> : (
          <DataTable>
            <thead><tr><th>Type</th><th>Material</th><th>Supplier</th><th className="text-right">Per assembly</th><th className="text-right">For {valid ? num(n) : "—"}</th><th className="text-right">In stores</th><th>Stores</th></tr></thead>
            <tbody>
              {master.materials.map((m) => {
                const raw = m.qty * k, qty = counted(m.uom) ? Math.ceil(raw - 1e-6) : Math.ceil(raw * 100 - 1e-6) / 100, have = stock[m.itemId] ?? 0, packs = roundToPacks(qty, m.packSize).packs;
                return (
                  <tr key={m.itemId}>
                    <td><TypeTag category={m.category} /></td>
                    <td data-sort={m.code}><span className="flex flex-col"><strong>{m.code}</strong><span className="text-xs text-ink-3">{m.name}</span></span></td>
                    <td>{m.supplier ?? <span className="text-ink-3">—</span>}</td>
                    <td className="text-right font-mono">{num(m.qty)} {unit(m.uom, m.qty)}</td>
                    <td className="text-right" data-sort={qty}><span className="block font-semibold tabular-nums">{valid ? `${num(qty)} ${unit(m.uom, qty)}` : "—"}</span>{valid && packs !== null && <span className="block text-xs text-ink-3">{plural(packs, "pack")} of {num(m.packSize!)}</span>}</td>
                    <td className="text-right tabular-nums">{num(have)} {unit(m.uom, have)}</td>
                    <td>{valid ? status(Math.max(0, Math.round((qty - have) * 100) / 100), m.uom) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        )}
      </section>

      <section className="space-y-2" aria-label="Raw materials for the parts">
        <h2 className="text-sm font-semibold">Raw materials to mould the parts not in stock</h2>
        {!valid ? null : rawRows.length === 0 ? <p className="rounded-xl border border-line bg-white p-3 text-sm text-ink-3">{missing.length === master.parts.length ? "No part has a finished BOM yet." : "Every part is in stock: nothing to mould."}</p> : (
          <DataTable>
            <thead><tr><th>Type</th><th>Material</th><th>Supplier</th><th>For</th><th className="text-right">Needed</th><th className="text-right">In stores</th><th>Stores</th></tr></thead>
            <tbody>
              {rawRows.map((r) => {
                const qty = Math.round(r.qty * 100) / 100;
                return (
                  <tr key={r.line.itemId}>
                    <td><TypeTag category={r.line.category} /></td>
                    <td data-sort={r.line.code}><span className="flex flex-col"><strong>{r.line.code}</strong><span className="text-xs text-ink-3">{r.line.name}</span></span></td>
                    <td>{r.line.supplier ?? <span className="text-ink-3">—</span>}</td>
                    <td className="text-[13px] text-ink-2">{r.parts.join(", ")}</td>
                    <td className="text-right font-semibold tabular-nums" data-sort={qty}>{num(qty)} {unit(r.line.uom, qty)}</td>
                    <td className="text-right tabular-nums">{num(r.stock)} {unit(r.line.uom, r.stock)}</td>
                    <td>{status(Math.max(0, Math.round((qty - r.stock) * 100) / 100), r.line.uom)}</td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        )}
        <p className="text-xs text-ink-3">Good parts only, so allow extra for rejects. Stock counts what passed QC; it doesn&apos;t hold any back for other jobs on the plan.</p>
      </section>
    </div>
  );
}
