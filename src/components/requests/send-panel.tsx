"use client";

import Link from "next/link";
import { useState } from "react";
import { btnCls } from "@/components/flash";
import { Form } from "@/components/form";
import { TypeTag } from "@/components/mrp-table";
import { plural } from "@/components/partners/format";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card } from "@/components/ui";
import type { FormAction } from "@/lib/action-result";
import { askTotals } from "@/lib/ask-plan";
import { fmtMoment } from "@/lib/plant-time";
import type { JobRow } from "@/server/services/job-materials";
import { amount, inTime } from "./wording";

const LATER = [{ key: "ASSEMBLY", title: "Assembly", shade: "bg-surface-sunken" }, { key: "PACKING", title: "Packaging", shade: "bg-line/70" }] as const;

/** The last look before several jobs' requests go to the store: the materials added up, and the jobs, any of which can be left out. */
export function SendPanel({ jobs, now, open, action, onClose }: { jobs: JobRow[]; now: number; open: (id: string) => string; action: FormAction; onClose: () => void }) {
  const [out, setOut] = useState<string[]>([]);
  const sending = jobs.filter((j) => !out.includes(j.id)), totals = askTotals(sending), short = totals.filter((t) => t.short > 0).length;
  const later = LATER.map((s) => ({ ...s, totals: askTotals(sending.map((j) => ({ ...j, short: [], lines: j.later.filter((l) => l.line.stage === s.key) }))) })).filter((s) => s.totals.length > 0);
  return (
    <SidePanel narrow title="Review and send" subtitle={`${plural(sending.length, "job")}, one request for each`} onClose={onClose}>
      <Form action={action} className="space-y-4">
        {sending.map((j) => (
          <span key={j.id} hidden>
            <input type="hidden" name="planSlotId" value={j.id} /><input type="hidden" name="seenRequests" value={j.requests.length} /><input type="hidden" name="seenQty" value={j.qty} />
          </span>
        ))}
        <Card className="space-y-2">
          <div>
            <h3 className="font-semibold">Jobs</h3>
            <p className="text-[13px] text-ink-3">Untick one to leave it out. Open it to change its quantities{jobs.some((j) => j.running) && ", for example if some material is already at the machine"}.</p>
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {jobs.map((j) => (
              <li key={j.id} className="flex items-center gap-3 text-sm">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2.5">
                  <input type="checkbox" className="size-[22px] flex-none accent-primary" checked={!out.includes(j.id)} onChange={(e) => setOut(e.target.checked ? out.filter((x) => x !== j.id) : [...out, j.id])} />
                  <span className="min-w-0"><span className="block"><b className="font-semibold">{j.machine}</b> {j.part.name} <span className="text-ink-3">{j.run}</span></span><span className="block text-[13px] text-ink-3">{j.missed ? `Not started, planned for ${fmtMoment(j.start)}` : j.running ? `Running, ends ${inTime(j.end, now)}` : `${fmtMoment(j.start)}, ${inTime(j.start, now)}`}</span></span>
                </label>
                <Link href={open(j.id)} scroll={false} onClick={onClose} aria-label={`Open ${j.machine}, ${j.part.name}`} className="flex min-h-11 flex-none items-center px-2 text-[13px] font-semibold text-accent">Open</Link>
              </li>
            ))}
          </ul>
        </Card>
        {totals.length > 0 && <Card className="space-y-2">
          <div>
            <h3 className="font-semibold">Material for moulding, in total</h3>
            {short > 0 && <p className="text-[13px] text-ink-2">The stores are short of {plural(short, "material")} once earlier jobs have theirs. You can still ask: they give what they have, and the rest when it comes in.</p>}
          </div>
          <ul className="divide-y divide-line border-t border-line text-sm">
            {totals.map((t) => (
              <li key={t.itemId} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-2.5">
                <TypeTag category={t.category} />
                <span className="min-w-0"><span className="block font-semibold">{t.name}</span><span className="block text-[13px] text-ink-3">For {plural(t.jobs, "job")}, {amount(t.stock, t.uom)} in stores</span></span>
                <span className="flex flex-col items-end gap-1"><b className="font-semibold">{amount(t.qty, t.uom)}</b>{t.short > 0 && <Badge tone="danger">Short by {amount(t.short, t.uom)}</Badge>}</span>
              </li>
            ))}
          </ul>
        </Card>}
        {later.length > 0 && <Card className="space-y-2">
          <div><h3 className="font-semibold">Not on these requests</h3><p className="text-[13px] text-ink-3">Needed after moulding. Open a job to put some on its slip, or ask for it later.</p></div>
          {later.map((s) => (
            <div key={s.key} className={`rounded-[10px] px-3 py-2.5 text-[13px] text-ink-2 ${s.shade}`}><p className="font-semibold">{s.title}</p><p>{s.totals.map((t) => `${t.name} ${amount(t.qty, t.uom)}`).join(", ")}</p></div>
          ))}
        </Card>}
        <div className="sticky -bottom-4 -mx-4 border-t border-line bg-canvas px-4 py-3 md:-bottom-6 md:-mx-6 md:px-6"><button className={`${btnCls} w-full disabled:opacity-50 sm:w-auto`} disabled={sending.length === 0}>{sending.length === 0 ? "Pick a job to send" : `Send ${plural(sending.length, "request")} to the store`}</button></div>
      </Form>
    </SidePanel>
  );
}
