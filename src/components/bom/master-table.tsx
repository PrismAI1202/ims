"use client";

import { useRouter } from "next/navigation";
import { Badge, DataTable } from "@/components/ui";
import { num } from "@/components/partners/format";
import { QcCell, type ItemQc } from "./qc-strip";
import type { MasterRow } from "@/server/services/master-bom";

/** Master BOMs: each assembly, what it is made of, and whether every part's BOM is finished. A row opens the master BOM. */
export function MasterTable({ rows, empty, qc, machines }: { rows: MasterRow[]; empty: string; qc: Record<string, ItemQc>; /** Where each part is on the plan, by part. */ machines: Record<string, string> }) {
  const router = useRouter();
  if (!rows.length) return <p className="rounded-xl border border-line bg-white p-4 text-sm text-ink-3">{empty}</p>;
  return (
    <DataTable>
      <thead><tr><th>Assembly</th><th>Parts in it</th><th>Inserts and packing</th><th>Stand-ins</th><th>QC presets</th><th>Machine</th><th>BOMs of the parts</th></tr></thead>
      <tbody>
        {rows.map((m) => {
          const open = m.parts.filter((p) => !p.state || "draftId" in p.state).length;
          const go = () => router.push(`/bom/master/${m.id}`);
          return (
            <tr key={m.id} tabIndex={0} onClick={go} onKeyDown={(e) => e.key === "Enter" && go()} className="cursor-pointer hover:bg-surface-sunken">
              <td data-sort={m.code}><span className="flex flex-col py-1"><strong>{m.title}</strong><span className="text-xs text-ink-3">{m.model ? m.name : m.code}</span>{m.customers.length > 0 && <span className="text-[13px] text-ink-3">{m.customers.map((c) => c.name).join(", ")}</span>}</span></td>
              <td className="text-[13px]">{m.parts.map((p) => `${num(p.qty)} × ${p.code}`).join(", ")}</td>
              <td className="text-[13px] text-ink-2">{m.materials.length ? m.materials.map((x) => x.code).join(", ") : "—"}</td>
              <td className="text-[13px] text-ink-2">{m.alternates.length ? m.alternates.map((a) => <span key={a.gradeId} className="block">{a.name}{a.maxPct !== null && ` ≤ ${num(a.maxPct)}%`}</span>) : "None"}</td>
              <td><QcCell qc={qc[m.fgItemId]} /></td>
              <td className="text-[13px]">{m.parts.some((p) => machines[p.itemId]) ? m.parts.filter((p) => machines[p.itemId]).map((p) => <span key={p.itemId} className="block"><b className="font-semibold">{machines[p.itemId]}</b> <span className="text-ink-3">{p.code}</span></span>) : <span className="text-ink-3">Not this week</span>}</td>
              <td data-sort={open}>{open ? <Badge tone="warn">{open} to finish</Badge> : <Badge tone="ok">All finished</Badge>}</td>
            </tr>
          );
        })}
      </tbody>
    </DataTable>
  );
}
