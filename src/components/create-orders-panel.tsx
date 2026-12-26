"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { addDays } from "@/lib/lead-time";
import type { FormAction } from "@/lib/action-result";
import { groupForPos } from "@/lib/po-groups";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Badge, Card } from "@/components/ui";
import { Form } from "@/components/form";
import { SidePanel } from "@/components/side-panel";
import { money, shortDay, type MatRow, type SupplierOption } from "@/components/mrp-table";
import { avgRupees } from "@/lib/price-history";

// Item, quantity, price, amount, remove. In a narrow card the numbers go under the item, and remove stays at its top right.
const COLS = "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem] gap-x-4 gap-y-2 @min-[44rem]:grid-cols-[minmax(0,1fr)_11rem_11rem_7rem_2.5rem]";

type OrderRow = Pick<MatRow, "itemId" | "code" | "name" | "uom" | "policy" | "lastPaid" | "needBy">;

/** The last look before ordering: one card per order (the same grouping the server uses), with quantities, dates and the total. */
export function CreateOrdersPanel<R extends OrderRow>({ rows, today, needsApproval, action, hidden, supplierOf, qtyOf, onQty, onRemove, onClose }: {
  rows: R[]; today: string; needsApproval: boolean; action: FormAction; hidden: Record<string, string>;
  supplierOf: (r: R) => SupplierOption | undefined; qtyOf: (r: R) => string; onQty: (itemId: string, v: string) => void; onRemove: (itemId: string) => void; onClose: () => void;
}) {
  const [dates, setDates] = useState<Record<string, string>>({});
  const [fast, setFast] = useState(false);
  // The price starts at what was paid last time and can be changed to what was agreed with the supplier.
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<string | null>(null);
  const startPrice = (r: R, s: SupplierOption) => String(r.lastPaid?.price ?? s.price);
  const ready = rows.flatMap((r) => { const s = supplierOf(r); return s ? [{ itemId: r.itemId, supplierId: s.id, policy: r.policy, row: r, supplier: s }] : []; });
  const missing = rows.filter((r) => !supplierOf(r));
  const groups = groupForPos(ready);
  const priceOf = (l: (typeof ready)[number]) => prices[l.itemId] ?? startPrice(l.row, l.supplier);
  const value = (l: (typeof ready)[number]) => (Number(qtyOf(l.row)) || 0) * (Number(priceOf(l)) || 0);
  const offFile = ready.filter((l) => Math.round((Number(priceOf(l)) || 0) * 1e4) !== Math.round(l.supplier.price * 1e4));
  const onlyLastPaid = offFile.length > 0 && offFile.every((l) => prices[l.itemId] === undefined && l.row.lastPaid);
  const reasonText = reason ?? (onlyLastPaid ? "Same as the price we last paid" : "");
  const total = ready.reduce((a, l) => a + value(l), 0);
  // When the goods are wanted: the first need, or the soonest this supplier delivers when that is later.
  const wantedOf = (g: (typeof groups)[number]) => dates[g.key] ?? g.lines.map((l) => { const soonest = addDays(today, l.supplier.leadTimeDays); return l.row.needBy && l.row.needBy > soonest ? l.row.needBy : soonest; }).sort()[0];
  const n = groups.length, orders = `${n} order${n === 1 ? "" : "s"}`;

  /** What was paid last and the price on file, said once when they are the same. */
  const priceNote = ({ row, supplier }: (typeof ready)[number]) => {
    const paid = row.lastPaid, file = `Price on file ${avgRupees(supplier.price)}`;
    if (!paid) return `Never bought. ${file}`;
    const last = `Last paid ${avgRupees(paid.price)} on ${shortDay(paid.on)}${paid.supplier === supplier.name ? "" : `, ${paid.supplier}`}`;
    return paid.price === supplier.price ? `${last}, same as the price on file` : `${last}. ${file}`;
  };

  return (
    <SidePanel modal title="Check your orders" subtitle={needsApproval ? "The store incharge approves them before they go to the supplier." : "They are approved as soon as you create them."} onClose={onClose}>
      {/* The orders beside a summary that stays in sight. On a phone the summary follows the orders and the send button sticks to the bottom. A message from the server floats over the window. */}
      <Form action={action} className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6 [&>[role=alert]]:fixed [&>[role=alert]]:inset-x-4 [&>[role=alert]]:bottom-24 [&>[role=alert]]:z-20 [&>[role=alert]]:mx-auto [&>[role=alert]]:max-w-xl [&>[role=alert]]:shadow-md">
        {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <input type="hidden" name="club" value="1" />
        <div className="min-w-0 space-y-4">
          {missing.length > 0 && <p className="rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink"><strong>Left out: {missing.map((r) => r.code).join(", ")}.</strong> No supplier has a price for {missing.length === 1 ? "it" : "them"} yet.</p>}
          {n === 0 && <p className="text-sm text-ink-3">There is nothing to order here.</p>}
          {groups.map((g) => (
            <Card key={g.key} className="@container p-0!">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3">
                <h3 className="flex min-w-0 flex-wrap items-center gap-2 font-semibold">{g.lines[0].supplier.name}{g.segment === "AUTOMOTIVE" && <Badge tone="info">Automotive</Badge>}</h3>
                <label className="flex items-center gap-2 whitespace-nowrap text-[13px] font-semibold">Wanted by
                  <input type="date" required min={today} value={wantedOf(g)} onChange={(e) => setDates((d) => ({ ...d, [g.key]: e.target.value }))} className={`${inputCls} mt-0! w-40! font-normal`} />
                </label>
              </div>
              <div aria-hidden className={`${COLS} hidden! px-4 pt-3 text-xs font-medium text-ink-3 @min-[44rem]:grid!`}>
                <span>Item</span><span>Quantity</span><span>Price</span><span className="text-right">Amount</span>
              </div>
              <ul className="divide-y divide-line px-4">
                {g.lines.map((l) => (
                  <li key={l.itemId} className={`${COLS} items-center py-3 text-sm`}>
                    <input type="hidden" name="item" value={l.itemId} />
                    <input type="hidden" name={`supplier_${l.itemId}`} value={l.supplierId} />
                    <input type="hidden" name={`expected_${l.itemId}`} value={wantedOf(g)} />
                    <span className="col-span-2 min-w-0 @min-[44rem]:col-span-1">
                      <span className="block truncate"><strong>{l.row.code}</strong> <span className="text-ink-2">{l.row.name}</span></span>
                      <span className="block text-xs text-ink-3">{priceNote(l)}</span>
                    </span>
                    <label className="flex min-w-0 items-center gap-2"><span className="sr-only">Quantity</span><input name={`qty_${l.itemId}`} type="number" min="0.001" step="any" required aria-label={`Quantity of ${l.row.code}`} value={qtyOf(l.row)} onChange={(e) => onQty(l.itemId, e.target.value)} className={`${inputCls} mt-0! min-w-0 flex-1 text-right font-mono`} /><span className="w-9 flex-none text-ink-3">{l.row.uom}</span></label>
                    <label className="flex min-w-0 items-center gap-2"><span className="relative min-w-0 flex-1"><span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3">₹</span><input name={`price_${l.itemId}`} type="number" min="0.0001" step="any" required aria-label={`Price per ${l.row.uom} of ${l.row.code}`} value={priceOf(l)} onChange={(e) => setPrices((p) => ({ ...p, [l.itemId]: e.target.value }))} className={`${inputCls} mt-0! pl-7! text-right font-mono`} /></span><span className="w-11 flex-none whitespace-nowrap text-ink-3">/ {l.row.uom}</span></label>
                    <span className="col-span-2 text-right font-mono font-semibold tabular-nums @min-[44rem]:col-span-1"><span className="font-sans font-normal text-ink-3 @min-[44rem]:hidden">Amount </span>{money(value(l))}</span>
                    <button type="button" aria-label={`Remove ${l.row.code} from this order`} title="Remove" onClick={() => onRemove(l.itemId)} className="col-start-3 row-start-1 flex size-10 flex-none cursor-pointer items-center justify-center rounded-[10px] text-ink-3 hover:bg-canvas hover:text-ink @min-[44rem]:col-start-5"><X size={18} aria-hidden /></button>
                  </li>
                ))}
              </ul>
              {g.lines.length > 1 && <p className="flex justify-between border-t border-line px-4 py-2.5 text-sm text-ink-2 @min-[44rem]:pr-[4.5rem]"><span>{g.lines.length} items</span><strong className="font-mono text-ink">{money(g.lines.reduce((a, l) => a + value(l), 0))}</strong></p>}
            </Card>
          ))}
          {new Set(groups.map((g) => g.supplierId)).size < n && <p className="text-xs text-ink-3">Automotive items get their own order, because they need a test certificate when they arrive.</p>}
        </div>

        <aside aria-label="Summary" className="contents lg:sticky lg:top-0 lg:block lg:space-y-4">
          {n > 0 && (
            <Card className="space-y-3">
              <h3 className="font-semibold">Summary</h3>
              <ul className="space-y-2 text-sm">
                {groups.map((g) => (
                  <li key={g.key} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0"><span className="block truncate" title={g.lines[0].supplier.name}>{g.lines[0].supplier.name}</span><span className="block text-xs text-ink-3">{g.lines.length} item{g.lines.length === 1 ? "" : "s"}{g.segment === "AUTOMOTIVE" ? ", automotive" : ""}</span></span>
                    <span className="flex-none font-mono tabular-nums">{money(g.lines.reduce((a, l) => a + value(l), 0))}</span>
                  </li>
                ))}
              </ul>
              <div className="space-y-3 border-t border-line pt-3">
                <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm font-semibold"><input type="checkbox" name="expedite" value="1" checked={fast} onChange={(e) => setFast(e.target.checked)} className="size-5 flex-none accent-[var(--primary)]" /> Ask for faster delivery</label>
                {fast && <label className="block text-[13px] font-semibold">Note for the supplier (optional)<input name="expediteNote" maxLength={200} className={`${inputCls} font-normal`} /></label>}
              </div>
              {offFile.length > 0 && (
                <label className="block border-t border-line pt-3 text-[13px] font-semibold">Why the price differs from the price on file
                  <span className="block text-xs font-normal text-ink-3">{offFile.map((l) => l.row.code).join(", ")}. The admin sees this; the price on file doesn&apos;t change.</span>
                  <input name="priceReason" required minLength={5} maxLength={200} value={reasonText} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Agreed with the supplier on 23 Dec" className={`${inputCls} font-normal`} />
                </label>
              )}
            </Card>
          )}
          <div className="sticky -bottom-4 z-10 -mx-4 -mb-4 space-y-3 border-t border-line bg-surface p-4 md:-bottom-6 md:-mx-6 md:-mb-6 md:px-6 lg:static lg:m-0 lg:rounded-[10px] lg:border lg:p-4 lg:shadow-sm">
            <p className="flex items-baseline justify-between gap-3"><span className="text-sm text-ink-2">Total, {orders}</span><strong className="font-mono text-lg tabular-nums">{money(total)}</strong></p>
            <div className="flex gap-2 lg:flex-col">
              {n > 0 && <button className={`${btnCls} flex-1 lg:order-first lg:w-full lg:flex-none`}>{needsApproval ? `Send ${orders} for approval` : `Create ${orders}`}</button>}
              <button type="button" onClick={onClose} className={`${btnSecondaryCls} order-first lg:order-none lg:w-full`}>Back</button>
            </div>
          </div>
        </aside>
      </Form>
    </SidePanel>
  );
}
