"use client";

import { useState } from "react";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { TypeTag } from "@/components/mrp-table";
import { num, plural } from "@/components/partners/format";
import { Badge, Card } from "@/components/ui";
import type { FormAction } from "@/lib/action-result";
import { askLimit } from "@/lib/job-materials";
import { roundToPacks } from "@/lib/stores";
import type { JobRow } from "@/server/services/job-materials";
import { unit } from "./wording";

/** One planned job's materials, worked out from its BOM and ready to send. Quantities can be changed first. */
export function AskPanel({ job, action, from }: { job: JobRow; action: FormAction; /** The screen to come back to. */ from?: string }) {
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(job.lines.map((l) => [l.line.itemId, l.ask > 0 ? String(l.ask) : ""])));
  const first = job.requests.length === 0;
  const over = job.lines.filter((l) => Number(qty[l.line.itemId]) > askLimit(l) + 1e-9);
  return (
    <Card>
      <Form action={action} className="space-y-3">
        {from && <input type="hidden" name="from" value={from} />}
        <input type="hidden" name="planSlotId" value={job.id} />
        <input type="hidden" name="seenRequests" value={job.requests.length} />
        <input type="hidden" name="seenQty" value={job.qty} />
        <div>
          <h3 className="font-semibold">{first ? "Material to ask for" : "Material for this job"}</h3>
          <p className="text-[13px] text-ink-3">From the BOM, for {plural(job.parts, "part")}{first && job.running ? " still to make. If some is already at the machine, lower the quantity" : ""}. Sacks are rounded up.</p>
        </div>
        <ul className="divide-y divide-line border-y border-line">
          {job.lines.map((l) => {
            const { line } = l, id = line.itemId, stock = job.stock[id] ?? 0, short = job.short.find((s) => s.code === line.code);
            const typed = Number(qty[id]) || 0, { packs, extra } = roundToPacks(typed, line.packSize);
            return (
              <li key={id} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 py-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)_9rem]">
                <TypeTag category={line.category} />
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">{line.name}</p>
                  <p className="text-[13px] text-ink-2">Needs {num(l.need)} {unit(line.uom, l.need)}{!first && <>, asked for {num(l.asked)}, given {num(l.given)}</>}</p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-3">
                    {short && <Badge tone="danger">Short by {num(short.qty)} {unit(line.uom, short.qty)}</Badge>}
                    <span>{num(stock)} {unit(line.uom, stock)} in stores{(job.before[id] ?? 0) > 0 && `, ${num(Math.min(stock, job.before[id]))} of it for jobs before this one`}</span>
                  </p>
                </div>
                <div className="col-start-2 sm:col-start-3">
                  <input type="hidden" name="itemId" value={id} />
                  <span className="relative block">
                    <input name="qty" type="number" min="0" step="any" inputMode="decimal" placeholder="0" aria-label={`Quantity of ${line.name} to ask for`} value={qty[id]}
                      onChange={(e) => setQty({ ...qty, [id]: e.target.value })} className={`${inputCls} mt-0 pr-12`} />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-ink-3">{unit(line.uom, 2)}</span>
                  </span>
                  {packs !== null && typed > 0 && <span className="mt-1 block text-xs text-ink-3">{extra === 0 ? plural(packs, "sack") : `The store will bring ${plural(packs, "sack")}`} of {num(line.packSize!)}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        {over.length > 0 && (
          <label className="block rounded-xl border border-warn-ink bg-warn-bg p-3 text-[13px] font-semibold">Why do you need more than the job does?
            <span className="block font-normal text-ink-2">{over.map((l) => `${l.line.name}: ${num(askLimit(l))} ${unit(l.line.uom, 2)} ${first ? "needed" : "still needed"}`).join(". ")}.</span>
            <input name="reason" required maxLength={300} placeholder="e.g. Extra for start-up scrap" className={`${inputCls} font-normal`} />
          </label>
        )}
        <button className={`${btnCls} w-full sm:w-auto`}>{first ? "Ask the store" : "Ask for more"}</button>
      </Form>
    </Card>
  );
}
