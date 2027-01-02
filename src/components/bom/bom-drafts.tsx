"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormAction } from "@/lib/action-result";
import { rowAction } from "@/components/action-button";
import { Form } from "@/components/form";
import { Badge } from "@/components/ui";
import { fmtMoment } from "@/lib/plant-time";

export interface DraftRow { id: string; kind: "PART" | "MASTER"; code: string; name: string; note: string | null; by: string | null; on: string; href: string }
const CHIPS = 5;

/** BOMs saved before they were finished, and parts named in a master BOM that have no BOM yet: each opens the editor where it stopped. */
export function BomDrafts({ rows, total, remove }: { rows: DraftRow[]; total: number; remove: FormAction }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  return (
    <section className="space-y-3 rounded-[10px] border border-warn-ink/25 bg-warn-bg px-4 py-3" aria-label="Drafts to finish">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-[15px] font-semibold text-warn-ink">{total} {total === 1 ? "draft" : "drafts"} to finish{rows.length < total && <span className="font-normal"> · {rows.length} found</span>}</h2>
        {!all && <ul className="flex min-w-0 flex-wrap gap-2">{rows.slice(0, CHIPS).map((d) => <li key={d.id}><Link href={d.href} title={d.name} className="inline-flex min-h-10 items-center rounded-full border border-warn-ink/30 bg-surface px-3.5 text-sm font-semibold hover:border-warn-ink">{d.code}</Link></li>)}</ul>}
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={rowAction("text", "sm:ml-auto")}>{all ? "Show less" : rows.length > CHIPS ? `See all ${rows.length}` : "Details"}</button>
      </div>
      {all && (
        <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto rounded-[10px] border border-line bg-surface">
          {rows.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
              <span className="min-w-0 flex-[2_1_14rem]"><span className="flex flex-wrap items-center gap-2 font-semibold">{d.code}{d.kind === "MASTER" && <Badge tone="info">Master BOM</Badge>}</span><span className="block text-sm text-ink-2">{d.name}</span></span>
              <span className="min-w-0 flex-[2_1_14rem] text-sm text-ink-2">{d.note && d.note !== "Master BOM" && <span className="block">{d.note}</span>}<span className="block">Saved {fmtMoment(new Date(d.on).getTime())}{d.by ? ` by ${d.by}` : ""}</span></span>
              <span className="flex items-center gap-1"><Link href={d.href} className={rowAction("soft")}>Finish</Link><Form action={remove}><input type="hidden" name="id" value={d.id} /><button className={rowAction("text", "text-danger-ink")} aria-label={`Delete the draft of ${d.code}`}>Delete</button></Form></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
