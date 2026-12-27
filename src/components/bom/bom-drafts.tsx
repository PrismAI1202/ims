"use client";

import Link from "next/link";
import type { FormAction } from "@/lib/action-result";
import { Form } from "@/components/form";
import { Badge, DataTable } from "@/components/ui";
import { CountPill } from "@/components/ui/count-pill";
import { fmtMoment } from "@/lib/plant-time";

export interface DraftRow { id: string; kind: "PART" | "MASTER"; code: string; name: string; note: string | null; by: string | null; on: string; href: string }

/** BOMs saved before they were finished, and parts named in a master BOM that have no BOM yet: each opens the editor where it stopped. */
export function BomDrafts({ rows, total, remove }: { rows: DraftRow[]; total: number; remove: FormAction }) {
  if (!rows.length) return null;
  return (
    <section className="space-y-2" aria-label="Drafts">
      <h2 className="flex items-center gap-2 text-sm font-semibold">Drafts to finish <CountPill n={total} />{rows.length < total && <span className="font-normal text-ink-3">{rows.length} found</span>}</h2>
      <DataTable scroll={rows.length > 6}>
        <thead><tr><th>Part</th><th>BOM</th><th>Note</th><th data-sort-default="desc">Saved</th><th /></tr></thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id}>
              <td data-sort={d.code}><span className="flex flex-col"><strong>{d.code}</strong><span className="text-xs text-ink-3">{d.name}</span></span></td>
              <td>{d.kind === "MASTER" ? <Badge tone="info">Master BOM</Badge> : <Badge tone="neutral">BOM</Badge>}</td>
              <td className="text-[13px] text-ink-2">{d.note ?? ""}{d.by && <span className="block text-xs text-ink-3">by {d.by}</span>}</td>
              <td className="whitespace-nowrap text-[13px]" data-sort={d.on}>{fmtMoment(new Date(d.on).getTime())}</td>
              <td className="text-right">
                <span className="flex items-center justify-end gap-3">
                  <Link href={d.href} scroll={false} className="whitespace-nowrap text-[13px] font-semibold text-accent">Finish →</Link>
                  <Form action={remove}><input type="hidden" name="id" value={d.id} /><button className="cursor-pointer text-[13px] font-semibold text-danger">Delete</button></Form>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </section>
  );
}
