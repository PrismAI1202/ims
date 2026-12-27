"use client";

import { useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { TypeTag } from "@/components/mrp-table";
import { num, plural } from "@/components/partners/format";
import { ScanButton, ScanField } from "@/components/scan-button";
import { SidePanel } from "@/components/side-panel";
import { Card } from "@/components/ui";
import type { FormAction } from "@/lib/action-result";
import { codeOf } from "@/lib/scan-parse";
import { fmtDate } from "@/lib/plant-time";
import { matches } from "@/lib/url";
import { amount, unit } from "./wording";

/** One lot with some of it to give back (`out`: beyond what the job needs; `left`: all that is not used or back), on the slip it went out on. `po` is null for slips from before requests were for a job. */
export interface OutLot {
  key: string; slip: string; lot: string; code: string; name: string; category: string; store: string; uom: string; out: number; left: number; issued: number; returned: number;
  day: string; machine: string | null; part: string | null; po: string | null; bin: string | null;
}
const SHOWN = 25;
const forWhat = (l: OutLot) => [l.po === "stock" ? "For stock" : l.po, l.part].filter(Boolean).join(", ") || "Not linked to a PO (older request)";

/** Leftover material back to the stores: pick it from what is at the machines, under the PO and product it was given for, or scan its tag. */
export function ReturnPanel({ lots, bins, store, closeHref, action }: { lots: OutLot[]; bins: { code: string; store: string | null }[]; store?: string; closeHref: string; action: FormAction }) {
  const [q, setQ] = useState(""), [key, setKey] = useState<string | null>(null), [byHand, setByHand] = useState(false);
  const found = lots.filter((l) => matches(q, l.lot, l.code, l.name, l.po, l.part, l.machine, l.slip));
  const lot = lots.find((l) => l.key === key);
  const back = () => { setKey(null); setByHand(false); };
  // A scanned tag names one lot: straight to it when it is out on one slip only.
  const scan = (raw: string) => { const code = codeOf(raw).toUpperCase(), hit = lots.filter((l) => l.lot.toUpperCase() === code); setQ(code); if (hit.length === 1) setKey(hit[0].key); };
  const mine = lot ? bins.filter((b) => b.store === lot.store) : [], choice = mine.length ? mine : bins;

  return (
    <SidePanel narrow title="Return material" subtitle="Leftover material from a machine, back to the stores" closeHref={closeHref}>
      {lot || byHand ? (
        <>
          <button type="button" onClick={back} className="flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-semibold text-accent"><ArrowLeft size={16} aria-hidden />Choose other material</button>
          <Form key={key ?? "hand"} action={action} className="space-y-4">
            {store && <input type="hidden" name="store" value={store} />}
            {lot ? (
              <Card className="space-y-3">
                <div className="flex items-center gap-3"><TypeTag category={lot.category} /><h3 className="font-semibold">{lot.name}</h3></div>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-[10px] bg-surface-sunken p-3 text-sm">
                  <dt className="text-ink-3">Customer PO</dt><dd className="font-semibold">{lot.po === "stock" ? "None, made for stock" : lot.po ?? "Not known, older request"}</dd>
                  {lot.part && <><dt className="text-ink-3">Product</dt><dd>{lot.part}</dd></>}
                  {lot.machine && <><dt className="text-ink-3">Machine</dt><dd>{lot.machine}</dd></>}
                  <dt className="text-ink-3">Lot</dt><dd className="break-all">{lot.lot}, on slip {lot.slip}</dd>
                  <dt className="text-ink-3">Given</dt><dd>{amount(lot.issued, lot.uom)} on {fmtDate(lot.day)}, {amount(lot.out, lot.uom)} more than the job needs{lot.returned > 0 && `, after ${amount(lot.returned, lot.uom)} returned`}</dd>
                </dl>
                <input type="hidden" name="lot" value={lot.lot} /><input type="hidden" name="slip" value={lot.slip} />
              </Card>
            ) : (
              <Card><ScanField upper label="Lot number" name="lot" required title="Scan the lot tag" hint="The tag on the bag or box you are returning." defaultValue={q} /></Card>
            )}
            <Card className="grid gap-3 sm:grid-cols-2">
              <label className="text-[13px]">How much is coming back?{lot && ` (${unit(lot.uom, 2)})`}
                <input name="qty" type="number" step="any" min="0" max={lot?.left} defaultValue={lot?.out} required inputMode="decimal" className={inputCls} />
                {lot && <span className="mt-1 block text-ink-3">Weigh or count it. At most {num(lot.left)}.</span>}
              </label>
              <label className="text-[13px]">Bin it goes into
                <select name="bin" required defaultValue={choice.some((b) => b.code === lot?.bin) ? lot!.bin! : choice[0]?.code} className={inputCls}>{choice.map((b) => <option key={b.code} value={b.code}>{b.code}</option>)}</select>
                {lot?.bin && choice.some((b) => b.code === lot.bin) && <span className="mt-1 block text-ink-3">The rest of this lot is in {lot.bin}.</span>}
              </label>
              <label className="text-[13px] sm:col-span-2">Note (optional)<input name="note" maxLength={200} className={inputCls} /></label>
            </Card>
            <button className={`${btnCls} w-full sm:w-auto`}>Return to the stores</button>
          </Form>
        </>
      ) : (
        <>
          <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1 text-[13px]">What is coming back?
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by PO, product, machine, material or lot" className={inputCls} />
            </label>
            <ScanButton onScan={scan} title="Scan the lot tag" hint="The tag on the bag or box you are returning." />
          </div>
          <Card className="space-y-2">
            <div>
              <h3 className="font-semibold">To give back</h3>
              <p className="text-[13px] text-ink-3">Given in the last 14 days beyond what the job needs.{found.length > SHOWN && ` Showing ${SHOWN} of ${num(found.length)}; search to find the rest.`}</p>
            </div>
            <ul className="divide-y divide-line border-t border-line">
              {found.slice(0, SHOWN).map((l) => (
                <li key={l.key}>
                  <button type="button" onClick={() => setKey(l.key)} className="grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto_1rem] items-center gap-3 py-2.5 text-left text-sm hover:bg-surface-sunken">
                    <TypeTag category={l.category} />
                    <span className="min-w-0">
                      <span className="block font-semibold">{l.name}</span>
                      <span className="block text-[13px] text-ink-2">{forWhat(l)}</span>
                      <span className="block break-words text-[13px] text-ink-3">{[l.machine, `lot ${l.lot}`, `given ${fmtDate(l.day)}`].filter(Boolean).join(", ")}</span>
                    </span>
                    <b className="text-right font-semibold">{amount(l.out, l.uom)}</b>
                    <ChevronRight size={16} aria-hidden className="text-ink-3" />
                  </button>
                </li>
              ))}
            </ul>
            {found.length === 0 && <p className="text-sm text-ink-2">{lots.length === 0 ? "Nothing to give back. The stores gave only what the jobs need." : `Nothing matches. ${plural(lots.length, "lot is", "lots are")} to give back in all.`}</p>}
          </Card>
          <button type="button" onClick={() => setByHand(true)} className="min-h-11 cursor-pointer text-sm font-semibold text-accent">Return a lot that isn&apos;t listed</button>
        </>
      )}
    </SidePanel>
  );
}
