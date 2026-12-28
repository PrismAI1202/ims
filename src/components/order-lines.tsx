"use client";

import { ExplainField } from "@/components/info-tip";
import type { FormAction } from "@/lib/action-result";
import { Form } from "@/components/form";
import { useState } from "react";
import { ReasonButton } from "@/components/notice";
import { Minus, Plus } from "lucide-react";
import { ScanButton } from "@/components/scan-button";
import { normalizeCode } from "@/lib/scan-parse";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { addDays, daysBetween, longDate } from "@/lib/lead-time";
import { Combobox } from "@/components/ui/combobox";
import { startLines, type PickSuggestion } from "@/lib/pick-suggest";

// The line items of an order form (supplier PO, PO edit, pick list): as many rows as the order needs, each its own numbered card
// with a red minus to drop it and a dotted "+ Add line" to grow the list. Rows post as repeated fields (itemId, qty, price, date).

export interface LineOption {
  id: string; code: string; name: string; uom: string;
  prices?: Record<string, number>; // PO: price-master price by supplier id
}
export interface LineSeed { itemId?: string; qty?: string; price?: string; date?: string }
interface Row { key: number; itemId: string; qty: string; price: string; date: string }

const rowOf = (key: number, s: LineSeed = {}): Row => ({ key, itemId: s.itemId ?? "", qty: s.qty ?? "", price: s.price ?? "", date: s.date ?? "" });

export function useLines(initial: LineSeed[] = [{}]) {
  // `next` is the key for the next row; keys keep inputs attached to their own row when others are removed.
  const [{ rows }, setState] = useState(() => {
    const seeds = initial.length ? initial : [{}];
    return { next: seeds.length, rows: seeds.map((s, i) => rowOf(i, s)) };
  });
  type St = { next: number; rows: Row[] };
  const change = (f: (st: St) => St) => setState((st) => f(st));
  return {
    rows,
    add: (seed?: LineSeed) => change((st) => ({ next: st.next + 1, rows: [...st.rows, rowOf(st.next, seed)] })),
    // Adds a line, fills an empty one, or tops up the quantity when the item is already on the order.
    put: (seed: LineSeed) => change((st) => {
      const at = st.rows.findIndex((x) => x.itemId === seed.itemId);
      if (at >= 0) return { ...st, rows: st.rows.map((x, i) => (i === at ? { ...x, qty: seed.qty ?? x.qty } : x)) };
      const blank = st.rows.findIndex((x) => !x.itemId && !x.qty);
      if (blank >= 0) return { ...st, rows: st.rows.map((x, i) => (i === blank ? { ...x, itemId: seed.itemId ?? "", qty: seed.qty ?? "" } : x)) };
      return { next: st.next + 1, rows: [...st.rows, rowOf(st.next, seed)] };
    }),
    remove: (key: number) => change((st) => (st.rows.length > 1 ? { ...st, rows: st.rows.filter((x) => x.key !== key) } : st)),
    reset: (seeds: LineSeed[]) => change((st) => { const s = seeds.length ? seeds : [{}]; return { next: st.next + s.length, rows: s.map((x, i) => rowOf(st.next + i, x)) }; }),
    keep: (ok: (itemId: string) => boolean) => change((st) => { // another supplier: drop what they don't supply, and prices typed for the last one
      const rows = st.rows.filter((x) => !x.itemId || ok(x.itemId)).map((x) => ({ ...x, price: "" }));
      return rows.length ? { ...st, rows } : { next: st.next + 1, rows: [rowOf(st.next)] };
    }),
    set: (key: number, patch: Partial<Omit<Row, "key">>) => change((st) => ({ ...st, rows: st.rows.map((x) => (x.key === key ? { ...x, ...patch } : x)) })),
  };
}
export type Lines = ReturnType<typeof useLines>;

