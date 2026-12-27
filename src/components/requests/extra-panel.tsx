"use client";

import { useState } from "react";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { TypeTag } from "@/components/mrp-table";
import { num } from "@/components/partners/format";
import { SidePanel } from "@/components/side-panel";
import { Card } from "@/components/ui";
import { Combobox } from "@/components/ui/combobox";
import type { FormAction } from "@/lib/action-result";
import { fmtMoment } from "@/lib/plant-time";
import type { JobRow } from "@/server/services/job-materials";
import { amount, inTime, unit } from "./wording";

const REASONS = ["Spilled or damaged", "Start-up scrap", "More rejects than planned", "Purging or cleaning", "Other"];
export interface StoreItem { id: string; code: string; name: string; uom: string; category: string }

/** Material on top of what a job needs. The job comes first: it says which product and which customer PO the material is for. */
export function ExtraPanel({ jobs, items, first, now, closeHref, action }: { jobs: JobRow[]; items: StoreItem[]; first?: string; now: number; closeHref: string; action: FormAction }) {
  const [id, setId] = useState(jobs.some((j) => j.id === first) ? first! : "");
  const [why, setWhy] = useState(""), [note, setNote] = useState(""), [other, setOther] = useState("");
  const job = jobs.find((j) => j.id === id), customers = [...new Set(job?.orders.map((o) => o.shares[0].delivery.customer))];
  const otherItem = items.find((i) => i.id === other);
  return (
    <SidePanel narrow title="Extra request" subtitle="More than a job was planned to need" closeHref={closeHref}>
      <Form action={action} className="space-y-4">
        <Card className="space-y-3">
          <h3 className="font-semibold">What is it for?</h3>
          <Combobox name="planSlotId" label="PO and product" required defaultValue={id} onChange={setId} placeholder="Choose the PO and product" searchPlaceholder="Search by PO, product, customer or machine" emptyText="No planned job matches."
            options={jobs.map((j) => ({ value: j.id, label: `${j.pos.length ? j.po : "For stock"}: ${j.part.name}, ${j.machine}`, hint: `${j.running ? "Running now" : `Starts ${fmtMoment(j.start)}`}${j.orders[0] ? `, ${j.orders[0].shares[0].delivery.customer}` : ""}` }))} />
          {jobs.length === 0 && <p className="text-sm text-ink-2">No jobs on the machine plan for the next 7 days. The planner adds them on Planning.</p>}
          {job && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-[10px] bg-surface-sunken p-3 text-sm">
              <dt className="text-ink-3">Customer PO</dt><dd className="font-semibold">{job.pos.length ? job.pos.join(", ") : "None, the planner is making this for stock"}</dd>
              {customers.length > 0 && <><dt className="text-ink-3">Customer</dt><dd>{customers.join(", ")}</dd></>}
              <dt className="text-ink-3">Product</dt><dd>{job.part.name} ({job.part.code})</dd>
              <dt className="text-ink-3">Machine</dt><dd>{job.machine}, {job.running ? `running, ends ${inTime(job.end, now)}` : `starts ${inTime(job.start, now)}`}</dd>
            </dl>
          )}
        </Card>
        {job && (
          <>
            <Card key={job.id} className="space-y-2">
              <div>
                <h3 className="font-semibold">How much extra?</h3>
                <p className="text-[13px] text-ink-3">The materials in this product&apos;s BOM. Fill in only what you need.</p>
              </div>
              <ul className="divide-y divide-line border-y border-line">
                {job.lines.map(({ line }) => <QtyRow key={line.itemId} item={{ id: line.itemId, ...line }} note={`${amount(job.stock[line.itemId] ?? 0, line.uom)} in stores${line.packSize ? `, sacks of ${num(line.packSize)}` : ""}`} />)}
                {otherItem && <QtyRow key={otherItem.id} item={otherItem} note="Not in the BOM" />}
              </ul>
              <Combobox name="otherItem" label="Something not in the BOM" onChange={setOther} placeholder="For example purging compound" searchPlaceholder="Search by code or name" emptyText="No material matches."
                options={items.filter((i) => !job.lines.some((l) => l.line.itemId === i.id)).map((i) => ({ value: i.id, label: i.name, hint: i.code }))} />
            </Card>
            <Card className="space-y-3">
              <fieldset id="why" tabIndex={-1} className="outline-none">
                <legend className="font-semibold">Why do you need it?</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {REASONS.map((r) => (
                    <label key={r} className="flex min-h-11 cursor-pointer items-center rounded-full border-[1.5px] border-border-strong px-4 text-sm font-semibold has-checked:border-primary has-checked:bg-primary-soft has-focus-visible:outline-2 has-focus-visible:outline-focus">
                      <input type="radio" name="why" aria-label={r} checked={why === r} onChange={() => setWhy(r)} className="sr-only" />{r}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="block text-[13px]">{why === "Other" ? "Say what happened" : "Details (optional)"}
                <input name="note" value={note} onChange={(e) => setNote(e.target.value)} required={why === "Other"} minLength={why === "Other" ? 3 : undefined} maxLength={250} placeholder="For example: a sack split open at the machine" className={inputCls} />
              </label>
              {/* Form checks this one for the group, so a missing reason is one message and not one per choice. */}
              <input type="hidden" name="reason" aria-label="Why you need it" data-trigger="why" required={!why} value={why === "Other" ? note : [why, note.trim()].filter(Boolean).join(": ")} />
            </Card>
            <div className="sticky -bottom-4 -mx-4 border-t border-line bg-canvas px-4 py-3 md:-bottom-6 md:-mx-6 md:px-6"><button className={`${btnCls} w-full sm:w-auto`}>Ask the store</button></div>
          </>
        )}
      </Form>
    </SidePanel>
  );
}

function QtyRow({ item, note }: { item: StoreItem; note: string }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_8.5rem] items-center gap-3 py-2.5 text-sm">
      <TypeTag category={item.category} />
      <span className="min-w-0"><span className="block font-semibold">{item.name}</span><span className="block text-[13px] text-ink-3">{note}</span></span>
      <span className="relative block">
        <input type="hidden" name="itemId" value={item.id} />
        <input name="qty" type="number" min="0" step="any" inputMode="decimal" placeholder="0" aria-label={`Extra ${item.name}`} className={`${inputCls} mt-0 pr-12`} />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-ink-3">{unit(item.uom, 2)}</span>
      </span>
    </li>
  );
}
