"use client";

import { useRouter } from "next/navigation";
import { Badge, DataTable } from "@/components/ui";
import { num } from "@/components/partners/format";
import type { MasterRow } from "@/server/services/master-bom";

/** Master BOMs: each assembly, what it is made of, and whether every part's BOM is finished. A row opens the master BOM. */
export function MasterTable({ rows, empty }: { rows: MasterRow[]; empty: string }) {
  const router = useRouter();
  if (!rows.length) return <p className="rounded-xl border border-line bg-white p-4 text-sm text-ink-3">{empty}</p>;
  return (
    <DataTable>
      <thead><tr><th>Assembly</th><th>Parts</th><th>Inserts and packing</th><th>Customers</th><th>BOMs of the parts</th></tr></thead>
      <tbody>
        {rows.map((m) => {
          const open = m.parts.filter((p) => !p.state || "draftId" in p.state).length;
          const go = () => router.push(`/bom/master/${m.id}`);
          return (
            <tr key={m.id} tabIndex={0} onClick={go} onKeyDown={(e) => e.key === "Enter" && go()} className="cursor-pointer hover:bg-surface-sunken">
              <td data-sort={m.code}><span className="flex flex-col py-1"><strong>{m.title}</strong><span className="text-xs text-ink-3">{m.model ? m.name : m.code}</span></span></td>
              <td className="text-[13px]">{m.parts.map((p) => `${num(p.qty)} × ${p.code}`).join(", ")}</td>
              <td className="text-[13px] text-ink-2">{m.materials.length ? m.materials.map((x) => x.code).join(", ") : "—"}</td>
              <td className="text-[13px] text-ink-2">{m.customers.map((c) => c.name).join(", ") || "—"}</td>
              <td data-sort={open}>{open ? <Badge tone="warn">{open} to finish</Badge> : <Badge tone="ok">All finished</Badge>}</td>
            </tr>
          );
        })}
      </tbody>
    </DataTable>
  );
}