// Full class names, because Tailwind only generates classes it can read in the source.
const GRID = {
  dispatch: "md:grid-cols-[2rem_minmax(0,1fr)_8rem_2rem]",
  po: "md:grid-cols-[2rem_minmax(0,1fr)_8rem_8rem_2rem]",
  poDate: "md:grid-cols-[2rem_minmax(0,1fr)_8rem_8rem_9.5rem_2rem]",
  orderDate: "md:grid-cols-[2rem_minmax(0,1fr)_8rem_9.5rem_2rem]",
} as const;

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

export function LinesEditor({ lines, options, mode, supplierId, ready, showDate, locked, itemLabel = "Item", dateLabel = "Expected", note }: {
  lines: Lines; options: LineOption[]; mode: "po" | "dispatch" | "order"; // order: a customer order, every line with its own due date
  dateLabel?: string; note?: (o: LineOption) => string | undefined; // a line under the part, e.g. what is in stock
  supplierId?: string; // PO: whose price master to show
  ready?: Record<string, number>; // pick list: parts released and boxed for the chosen customer
  showDate?: boolean; locked?: boolean; itemLabel?: string;
}) {
  const byId = new Map(options.map((o) => [o.id, o]));
  const chosen = new Set(lines.rows.map((r) => r.itemId).filter(Boolean));
  const po = mode === "po";
  const order = mode === "order";
  const master = (itemId: string) => (po && supplierId ? byId.get(itemId)?.prices?.[supplierId] : undefined);
  const priceOf = (r: Row) => { const p = num(r.price); return Number.isFinite(p) ? p : master(r.itemId); };

  // Footer: how much is on the order, per unit of measure, and what a PO is worth.
  const filled = lines.rows.filter((r) => r.itemId && Number(r.qty) > 0);
  const perUom = new Map<string, number>();
  let value = 0, priced = true;
  for (const r of filled) {
    const o = byId.get(r.itemId)!;
    perUom.set(o.uom, (perUom.get(o.uom) ?? 0) + Number(r.qty));
    const p = priceOf(r);
    if (po) { if (p === undefined) priced = false; else value += p * Number(r.qty); }
  }
  const grid = order ? GRID.orderDate : !po ? GRID.dispatch : showDate ? GRID.poDate : GRID.po;

  return (
    <div className="space-y-2.5">
      <div className={`hidden items-end gap-3 px-3 text-xs font-semibold text-ink-3 md:grid ${grid}`} aria-hidden>
        <span /><span>{itemLabel}</span><span>Quantity</span>{po && <span>Price (₹)</span>}{showDate && <span>{dateLabel}</span>}<span />
      </div>

      <ol className="space-y-2.5">
        {lines.rows.map((r, i) => {
          const o = byId.get(r.itemId);
          const m = master(r.itemId);
          const p = priceOf(r);
          const q = Number(r.qty);
          const stock = !po && o && ready ? ready[o.id] ?? 0 : undefined;
          const short = stock !== undefined && q > stock;
          return (
            <li key={r.key} className="rounded-xl border border-border bg-canvas p-3">
              <div className={`grid items-start gap-x-3 gap-y-2.5 ${grid}`}>
                <div className="flex items-center justify-between md:contents">
                  <span className="flex size-7 flex-none items-center justify-center rounded-full bg-ink font-mono text-xs font-bold text-white md:mt-2.5" aria-hidden>{i + 1}</span>
                  <ReasonButton type="button" onClick={() => lines.remove(r.key)}
                    why={locked ? "This list can't be changed right now." : lines.rows.length === 1 && "An order needs at least one line."}
                    aria-label={`Remove line ${i + 1}`}
                    className="flex size-8 flex-none cursor-pointer items-center justify-center rounded-full bg-danger text-white hover:bg-[#8f1a10] aria-disabled:bg-border aria-disabled:text-ink-3 md:order-last md:mt-1.5">
                    <Minus size={16} strokeWidth={3} aria-hidden />
                  </ReasonButton>
                </div>

                <div className="flex min-w-0 items-end gap-2">
                  {locked ? (
                    <label className="block min-w-0 flex-1 text-[13px]">
                      <span className="text-xs text-ink-3 md:sr-only">{itemLabel}</span>
                      <select name="itemId" value={r.itemId} disabled className={`${inputCls} mt-1 md:mt-0`}>
                        {options.filter((x) => x.id === r.itemId).map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                      </select>
                    </label>
                  ) : (
                    <div className="min-w-0 flex-1 text-[13px]">
                      <span className="text-xs text-ink-3 md:hidden" aria-hidden>{itemLabel}</span>
                      {/* keyed on the item so a chip, a scan or the search box can fill the line from outside */}
                      <Combobox key={`${r.key}:${r.itemId}`} name="itemId" label={`${itemLabel} for line ${i + 1}`} hideLabel required defaultValue={r.itemId}
                        placeholder="Search code or name" searchPlaceholder="Type a code or part of the name" emptyText="Nothing matches."
                        onChange={(v) => lines.set(r.key, { itemId: v })}
                        options={options.map((x) => {
                          const taken = chosen.has(x.id) && x.id !== r.itemId;
                          const price = po && supplierId ? x.prices?.[supplierId] : undefined;
                          return { value: x.id, label: `${x.code} · ${x.name}`, disabled: taken,
                            hint: taken ? "already on this order" : price !== undefined ? `${money(price)}/${x.uom}` : x.uom };
                        })} />
                    </div>
                  )}
                  {!locked && (
                    <ScanButton title={`Scan the ${itemLabel.toLowerCase()}`} hint="Its code, a lot tag or a box label." label={`Scan the ${itemLabel.toLowerCase()} for line ${i + 1}`}
                      onScan={async (scanned) => {
                        const code = normalizeCode(scanned);
                        let found = options.find((x) => x.code.toUpperCase() === code);
                        if (!found) { // a lot tag or box label: ask which item it is
                          const res = await fetch(`/api/v1/locate?code=${encodeURIComponent(code)}`).catch(() => null);
                          const where = res?.ok ? await res.json() : null;
                          found = options.find((x) => x.code === where?.itemCode);
                        }
                        if (found && !chosen.has(found.id)) lines.set(r.key, { itemId: found.id });
                      }} />
                  )}
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 md:contents">
                  <label className="block text-[13px]">
                    <span className="text-xs text-ink-3 md:sr-only">Quantity</span>
                    <span className="relative mt-1 block md:mt-0">
                      <input name="qty" type="number" required min={po ? "0.001" : "1"} step={po ? "any" : "1"} inputMode="decimal" placeholder="0" value={r.qty} disabled={locked}
                        onChange={(e) => lines.set(r.key, { qty: e.target.value })} className={`${inputCls} mt-0 pr-12 ${short ? "border-warn-ink" : ""}`} />
                      {o && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-ink-3">{o.uom}</span>}
                    </span>
                  </label>
                  {po && (
                    <label className="block text-[13px]">
                      <span className="text-xs text-ink-3 md:sr-only">Price (₹)</span>
                      <input name="price" type="number" min="0" step="any" inputMode="decimal" placeholder={m !== undefined ? String(m) : "price"} value={r.price} disabled={locked}
                        onChange={(e) => lines.set(r.key, { price: e.target.value })} className={`${inputCls} mt-1 md:mt-0`} />
                    </label>
                  )}
                  {showDate && (
                    <label className="col-span-2 block text-[13px] md:col-span-1">
                      <span className="text-xs text-ink-3 md:sr-only">{dateLabel}</span>
                      <input name="date" type="date" value={r.date} disabled={locked} required={order} onChange={(e) => lines.set(r.key, { date: e.target.value })} className={`${inputCls} mt-1 md:mt-0`} />
                    </label>
                  )}
                </div>
              </div>

              {o && (
                <p className="mt-1.5 pl-0 text-xs text-ink-3 md:pl-[2.75rem]">
                  {po && <>{m !== undefined ? <>Price on file {money(m)} / {o!.uom}{r.price === "" ? ", used when the price is left blank" : ""}</> : <>This supplier has no price on file for it</>}{Number.isFinite(q) && q > 0 && p !== undefined && <> · line value <strong className="text-ink-2">{money(q * p)}</strong></>}</>}
                  {order && note?.(o!)}
                  {!po && !order && stock !== undefined && (
                    <span className={short ? "font-semibold text-warn-ink" : ""}>
                      {stock.toLocaleString()} {o!.uom} boxed &amp; released for this customer{short ? `: you asked for ${q.toLocaleString()}, so the load will be short` : ""}
                    </span>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      {!locked && (
        <button type="button" onClick={() => lines.add(order ? { date: lines.rows[lines.rows.length - 1]?.date } : undefined)}
          className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-border text-sm font-semibold text-ink-3 hover:border-accent hover:text-accent">
          <Plus size={18} aria-hidden /> Add line
        </button>
      )}

      <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-1 text-[13px] text-ink-2" aria-live="polite">
        <span><strong>{filled.length}</strong> line{filled.length === 1 ? "" : "s"}{perUom.size > 0 && <> · {[...perUom].map(([u, n]) => `${n.toLocaleString()} ${u}`).join(" + ")}</>}</span>
        {po && filled.length > 0 && <span>Order value <strong>{money(value)}</strong>{!priced && <span className="text-ink-3"> (some lines have no price yet)</span>}</span>}
      </p>
    </div>
  );
}

/** Asks why when a typed price isn't the supplier's price on file. `was`: the prices already on the PO, which were explained before. */
function PriceReason({ lines, options, supplierId, was }: { lines: Lines; options: LineOption[]; supplierId: string; was?: Map<string, number> }) {
  const off = lines.rows.flatMap((r) => {
    const o = options.find((x) => x.id === r.itemId), file = o?.prices?.[supplierId], typed = num(r.price);
    return o && file !== undefined && Number.isFinite(typed) && typed !== file && was?.get(o.id) !== typed ? [`${o.code}: ${money(file)} on file, ${money(typed)} here`] : [];
  });
  if (!off.length) return null;
  return (
    <label className="block rounded-xl border border-warn-ink bg-warn-bg p-3.5 text-[13px] font-semibold">Why is the price different?
      <span className="mt-0.5 block text-xs font-normal text-ink-2">{off.join(". ")}. Only this PO changes, not the price on file. Admins are told, and the order isn&apos;t held up.</span>
      <textarea name="priceReason" required minLength={5} maxLength={500} rows={2} placeholder="e.g. Urgent order, supplier charged extra for next-day delivery" className={`${inputCls} py-2 font-normal`} />
    </label>
  );
}

// ───────── New supplier PO ─────────

/** A supplier, a date and items. Only what the supplier has a price on file for can be picked. A date inside their lead time asks them to expedite. */
export function NewPoForm({ action, suppliers, items, pre, today, needsApproval = false }: {
  needsApproval?: boolean; // the store incharge approves it first (see po.approve)
  action: FormAction;
  suppliers: { id: string; name: string; leadTimeDays: number }[]; items: LineOption[];
  pre?: { itemId?: string; qty?: string };
  today: string; // the server's date, so the first render matches on the server and in the browser
}) {
  const wanted = items.find((i) => i.id === pre?.itemId);
  const priceAt = (sid: string) => wanted?.prices?.[sid];
  const sources = suppliers.filter((s) => priceAt(s.id) !== undefined).sort((a, b) => priceAt(a.id)! - priceAt(b.id)!);
  const lines = useLines([sources.length ? { itemId: wanted!.id, qty: pre?.qty } : {}]);
  const [supplierId, setSupplierId] = useState(sources[0]?.id ?? "");
  const [dropped, setDropped] = useState<string[]>([]);
  const supplier = suppliers.find((s) => s.id === supplierId);
  const mine = items.filter((i) => i.prices?.[supplierId] !== undefined);
  const choose = (sid: string) => {
    const has = (id: string) => items.find((i) => i.id === id)?.prices?.[sid] !== undefined;
    setDropped(lines.rows.filter((r) => r.itemId && !has(r.itemId)).map((r) => items.find((i) => i.id === r.itemId)!.code));
    setSupplierId(sid);
    lines.keep(has);
  };

  const lead = supplier?.leadTimeDays ?? 0, earliest = addDays(today, lead);
  const [picked, setPicked] = useState<string | null>(null); // follows the supplier's lead time until the person picks a date
  const expected = picked ?? earliest, early = !!supplier && expected < earliest, days = early ? daysBetween(expected, earliest) : 0;

  return (
    <Form action={action} className="space-y-4">
      <section className="space-y-5 rounded-[14px] border border-line bg-surface p-4 md:p-5">
        {wanted && sources.length === 0 && <p role="status" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm text-warn-ink">No supplier has a price on file for {wanted.code} yet. Ask for one on a supplier&apos;s page, then raise the PO.</p>}
        <div className="grid items-start gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_13rem]">
          <Combobox name="supplierId" label="Supplier" required defaultValue={supplierId} placeholder="Choose a supplier" searchPlaceholder="Type a supplier's name" emptyText="No supplier matches." onChange={choose}
            options={[...sources, ...suppliers.filter((s) => !sources.includes(s))].map((s) => {
              const p = priceAt(s.id), n = items.filter((i) => i.prices?.[s.id] !== undefined).length;
              return { value: s.id, label: s.name, hint: p !== undefined ? `${wanted!.code} ${money(p)}/${wanted!.uom}, ${s.leadTimeDays} days` : `${n} item${n === 1 ? "" : "s"}, ${s.leadTimeDays} days` };
            })} />
          <label className="text-sm">Delivery date
            <input name="expected" type="date" required min={today} value={supplier ? expected : ""} disabled={!supplier} onChange={(e) => setPicked(e.target.value)} className={inputCls} />
          </label>
          {supplier && (
            <p className={`text-sm md:col-span-2 ${early ? "text-warn-ink" : "text-ink-3"}`} aria-live="polite">
              {early ? `${days} day${days === 1 ? "" : "s"} sooner than ${supplier.name} normally delivers (${longDate(earliest)}). The PO will ask them to hurry.` : `${supplier.name} normally delivers in ${lead} day${lead === 1 ? "" : "s"}.`}
            </p>
          )}
          {early && (
            <>
              <input type="hidden" name="expedite" value="1" />
              <label className="text-sm md:col-span-2">Note for the supplier <span className="text-ink-3">(optional)</span>
                <input name="expediteNote" maxLength={200} placeholder="e.g. line stops on the 30th without it" className={inputCls} />
              </label>
            </>
          )}
        </div>

        {!supplier && <p className="text-sm text-ink-3">Choose a supplier to see the items they supply.</p>}
        {supplier && (
          <div className="space-y-3 border-t border-line pt-4">
            {dropped.length > 0 && <p role="status" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm text-warn-ink">{dropped.join(", ")} came off this PO: {supplier.name} doesn&apos;t supply {dropped.length === 1 ? "it" : "them"}.</p>}
            {mine.length > 0 ? <LinesEditor lines={lines} options={mine} mode="po" supplierId={supplierId} /> : <p className="text-sm text-ink-2">{supplier.name} has no items with a price on file yet.</p>}
            <PriceReason lines={lines} options={mine} supplierId={supplierId} />
            <p className="text-sm text-ink-3">Only items with a price from {supplier.name} are listed. Something missing? <a href={`/partners?tab=suppliers&id=${supplierId}&panel=ask`} target="_blank" rel="noreferrer" className="font-semibold text-accent">Ask the admin to add it</a> (opens in a new tab).</p>
          </div>
        )}

        <details className="group border-t border-line pt-3">
          <summary className="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1 text-sm font-semibold text-ink-2 [&::-webkit-details-marker]:hidden"><Plus size={14} className="group-open:rotate-45" aria-hidden /> More options</summary>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <ExplainField word="Used for"><label className="text-sm">Used for
              <select name="segment" className={inputCls}><option value="NON_AUTOMOTIVE">Non-automotive</option><option value="AUTOMOTIVE">Automotive (quality certificate needed on receipt)</option></select>
            </label></ExplainField>
            <ExplainField word="PO number in Tally or SAP"><label className="text-sm">PO number in Tally or SAP <span className="text-ink-3">(optional)</span>
              <input name="externalRef" maxLength={40} autoComplete="off" className={inputCls} />
            </label></ExplainField>
          </div>
        </details>
      </section>
      <div className="flex justify-end"><button className={`${btnCls} w-full md:w-auto`}>{needsApproval ? "Send for approval" : "Create PO"}</button></div>
    </Form>
  );
}

// ───────── New pick list ─────────

export function NewPickListForm({ action, customers, parts, ready, suggestions, first }: {
  action: FormAction;
  /** The customer to start with (Finished goods › Dispatch, "Make pick list"). */ first?: string;
  customers: { id: string; name: string }[]; parts: LineOption[];
  ready: Record<string, Record<string, number>>; // customer id -> part id -> boxed and released quantity
  suggestions: PickSuggestion[];
}) {
  const [customerId, setCustomerId] = useState((first && customers.some((c) => c.id === first) ? first : customers[0]?.id) ?? "");
  const code = new Map(parts.map((p) => [p.id, p.code]));
  const known = suggestions.filter((s) => code.has(s.itemId));
  const seeds = (id: string): LineSeed[] => startLines(known, id).map((s) => ({ itemId: s.itemId, qty: String(s.load) }));
  const lines = useLines(seeds(customerId));
  const mine = known.filter((s) => s.customerId === customerId), canLoad = mine.filter((s) => s.load > 0), notYet = mine.filter((s) => s.load <= 0);
  const filled = canLoad.some((s) => s.due);
  return (
    <Form action={action} className="space-y-4">
      <label className="block max-w-xl text-[13px]">Customer
        <select name="customerId" required value={customerId} onChange={(e) => { setCustomerId(e.target.value); lines.reset(seeds(e.target.value)); }} className={inputCls}>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </label>
      {filled && <p role="note" className="max-w-xl rounded-[10px] bg-info-bg p-2.5 text-[13px] text-info-ink"><b>Filled in with what is boxed and ready.</b> Change the quantities or take a line off if it is not going on this truck.</p>}
      {canLoad.length === 0 && <p role="note" className="max-w-xl rounded-[10px] bg-warn-bg p-2.5 text-[13px] text-warn-ink">No boxes are ready for this customer yet. Parts have to be packed, and released by QA where that applies, before they can be loaded.</p>}
      {canLoad.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-ink-3">Boxed and ready: tap to add</p>
          <div className="flex flex-wrap gap-1.5">
            {canLoad.map((s) => (
              <button key={s.itemId} type="button" onClick={() => lines.put({ itemId: s.itemId, qty: String(s.load) })}
                className="flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] border-border bg-white px-3 text-[13px] font-semibold hover:border-accent hover:text-accent">
                <Plus size={14} aria-hidden /> {code.get(s.itemId)} · {s.load.toLocaleString("en-IN")} <span className="font-normal text-ink-3">{s.due ? `of ${s.qty.toLocaleString("en-IN")} due ${s.due}` : "no open order"}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {notYet.length > 0 && <p className="text-[13px] text-ink-3">Due, but no boxes ready: {notYet.map((s) => `${code.get(s.itemId)} (${s.qty.toLocaleString("en-IN")}, due ${s.due})`).join(", ")}.</p>}
      <LinesEditor lines={lines} options={parts} mode="dispatch" ready={ready[customerId] ?? {}} itemLabel="Part" />
      <button className={`${btnCls} w-full md:w-auto`}>Create &amp; start loading</button>
    </Form>
  );
}

// ───────── New customer order ─────────

export interface OrderPart extends LineOption { onHand: number; toShip: number }

/** A customer order entered by hand: the customer, their own PO number, firm or spot, and any number of part lines with a due date each. */
export function NewCustomerOrderForm({ action, customers, parts, today, back }: {
  action: FormAction;
  customers: { id: string; name: string; segment: string }[]; parts: OrderPart[];
  today: string; // the server's date, so the first render matches on the server and in the browser
  back: string;
}) {
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "");
  const customer = customers.find((c) => c.id === customerId);
  const lines = useLines([{ date: addDays(today, 14) }]);
  const stock = new Map(parts.map((p) => [p.id, p]));
  const note = (o: LineOption) => {
    const p = stock.get(o.id);
    return p ? `${p.onHand.toLocaleString()} ${o.uom} in stock · ${p.toShip.toLocaleString()} already on order to ship` : undefined;
  };
  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="back" value={back} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className="text-[13px]">Customer
          <select name="customerId" required value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={inputCls}>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="text-[13px]">Their PO number <span className="text-ink-3">(optional)</span>
          <input name="customerRef" maxLength={40} placeholder="the customer's own number" autoComplete="off" className={inputCls} />
        </label>
        <label className="text-[13px]">Order type
          <select name="type" className={inputCls}><option value="FIRM">Firm order</option><option value="SPOT">Spot order</option></select>
        </label>
      </div>
      {customer && (
        <p className="rounded-xl bg-canvas px-3.5 py-2.5 text-xs text-ink-2">
          {customer.segment === "AUTOMOTIVE"
            ? "Automotive customer: its parts are planned to a strict Kanban minimum, and lots ship with the OEM label."
            : "Non-automotive customer: its parts are planned from their reorder point."}
        </p>
      )}
      <LinesEditor lines={lines} options={parts} mode="order" showDate dateLabel="Due" itemLabel="Part" note={note} />
      <p className="text-xs text-ink-3">Each line becomes a demand line the MRP plan and the machine plan work from. Shipping a dispatch for this customer and part closes the oldest open line first.</p>
      <button className={`${btnCls} w-full md:w-auto`}>Add customer order</button>
    </Form>
  );
}

// ───────── Edit a PO's lines ─────────

export function EditPoLines({ action, poId, supplierId, items, initial, locked, amend }: {
  action: FormAction; poId: string; supplierId: string; items: LineOption[];
  initial: { itemId: string; qty: string; price: string; date: string }[]; locked: boolean;
  amend?: boolean; // the supplier has accepted: the change is an amendment and needs a reason
}) {
  const lines = useLines(initial.length ? initial : [{}]);
  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="id" value={poId} />
      <LinesEditor lines={lines} options={items} mode="po" supplierId={supplierId} showDate locked={locked} />
      {!amend && !locked && <PriceReason lines={lines} options={items} supplierId={supplierId} was={new Map(initial.map((l) => [l.itemId, Number(l.price)]))} />}
      {amend && !locked && (
        <label className="block text-[13px] font-semibold">Reason for the amendment
          <textarea name="reason" required minLength={5} maxLength={500} rows={2} placeholder="e.g. Supplier can only ship 800 this month; customer moved the date"
            className={`${inputCls} py-2`} />
          <span className="mt-1 block text-xs font-normal text-ink-3">Saved with the change as the next revision. Admins are told.</span>
        </label>
      )}
      <button className={`${amend ? btnCls : btnSecondaryCls} w-full disabled:opacity-50 md:w-auto`} disabled={locked}>{amend ? "Save amendment" : "Save changes"}</button>
    </Form>
  );
}
