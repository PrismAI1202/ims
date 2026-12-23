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

/** The last look before ordering: one card per order (the same grouping the server uses), with quantities, dates and the total. */
export function CreateOrdersPanel({ rows, today, needsApproval, action, hidden, supplierOf, qtyOf, onQty, onRemove, onClose }: {
  rows: MatRow[]; today: string; needsApproval: boolean; action: FormAction; hidden: Record<string, string>;
  supplierOf: (r: MatRow) => SupplierOption | undefined; qtyOf: (r: MatRow) => string; onQty: (itemId: string, v: string) => void; onRemove: (itemId: string) => void; onClose: () => void;
}) {
  const [dates, setDates] = useState<Record<string, string>>({});
  const [fast, setFast] = useState(false);
  // The price starts at what was paid last time and can be changed to what was agreed with the supplier.
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<string | null>(null);
  const startPrice = (r: MatRow, s: SupplierOption) => String(r.lastPaid?.price ?? s.price);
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

  return (
    <SidePanel narrow title="Check your orders" subtitle={needsApproval ? "The store incharge approves them before they go to the supplier." : "They are approved as soon as you create them."} onClose={onClose}>
      <Form action={action} className="space-y-4">
        {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <input type="hidden" name="club" value="1" />
        {missing.length > 0 && <p className="rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink"><strong>Left out: {missing.map((r) => r.code).join(", ")}.</strong> No supplier has a price for {missing.length === 1 ? "it" : "them"} yet.</p>}
        {n === 0 && <p className="text-sm text-ink-3">There is nothing to order here.</p>}
        {groups.map((g) => (
          <Card key={g.key} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex flex-wrap items-center gap-2 font-semibold">{g.lines[0].supplier.name}{g.segment === "AUTOMOTIVE" && <Badge tone="info">Automotive</Badge>}</h3>
              <span className="font-mono text-sm font-semibold">{money(g.lines.reduce((a, l) => a + value(l), 0))}</span>
            </div>
            <ul className="divide-y divide-line">
              {g.lines.map((l) => (
                <li key={l.itemId} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                  <input type="hidden" name="item" value={l.itemId} />
                  <input type="hidden" name={`supplier_${l.itemId}`} value={l.supplierId} />
                  <input type="hidden" name={`expected_${l.itemId}`} value={wantedOf(g)} />
                  <span className="min-w-0 flex-1 basis-40"><strong>{l.row.code}</strong><span className="block truncate text-xs text-ink-3">{l.row.name}</span></span>
                  <label className="flex items-center gap-2"><span className="sr-only">Quantity</span><input name={`qty_${l.itemId}`} type="number" min="0.001" step="any" required aria-label={`Quantity of ${l.row.code}`} value={qtyOf(l.row)} onChange={(e) => onQty(l.itemId, e.target.value)} className={`${inputCls} mt-0! w-32! text-right font-mono`} /><span className="w-10 text-ink-3">{l.row.uom}</span></label>
                  <label className="flex items-center gap-2"><span className="text-ink-3">₹</span><input name={`price_${l.itemId}`} type="number" min="0.0001" step="any" required aria-label={`Price per ${l.row.uom} of ${l.row.code}`} value={priceOf(l)} onChange={(e) => setPrices((p) => ({ ...p, [l.itemId]: e.target.value }))} className={`${inputCls} mt-0! w-28! text-right font-mono`} /><span className="w-10 text-ink-3">/ {l.row.uom}</span></label>
                  <span className="basis-full text-xs text-ink-3">{l.row.lastPaid ? `Last paid ${avgRupees(l.row.lastPaid.price)} on ${shortDay(l.row.lastPaid.on)}, ${l.row.lastPaid.supplier}. ` : "Never bought. "}{l.supplier.name}&apos;s price on file {avgRupees(l.supplier.price)}.</span>
                  <button type="button" aria-label={`Remove ${l.row.code} from this order`} onClick={() => onRemove(l.itemId)} className="flex size-11 flex-none cursor-pointer items-center justify-center rounded-xl text-ink-3 hover:bg-canvas"><X size={18} aria-hidden /></button>
                </li>
              ))}
            </ul>
            <label className="block w-48 text-[13px] font-semibold">Wanted by
              <input type="date" required min={today} value={wantedOf(g)} onChange={(e) => setDates((d) => ({ ...d, [g.key]: e.target.value }))} className={`${inputCls} font-normal`} />
            </label>
          </Card>
        ))}
        {offFile.length > 0 && (
          <Card className="space-y-2">
            <label className="block text-[13px] font-semibold">Why the price differs from the price on file
              <span className="block text-xs font-normal text-ink-3">{offFile.map((l) => l.row.code).join(", ")}. The admin sees this; the price on file doesn&apos;t change.</span>
              <input name="priceReason" required minLength={5} maxLength={200} value={reasonText} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Agreed with the supplier on 23 Dec" className={`${inputCls} font-normal`} />
            </label>
          </Card>
        )}
        {new Set(groups.map((g) => g.supplierId)).size < n && <p className="text-xs text-ink-3">Automotive items get their own order, because they need a test certificate when they arrive.</p>}
        {n > 0 && (
          <Card className="space-y-3">
            <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm font-semibold"><input type="checkbox" name="expedite" value="1" checked={fast} onChange={(e) => setFast(e.target.checked)} className="size-5 accent-[var(--primary)]" /> Ask for faster delivery</label>
            {fast && <label className="block text-[13px] font-semibold">Note for the supplier (optional)<input name="expediteNote" maxLength={200} className={`${inputCls} font-normal`} /></label>}
          </Card>
        )}
        <div className="sticky -bottom-4 -mx-4 md:-bottom-6 -mb-4 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface p-4 md:-mx-6 md:-mb-6 md:px-6">
          <span className="mr-auto text-sm">{orders}, <strong>{money(total)}</strong></span>
          <button type="button" onClick={onClose} className={btnSecondaryCls}>Back</button>
          {n > 0 && <button className={btnCls}>{needsApproval ? `Send ${orders} for approval` : `Create ${orders}`}</button>}
        </div>
      </Form>
    </SidePanel>
  );
}
