"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormAction } from "@/lib/action-result";
import { Form } from "@/components/form";
import { btnCls, btnDangerCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { CountPill } from "@/components/ui/count-pill";
import { Card } from "@/components/ui";

export interface BomRequest { id: string; code: string; name: string; note: string | null; by: string | null; on: string; po: string | null; customer: string | null; /** Its BOM was started and saved as a draft. */ draftId: string | null }

/** What the planner asked for: products on a customer PO that have no BOM. Each one is made here, or turned down with a reason. */
export function BomRequests({ rows, refuse }: { rows: BomRequest[]; refuse: FormAction }) {
  const [no, setNo] = useState<string | null>(null);
  if (rows.length === 0) return null;
  return (
    <Card className="space-y-1">
      <h2 className="flex items-center gap-2 text-[17px] font-semibold">Asked for by the planner <CountPill n={rows.filter((r) => !r.draftId).length} /></h2>
      <p className="text-[13px] text-ink-3">The customer PO can&apos;t be confirmed until the product has a BOM.</p>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="space-y-3 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="min-w-0 text-sm"><span className="font-mono font-semibold">{r.code}</span> <span className="font-semibold">{r.name}</span>
                <span className="block text-[13px] text-ink-3">{r.customer ? `${r.customer}, PO ${r.po}. ` : ""}Asked {new Date(r.on).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}{r.by ? ` by ${r.by}` : ""}</span>
                {r.note && <span className="block text-[13px] text-ink-2">{r.note}</span>}
              </span>
              <span className="flex gap-2">
                <button type="button" aria-expanded={no === r.id} onClick={() => setNo(no === r.id ? null : r.id)} className={btnSecondaryCls}>Refuse</button>
                <Link href={r.draftId ? `/bom?draft=${r.draftId}` : `/bom?request=${r.id}`} scroll={false} className={btnCls}>{r.draftId ? "Finish draft" : "Create BOM"}</Link>
              </span>
            </div>
            {no === r.id && (
              <Form action={refuse} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="id" value={r.id} />
                <label className="min-w-60 flex-1 text-[13px] font-semibold">Reason, for the planner
                  <input name="reason" required maxLength={500} autoFocus placeholder="For example: use FG-CLIP-001, it is the same part" className={`${inputCls} font-normal`} />
                </label>
                <button className={btnDangerCls}>Refuse {r.code}</button>
              </Form>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
