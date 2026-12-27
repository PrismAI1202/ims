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
 * already worked out from the usual box size. A box never mixes lots or deliveries. "For stock" packs parts no order needs yet.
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
      ) : part.lots.length === 0 ? <Card><p className="text-sm text-ink-2">{part.withQa > 0 ? `${num(part.withQa)} loose parts of ${part.code} are on hold by QA, so they can't be packed.` : `No loose parts of ${part.code} are in the finished goods store. Parts can be packed once they are in an FG bin.`}</p></Card>
        : <PackForm part={part} orders={orders} first={first} today={today} action={action} />}
    </SidePanel>
  );
}

type Row = { boxes: string; partBox: string };
const STOCK = "";

function PackForm({ part, orders, first, today, action }: { part: PackPart; orders: PackOrder[]; first: string | null; today: string; action: FormAction }) {
  const byDue = [...orders].sort((a, b) => a.due.localeCompare(b.due)), orderOf = (id: string) => orders.find((o) => o.id === id);
  // Several deliveries can be packed in one go; the one due first gets its boxes first, and stock takes what is left.
  const inTurn = (ids: string[]) => [...byDue.map((o) => o.id), STOCK].filter((id) => ids.includes(id));
  const plan = (ids: string[], s: string): Record<string, Row[]> => {
    const left = part.lots.map((l) => ({ ...l })), out: Record<string, Row[]> = {};
    for (const id of inTurn(ids)) {
      const need = id ? needOf(orderOf(id)) : left.reduce((a, l) => a + l.free, 0);
      const made = suggestBoxes(left, Number(s), need).map((b) => ({ boxes: b.boxes, partBox: id ? b.partBox : 0 }));
      made.forEach((b, i) => { left[i].free -= b.boxes * Number(s) + b.partBox; });
      out[id] = made.map((b) => ({ boxes: String(b.boxes), partBox: String(b.partBox) }));
    }
    return out;
  };
  const [picked, setPicked] = useState<string[]>([orders.some((o) => o.id === first) ? first! : STOCK]);
  const [size, setSize] = useState(part.boxSize ? String(part.boxSize) : "");
  const [rows, setRows] = useState(() => plan(picked, size));
  const pick = (id: string, on: boolean) => { const ids = on ? [...picked, id] : picked.filter((x) => x !== id); setPicked(ids); setRows(plan(ids, size)); };
  const change = (id: string, i: number, k: keyof Row, v: string) => setRows({ ...rows, [id]: rows[id].map((r, j) => (j === i ? { ...r, [k]: v } : r)) });
  const each = Number(size) || 0, turn = inTurn(picked), several = turn.length > 1;
  const partsOf = (r: Row) => (Number(r.boxes) || 0) * each + (Number(r.partBox) || 0);
  const packedFor = (id: string) => rows[id].reduce((a, r) => a + partsOf(r), 0);
  const packed = turn.reduce((a, id) => a + packedFor(id), 0);
  const count = turn.reduce((a, id) => a + rows[id].reduce((b, r) => b + (Number(r.boxes) || 0) + (Number(r.partBox) > 0 ? 1 : 0), 0), 0);
  const over = turn.reduce((a, id) => a + (id ? Math.max(0, packedFor(id) - needOf(orderOf(id))) : 0), 0);
  const short = part.lots.filter((l, i) => turn.reduce((a, id) => a + partsOf(rows[id][i]), 0) > l.free);
  const option = "flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] border border-line px-3 py-2 text-sm has-checked:border-primary has-checked:bg-primary-soft";
  const nameOf = (id: string) => { const o = orderOf(id); return o ? `${o.po}, due ${fmtDate(o.due)}` : "For stock"; };
  const box = (id: string) => ({ type: "checkbox", checked: picked.includes(id), onChange: (e: React.ChangeEvent<HTMLInputElement>) => pick(id, e.target.checked), className: "size-5 flex-none accent-primary" }) as const;

  return (
    <Form action={action} className="space-y-4">
      <Card className="space-y-2">
        <fieldset className="space-y-2">
          <legend className="font-semibold">Which PO is it for?</legend>
          {orders.length > 1 && <p className="text-[13px] text-ink-3">Tick more than one to pack several deliveries together.</p>}
          {byDue.map((o) => (
            <label key={o.id} className={option}>
              <input {...box(o.id)} />
              <span className="min-w-0 flex-1"><span className="block font-semibold">{o.po}</span><span className="block text-[13px] text-ink-2">{o.customer}, <span className={o.due < today ? "font-semibold text-danger-ink" : ""}>{o.due < today ? "was due" : "due"} {fmtDate(o.due)}</span></span></span>
              <span className="text-right text-[13px] text-ink-2"><b className="block font-semibold text-ink">{num(needOf(o))}</b>still to pack</span>
            </label>
          ))}
          <label className={option}>
            <input {...box(STOCK)} />
            <span><span className="block font-semibold">For stock</span><span className="block text-[13px] text-ink-2">No PO yet. Kept for a later order{part.customer ? `, labelled for ${part.customer}` : ""}.</span></span>
          </label>
        </fieldset>
      </Card>
      <Card className="space-y-3">
        <label className="block max-w-48 text-[13px]">Parts in a full box
          <input name="qtyPerBox" type="number" min="1" step="1" required inputMode="numeric" value={size} onChange={(e) => { setSize(e.target.value); setRows(plan(picked, e.target.value)); }} className={inputCls} />
        </label>
        {part.boxSize && <p className="text-[13px] text-ink-3">{part.sizeFromBom ? `The BOM puts ${num(part.boxSize)} in a carton.` : `This part usually goes ${num(part.boxSize)} to a box.`}</p>}
        <div>
          <h3 className="font-semibold">Boxes from each lot</h3>
          <p className="text-[13px] text-ink-3">Oldest lot first. A box never mixes lots, so it can be traced.{several && " Each box is for one delivery."}{part.withQa > 0 && ` Another ${num(part.withQa)} parts are still with QA.`}</p>
        </div>
        {turn.map((id) => (
          <div key={id} className="space-y-1">
            {several && <h4 className="flex flex-wrap items-baseline justify-between gap-2 pt-1 text-sm font-semibold">{nameOf(id)}<span className="text-[13px] font-normal text-ink-2">{num(packedFor(id))}{id ? ` of ${num(needOf(orderOf(id)))}` : ""} parts</span></h4>}
            <ul className="divide-y divide-line border-y border-line">
              {part.lots.map((l, i) => {
                const where = several ? ` for ${nameOf(id)}` : "";
                return (
                  <li key={`${l.lot}|${l.bin}`} className="grid grid-cols-2 items-end gap-3 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_7rem_8rem]">
                    <input type="hidden" name="demandLineId" value={id} /><input type="hidden" name="lot" value={l.lot} /><input type="hidden" name="bin" value={l.bin} />
                    <span className="col-span-2 min-w-0 self-center sm:col-span-1"><span className="block break-all font-semibold">{l.lot}</span><span className="block text-[13px] text-ink-2">{num(l.free)} loose in {l.bin}</span></span>
                    <label className="text-[13px]">Full boxes<input name="boxes" type="number" min="0" step="1" required inputMode="numeric" aria-label={`Full boxes from ${l.lot}${where}`} value={rows[id][i].boxes} onChange={(e) => change(id, i, "boxes", e.target.value)} className={inputCls} /></label>
                    <label className="text-[13px]">Parts in a last box<input name="partBox" type="number" min="0" step="1" required inputMode="numeric" aria-label={`Parts in a last, part-filled box from ${l.lot}${where}`} value={rows[id][i].partBox} onChange={(e) => change(id, i, "partBox", e.target.value)} className={inputCls} /></label>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {short.map((l) => <p key={`${l.lot}|${l.bin}`} className="text-[13px] text-danger-ink">{l.lot} has only {num(l.free)} loose parts in {l.bin}. Take some boxes off.</p>)}
      </Card>
      <div className="sticky -bottom-4 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas px-4 py-3 md:-bottom-6 md:-mx-6 md:px-6">
        <span className="text-sm">{num(packed)} parts in {plural(count, "box", "boxes")}{over > 0 && <span className="text-warn-ink">, {num(over)} more than {turn.filter(Boolean).length > 1 ? "the POs need" : "the PO needs"}</span>}</span>
        <button disabled={count === 0 || count > 200 || short.length > 0} className={`${btnCls} w-full disabled:opacity-50 sm:w-auto`}>{turn.length === 0 ? "Choose a PO, or For stock" : count === 0 ? "Enter the boxes to pack" : count > 200 ? "At most 200 boxes at a time" : `Pack ${plural(count, "box", "boxes")}`}</button>
      </div>
    </Form>
  );
}
