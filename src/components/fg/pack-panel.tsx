"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { num, plural } from "@/components/partners/format";
import { SidePanel } from "@/components/side-panel";
import { Card } from "@/components/ui";
import { Combobox } from "@/components/ui/combobox";
import type { FormAction } from "@/lib/action-result";
import { suggestBoxes } from "@/lib/fg-orders";
import { fmtDate } from "@/lib/plant-time";
import type { FgOrder, PackPart } from "@/server/services/fg-view";

export type PackOrder = Pick<FgOrder, "id" | "po" | "due" | "customer" | "loose" | "checking" | "toCome" | "open">;
/** Still to pack for an order: what loose parts could cover if there were enough of them. */
const needOf = (o?: PackOrder) => (o ? o.loose + o.checking + o.toCome : 0);

/**
 * Packing: the PO first, then the boxes. The PO gives the customer; the lots are offered oldest first with the boxes to make from each
 * already worked out from the usual box size. A box never mixes lots. "For stock" packs parts no order needs yet.
 */
export function PackPanel({ part, orders, first, choices, today, closeHref, action }: {
  part: PackPart | null; orders: PackOrder[]; first: string | null; // an order's id, or null = for stock
  choices: { value: string; label: string; hint: string }[]; today: string; closeHref: string; action: FormAction;
}) {
  const router = useRouter();
  return (
    <SidePanel narrow title={part ? `Pack ${part.name}` : "Pack parts"} subtitle={part ? part.code : "Loose parts in the finished goods store"} closeHref={closeHref}>
      {!part ? (
        <Card>
          {choices.length === 0 ? <p className="text-sm text-ink-2">There are no loose parts to pack. Parts can be packed once QA has passed them.</p> : (
            <Combobox name="pick" label="What are you packing?" placeholder="Choose the PO and product" searchPlaceholder="Search by PO, product or customer" emptyText="No loose parts match."
              options={choices} onChange={(v) => router.replace(`/fg?view=pack&panel=pack&${v}`, { scroll: false })} />
          )}
        </Card>
      ) : part.lots.length === 0 ? <Card><p className="text-sm text-ink-2">{part.withQa > 0 ? `${num(part.withQa)} parts of ${part.code} are waiting for QA. They can be packed once QA passes them.` : `No loose parts of ${part.code} are ready in the finished goods store. Parts can be packed once production has booked them and QA has passed them.`}</p></Card>
        : <PackForm part={part} orders={orders} first={first} today={today} action={action} />}
    </SidePanel>
  );
}

