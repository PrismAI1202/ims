"use client";

import { Explain } from "@/components/info-tip";
import { ChevronDown } from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import type { FormAction } from "@/lib/action-result";
import { addDays } from "@/lib/lead-time";
import { avgRupees } from "@/lib/price-history";
import type { AskedLine, ToOrder } from "@/server/services/buy-requests";
import { CreateOrdersPanel } from "@/components/create-orders-panel";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { money, shortDay, TypeTag } from "@/components/mrp-table";
import { Badge, Card } from "@/components/ui";
import { WhyCell, WhyList } from "@/components/why-needed";
import type { WhyUse } from "@/lib/mrp-why";
import { cn } from "@/components/ui/cn";

export type OrderItem = Omit<ToOrder, "neededBy" | "requests"> & { needBy: string | null; requests: (Omit<AskedLine, "neededBy" | "at"> & { neededBy: string | null; at: string })[] };

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const lineIds = (r: OrderItem) => r.requests.map((q) => q.id).join(",");
/** The orders behind it: those the requests name, and for a request that names none, the customer orders that need the item now. */
const whyOf = (r: OrderItem): WhyUse[] => [
  ...r.requests.filter((q) => q.part).flatMap((q): WhyUse[] => (q.poNumbers.length ? q.poNumbers : [null]).map((po) => ({ code: q.part!, name: q.partName ?? "", customer: null, po, kind: "order", due: q.neededBy, parts: q.parts ?? 0, qty: q.qty }))),
  ...(r.requests.some((q) => !q.part) ? r.why : []),
];
const th = "px-3 py-2.5 font-medium", td = "px-3 py-3 align-top";

