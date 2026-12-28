"use client";

import { Explain } from "@/components/info-tip";
import { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { FormAction } from "@/lib/action-result";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { SidePanel } from "@/components/side-panel";
import { Card } from "@/components/ui";

export interface AskRow { itemId: string; code: string; name: string; uom: string; qty: string; neededBy: string | null; /** How the quantity comes about. */ figures: { label: string; value: string }[] }

const COLS = "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem] gap-x-4 gap-y-2 @min-[48rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_11rem_10rem_2.5rem]";

/** The last look before material is asked for: what, how much and by when. Who to buy from and the price are the store incharge's to choose. */
export function AskStorePanel({ rows, today, about, action, hidden = {}, onClose }: { rows: AskRow[]; today: string; about?: React.ReactNode; action: FormAction; hidden?: Record<string, string>; onClose: () => void }) {
  const [gone, setGone] = useState<string[]>([]);
  const left = rows.filter((r) => !gone.includes(r.itemId)), items = `${left.length} item${left.length === 1 ? "" : "s"}`;
  // Outside the page's own boxes: a scrolling or size-queried parent would trap a fixed window. The light theme is set inside the page, so it is set again here.
  return createPortal(
    <div data-theme="light" className="text-ink"><SidePanel modal title="Check your request" subtitle="The store incharge chooses the supplier and raises the order." onClose={onClose}>
      <Form action={action} className="space-y-4">
        {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        {about && <p className="text-sm text-ink-2">{about}</p>}
        {left.length === 0 ? <p className="text-sm text-ink-3">There is nothing to ask for here.</p> : (
          <Card className="@container p-0!">
            <div aria-hidden className={`${COLS} hidden! border-b border-line px-4 py-2.5 text-xs font-medium text-ink-3 @min-[48rem]:grid!`}><span>Item</span><span>How it adds up</span><span>Ask for</span><span>Needed by</span></div>
            <ul className="divide-y divide-line px-4">
              {left.map((r) => (
                <li key={r.itemId} className={`${COLS} items-center py-3 text-sm`}>
                  <input type="hidden" name="item" value={r.itemId} />
                  <span className="col-span-2 min-w-0 @min-[48rem]:col-span-1"><strong className="block">{r.code}</strong><span className="block truncate text-ink-2">{r.name}</span></span>
                  <dl className="col-span-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] @min-[48rem]:col-span-1">
                    {r.figures.map((f) => <div key={f.label}><dt className="text-xs text-ink-3">{f.label} <Explain word={f.label} /></dt><dd className="font-medium tabular-nums">{f.value}</dd></div>)}
                  </dl>
                  <label className="flex min-w-0 items-center gap-2"><input name={`qty_${r.itemId}`} type="number" min="0.001" step="any" required aria-label={`Quantity of ${r.code}`} defaultValue={r.qty} className={`${inputCls} mt-0! min-w-0 flex-1 text-right font-mono`} /><span className="w-9 flex-none text-ink-3">{r.uom}</span></label>
                  <input type="date" name={`by_${r.itemId}`} required min={today} aria-label={`${r.code} needed by`} defaultValue={r.neededBy && r.neededBy > today ? r.neededBy : today} className={`${inputCls} mt-0! min-w-0 font-normal`} />
                  <button type="button" aria-label={`Remove ${r.code} from this request`} title="Remove" onClick={() => setGone((g) => [...g, r.itemId])} className="col-start-3 row-start-1 flex size-10 flex-none cursor-pointer items-center justify-center rounded-[10px] text-ink-3 hover:bg-canvas hover:text-ink @min-[48rem]:col-start-5"><X size={18} aria-hidden /></button>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <div className="sticky -bottom-4 z-10 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-line bg-surface p-4 md:-bottom-6 md:-mx-6 md:-mb-6 md:px-6">
          <button type="button" onClick={onClose} className={btnSecondaryCls}>Back</button>
          {left.length > 0 && <button className={btnCls}>Ask for {items}</button>}
        </div>
      </Form>
    </SidePanel></div>, document.body);
}