function PackForm({ part, orders, first, today, action }: { part: PackPart; orders: PackOrder[]; first: string | null; today: string; action: FormAction }) {
  const allLoose = part.lots.reduce((a, l) => a + l.free, 0);
  const [orderId, setOrderId] = useState(orders.some((o) => o.id === first) ? first! : ""), order = orders.find((o) => o.id === orderId);
  const [size, setSize] = useState(part.boxSize ? String(part.boxSize) : "");
  const plan = (id: string, s: string) => suggestBoxes(part.lots, Number(s), id ? needOf(orders.find((o) => o.id === id)) : allLoose).map((b) => ({ boxes: String(b.boxes), partBox: id ? String(b.partBox) : "0" }));
  const [rows, setRows] = useState(() => plan(orderId, size));
  const change = (i: number, k: "boxes" | "partBox", v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const each = Number(size) || 0, packed = rows.reduce((a, r) => a + (Number(r.boxes) || 0) * each + (Number(r.partBox) || 0), 0), count = rows.reduce((a, r) => a + (Number(r.boxes) || 0) + (Number(r.partBox) > 0 ? 1 : 0), 0);
  const over = order ? packed - needOf(order) : 0;
  const option = "flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] border border-line px-3 py-2 text-sm has-checked:border-primary has-checked:bg-primary-soft";
  const pick = (id: string) => { setOrderId(id); setRows(plan(id, size)); };

  return (
    <Form action={action} className="space-y-4">
      <Card className="space-y-2">
        <fieldset className="space-y-2">
          <legend className="font-semibold">Which PO is it for?</legend>
          {orders.map((o) => (
            <label key={o.id} className={option}>
              <input type="radio" name="demandLineId" value={o.id} checked={orderId === o.id} onChange={() => pick(o.id)} className="size-5 flex-none accent-primary" />
              <span className="min-w-0 flex-1"><span className="block font-semibold">{o.po}</span><span className="block text-[13px] text-ink-2">{o.customer}, <span className={o.due < today ? "font-semibold text-danger-ink" : ""}>{o.due < today ? "was due" : "due"} {fmtDate(o.due)}</span></span></span>
              <span className="text-right text-[13px] text-ink-2"><b className="block font-semibold text-ink">{num(needOf(o))}</b>still to pack</span>
            </label>
          ))}
          <label className={option}>
            <input type="radio" name="demandLineId" value="" checked={orderId === ""} onChange={() => pick("")} className="size-5 flex-none accent-primary" />
            <span><span className="block font-semibold">For stock</span><span className="block text-[13px] text-ink-2">No PO yet. Kept for a later order{part.customer ? `, labelled for ${part.customer}` : ""}.</span></span>
          </label>
        </fieldset>
      </Card>
      <Card className="space-y-3">
        <label className="block max-w-48 text-[13px]">Parts in a full box
          <input name="qtyPerBox" type="number" min="1" step="1" required inputMode="numeric" value={size} onChange={(e) => { setSize(e.target.value); setRows(plan(orderId, e.target.value)); }} className={inputCls} />
        </label>
        {part.boxSize && <p className="text-[13px] text-ink-3">This part usually goes {num(part.boxSize)} to a box.</p>}
        <div>
          <h3 className="font-semibold">Boxes from each lot</h3>
          <p className="text-[13px] text-ink-3">Oldest lot first. A box never mixes lots, so it can be traced.{part.withQa > 0 && ` Another ${num(part.withQa)} parts are still with QA.`}</p>
        </div>
        <ul className="divide-y divide-line border-y border-line">
          {part.lots.map((l, i) => (
            <li key={`${l.lot}|${l.bin}`} className="grid grid-cols-2 items-end gap-3 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_7rem_8rem]">
              <input type="hidden" name="lot" value={l.lot} /><input type="hidden" name="bin" value={l.bin} />
              <span className="col-span-2 min-w-0 self-center sm:col-span-1"><span className="block break-all font-semibold">{l.lot}</span><span className="block text-[13px] text-ink-2">{num(l.free)} loose in {l.bin}</span></span>
              <label className="text-[13px]">Full boxes<input name="boxes" type="number" min="0" step="1" required inputMode="numeric" aria-label={`Full boxes from ${l.lot}`} value={rows[i].boxes} onChange={(e) => change(i, "boxes", e.target.value)} className={inputCls} /></label>
              <label className="text-[13px]">Parts in a last box<input name="partBox" type="number" min="0" step="1" required inputMode="numeric" aria-label={`Parts in a last, part-filled box from ${l.lot}`} value={rows[i].partBox} onChange={(e) => change(i, "partBox", e.target.value)} className={inputCls} /></label>
            </li>
          ))}
        </ul>
      </Card>
      <div className="sticky -bottom-4 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas px-4 py-3 md:-bottom-6 md:-mx-6 md:px-6">
        <span className="text-sm">{num(packed)} parts in {plural(count, "box", "boxes")}{over > 0 && <span className="text-warn-ink">, {num(over)} more than the PO needs</span>}</span>
        <button disabled={count === 0} className={`${btnCls} w-full disabled:opacity-50 sm:w-auto`}>{count === 0 ? "Enter the boxes to pack" : `Pack ${plural(count, "box", "boxes")}`}</button>
      </div>
    </Form>
  );
}