/** One row per item, however many requests there are. A row opens to the requests behind its total; ticked rows become supplier orders. */
export function MaterialsToOrder({ rows, today, needsApproval, order, reject }: { rows: OrderItem[]; today: string; needsApproval: boolean; order: FormAction; reject: FormAction }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [ordering, setOrdering] = useState<string[] | null>(null);
  const [supplier, setSupplier] = useState<Record<string, string>>({}); // the cheapest until changed
  const [qty, setQty] = useState<Record<string, string>>({});
  const close = useCallback(() => setOrdering(null), []);
  // Raising the orders takes the items off the list, and the window with them.
  const live = ordering?.flatMap((id) => rows.find((r) => r.itemId === id) ?? []) ?? [];
  useEffect(() => {
    if (!ordering) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [ordering, close]);

  const supplierOf = (r: Pick<OrderItem, "itemId" | "options">) => r.options.find((o) => o.id === supplier[r.itemId]) ?? r.options[0];
  /** The first day this supplier can deliver is after the material is needed. */
  const late = (r: OrderItem) => { const s = supplierOf(r); return !!r.needBy && (r.needBy < today || (!!s && addDays(today, s.leadTimeDays) > r.needBy)); };
  const can = rows.filter((r) => r.options.length > 0), chosen = can.filter((r) => picked.includes(r.itemId)), all = can.length > 0 && chosen.length === can.length;
  const value = (list: OrderItem[]) => list.reduce((a, r) => a + r.asked * (supplierOf(r)?.price ?? 0), 0);
  const requests = new Set(rows.flatMap((r) => r.requests.map((q) => q.number))).size, nLate = rows.filter(late).length;

  if (rows.length === 0) return <Card><Badge tone="ok">All clear</Badge><p className="mt-2 text-sm text-ink-3">Nothing the planner requested is waiting to be ordered.</p></Card>;
  const tiles: [string, string, string, boolean?][] = [
    ["Items to order", String(rows.length), `from ${requests} request${requests === 1 ? "" : "s"}`],
    ["Estimated value", money(value(rows)), can.length < rows.length ? `${rows.length - can.length} without a supplier price not counted` : "at the prices shown below"],
    ["Will come late", String(nLate), nLate ? "needed before the supplier can deliver" : "every item can come in time", nLate > 0],
  ];
  return (
    <div className="space-y-4">
      <dl className="grid gap-3 sm:grid-cols-3">
        {tiles.map(([label, v, note, bad]) => <div key={label} className="rounded-[10px] border border-line bg-surface px-4 py-3"><dt className="text-[13px] font-medium text-ink-2">{label} <Explain word={label} /></dt><dd className={cn("font-display text-2xl font-bold tabular-nums", bad && "text-danger-ink")}>{v}</dd><dd className="text-xs text-ink-3">{note}</dd></div>)}
      </dl>
      <div className="overflow-x-auto rounded-[10px] border border-line bg-surface">
        <table className="w-full min-w-[72rem] text-sm">
          <caption className="sr-only">Requested by planner, one row per item</caption>
          <thead className="bg-surface-sunken text-left text-[13px] text-ink-3">
            <tr>
              <th className="w-11 py-2.5 pl-3"><input type="checkbox" aria-label="Select every item" checked={all} disabled={can.length === 0} onChange={() => setPicked(all ? [] : can.map((r) => r.itemId))} className="size-5 accent-[var(--primary)]" /></th>
              <th className={th}>Item <Explain word="Item" /></th><th className={th}>Why <Explain word="Why" /></th><th className={cn(th, "text-right")}>Requested by planner <Explain word="Requested by planner" /></th><th className={cn(th, "text-right")}>In stores <Explain word="In stores" /></th><th className={cn(th, "text-right")}>On order <Explain word="On order" /></th><th className={th}>Needed by <Explain word="Needed by" /></th><th className={th}>Buy from <Explain word="Buy from" /></th><th className={cn(th, "text-right")}>Value <Explain word="Value" /></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => {
              const s = supplierOf(r), on = open === r.itemId;
              return (
                <Fragment key={r.itemId}>
                  <tr className={picked.includes(r.itemId) ? "bg-primary-soft/40" : undefined}>
                    <td className="py-3 pl-3 align-top"><input type="checkbox" aria-label={`Select ${r.code}`} disabled={!s} checked={!!s && picked.includes(r.itemId)} onChange={() => setPicked((p) => (p.includes(r.itemId) ? p.filter((x) => x !== r.itemId) : [...p, r.itemId]))} className="size-5 accent-[var(--primary)]" /></td>
                    <td className={td}>
                      <span className="flex items-start gap-2.5"><TypeTag category={r.category} /><span className="min-w-0"><span className="block font-semibold">{r.code}</span><span className="block text-xs text-ink-3">{r.name}</span>
                        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : r.itemId)} className="mt-1 inline-flex min-h-7 cursor-pointer items-center gap-1 text-[13px] font-semibold text-accent"><ChevronDown size={14} aria-hidden className={cn("transition-transform", on && "rotate-180")} />{r.requests.length} request{r.requests.length === 1 ? "" : "s"}</button></span></span>
                    </td>
                    <td className={td}><WhyCell uses={whyOf(r)} today={today} none="No customer order needs it now. It refills the stock." onMore={() => setOpen(on ? null : r.itemId)} expanded={on} /></td>
                    <td className={cn(td, "whitespace-nowrap text-right text-base font-semibold tabular-nums")}>{n(r.asked)} <span className="text-xs font-normal text-ink-3">{r.uom}</span></td>
                    <td className={cn(td, "whitespace-nowrap text-right tabular-nums")}>{n(r.have)}{r.pendingQc > 0 && <span className="block text-xs text-ink-3">+ {n(r.pendingQc)} in QC</span>}</td>
                    <td className={cn(td, "whitespace-nowrap text-right tabular-nums")}>{n(r.onOrder)}{r.waiting > 0 && <span className="block text-xs text-ink-3">+ {n(r.waiting)} to approve</span>}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{r.needBy ? shortDay(r.needBy) : "—"}{late(r) && <span className="block"><Badge tone="danger">Will be late</Badge></span>}</td>
                    <td className={cn(td, "min-w-56")}>
                      {!s ? <span className="text-danger-ink">No supplier has a price for it yet</span> : <>
                        {r.options.length === 1 ? <span className="font-medium">{s.name}</span>
                          : <select aria-label={`Supplier for ${r.code}`} value={s.id} onChange={(e) => setSupplier((x) => ({ ...x, [r.itemId]: e.target.value }))} className={`${inputCls} mt-0! font-normal`}>{r.options.map((o) => <option key={o.id} value={o.id}>{o.name}, {avgRupees(o.price)}, {o.leadTimeDays} days</option>)}</select>}
                        <span className="mt-0.5 block text-xs text-ink-3">{avgRupees(s.price)} / {r.uom}, takes {s.leadTimeDays} days</span></>}
                    </td>
                    <td className={cn(td, "text-right font-mono tabular-nums")}>{s ? money(r.asked * s.price) : "—"}</td>
                  </tr>
                  {on && (
                    <tr className="bg-canvas"><td /><td colSpan={8} className="space-y-3 px-3 py-3">
                      <ul className="divide-y divide-line rounded-[10px] border border-line bg-surface text-[13px]">
                        {r.requests.map((q) => (
                          <li key={q.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 px-3 py-2.5">
                            <span className="min-w-48"><b className="font-semibold">{q.part ? `${q.parts ? `${n(q.parts)} ` : ""}${q.partName} (${q.part})` : "From Materials to buy"}</b>
                              {q.poNumbers.length > 0 && <span className="block text-ink-2">For {q.poNumbers.join(", ")}</span>}
                              <span className="block text-xs text-ink-3">{q.number}, asked {shortDay(q.at)}{q.by ? ` by ${q.by}` : ""}</span></span>
                            <span className="text-right tabular-nums"><b className="font-semibold">{n(q.qty)} {r.uom}</b>{q.neededBy && <span className="block text-xs text-ink-3">needed by {shortDay(q.neededBy)}</span>}</span>
                            <details className="basis-full"><summary className="w-fit cursor-pointer text-[13px] font-semibold text-danger-ink">Reject this request</summary>
                              <Form action={reject} className="mt-2 flex flex-wrap items-end gap-2"><input type="hidden" name="lines" value={q.id} />
                                <label className="min-w-56 flex-1 text-[13px]">Reason<input name="reason" required minLength={5} maxLength={300} placeholder="The planner sees this" className={inputCls} /></label><button className={`${btnSecondaryCls} text-danger`}>Reject</button></Form></details>
                          </li>
                        ))}
                      </ul>
                      {r.requests.some((q) => !q.part) && r.why.length > 0 && (
                        <section className="rounded-[10px] border border-line bg-surface"><h3 className="px-3 pt-2.5 text-sm font-semibold">What needs {r.code} now</h3><p className="px-3 pb-2 text-xs text-ink-3">Jobs on the machine plan, then the parts still to plan for the next 90 days</p><WhyList uses={r.why} uom={r.uom} today={today} /></section>
                      )}
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-line bg-surface p-3 shadow-sm">
        <span className="text-sm text-ink-2">{chosen.length === 0 ? "Tick the items to order." : <><b className="font-semibold text-ink">{chosen.length} item{chosen.length === 1 ? "" : "s"}</b>, {money(value(chosen))}</>}</span>
        <button type="button" disabled={chosen.length === 0} onClick={() => setOrdering(chosen.map((r) => r.itemId))} className={btnCls}>Raise supplier orders</button>
      </div>
      {live.length > 0 && (
        <CreateOrdersPanel rows={live} today={today} needsApproval={needsApproval} action={order} hidden={Object.fromEntries(live.map((r) => [`lines_${r.itemId}`, lineIds(r)]))} onClose={close}
          supplierOf={supplierOf} qtyOf={(r) => qty[r.itemId] ?? String(r.asked)} onQty={(id, v) => setQty((q) => ({ ...q, [id]: v }))} onRemove={(id) => setOrdering((o) => o && o.filter((x) => x !== id))} />
      )}
    </div>
  );
}
