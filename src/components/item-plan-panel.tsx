"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { addDays } from "@/lib/lead-time";
import { roundUp } from "@/server/services/mrp-engine";
import type { ItemPlan } from "@/server/services/item-plan";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Badge, Card, Mono, SectionTitle } from "@/components/ui";
import { avgRupees, rupees } from "@/lib/price-history";
import { dayYear } from "@/components/partners/format";
import { PriceChart } from "@/components/partners/price-chart";
import { SidePanel } from "@/components/side-panel";
import { money, num, orderByOf, shortDay, type MatCan, type MatRow } from "@/components/mrp-table";

// One item, opened from the list: how much there is, who needs it, when it was last ordered, and who sells it. The sum comes
// with the list; the rest is fetched when the panel opens, so the list stays light.

/** The plan as the browser gets it: JSON has no dates, so they arrive as text. */
type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;
type Plan = Json<ItemPlan>;

const FEW = 6;
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

function Sum({ r }: { r: MatRow }) {
  const coming = r.onOrder + r.inProduction;
  const parts: [string, number, string][] = [["Have", r.have, ""], [r.inProduction > 0 ? "Will be made" : "Coming", coming, "+"]];
  if (r.waiting > 0) parts.push(["Asked for", r.waiting, "+"]);
  parts.push(["Need", r.need, "−"]);
  return (
    <dl className="flex flex-wrap items-end gap-x-4 gap-y-3">
      {parts.map(([label, v, sign]) => (
        <div key={label} className="flex items-end gap-3">
          {sign && <span aria-hidden className="pb-0.5 text-lg text-ink-3">{sign}</span>}
          <div><dt className="text-[13px] text-ink-3">{label}</dt><dd className="font-mono text-lg font-semibold">{num(v)}</dd></div>
        </div>
      ))}
      <div className="flex items-end gap-3">
        <span aria-hidden className="pb-0.5 text-lg text-ink-3">=</span>
        <div><dt className="text-[13px] text-ink-3">Left</dt><dd className={`font-mono text-lg font-semibold ${r.left < 0 ? "text-danger" : ""}`}>{num(r.left)} <span className="text-sm font-medium text-ink-3">{r.uom}</span></dd></div>
      </div>
    </dl>
  );
}

function why(r: MatRow): string {
  const verb = r.list === "make" ? "Make" : "Buy", amount = `${num(r.amount)} ${r.uom}`;
  if (r.list === "enough") return "You have enough for this plan.";
  if (r.left < 0) return `You will be short by ${num(-r.left)} ${r.uom}. ${verb} ${amount} to cover it and fill the stock back up.`;
  return `What is left is ${r.left < r.safeLevel ? "below" : "at"} the safe level of ${num(r.safeLevel)} ${r.uom}. ${verb} ${amount} to fill the stock back up.`;
}

/** What we paid: for the stock in hand, over the last year, and last time. The graph and the list of purchases open on request. */
function PaidCard({ r, paid, today, orders }: { r: MatRow; paid: Plan["paid"]; today: string; orders: boolean }) {
  const [open, setOpen] = useState<"graph" | "list" | null>(null);
  const [all, setAll] = useState(false);
  const n = paid.purchases.length, shown = all ? paid.purchases : paid.purchases.slice(0, 10);
  const figures: [string, string, string][] = [
    ["In stock, average", r.avg === null ? "—" : avgRupees(r.avg), r.avg === null ? (r.have > 0 ? "No purchase price" : "None in stock") : `${num(r.have - r.unpriced)} ${r.uom}, ${money(r.worth)}`],
    ["Bought in 12 months, average", paid.bought.avg === null ? "—" : avgRupees(paid.bought.avg), paid.bought.qty > 0 ? `${num(paid.bought.qty)} ${r.uom}` : "Nothing bought"],
    ["Last purchase", r.lastPaid ? avgRupees(r.lastPaid.price) : "—", r.lastPaid ? `${shortDay(r.lastPaid.on)}, ${r.lastPaid.supplier}` : "Never received"],
  ];
  const tab = (k: "graph" | "list", label: string) => <button type="button" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)} className={btnSecondaryCls}>{open === k ? `Hide ${label}` : `Show ${label}`}</button>;
  return (
    <Card className="space-y-3">
      <div><SectionTitle>What we paid</SectionTitle><p className="text-xs text-ink-3">₹ per {r.uom}, from goods received</p></div>
      <dl className="grid gap-3 sm:grid-cols-3">
        {figures.map(([label, v, note]) => <div key={label}><dt className="text-[13px] text-ink-3">{label}</dt><dd className="font-mono text-lg font-semibold">{v}</dd><dd className="text-xs text-ink-2">{note}</dd></div>)}
      </dl>
      {r.avg !== null && r.unpriced > 0 && <p className="text-xs text-ink-3">{num(r.unpriced)} {r.uom} more in stock has no purchase price and is left out of the average.</p>}
      {n > 0 && <div className="flex flex-wrap gap-2">{tab("graph", "price over time")}{tab("list", `purchases (${n})`)}</div>}
      {open === "graph" && <PriceChart series={paid.series} today={today} unit={r.uom} />}
      {open === "list" && (
        <div className="space-y-2">
          <ul className="divide-y divide-line text-sm">
            {shown.map((p, i) => (
              <li key={i} className="flex items-start justify-between gap-4 py-2">
                <span className="min-w-0"><span className="block">{dayYear(p.on)}, {p.supplier}</span>{orders ? <Link href={`/purchase/${p.poId}`} className="font-mono text-xs font-semibold text-accent">{p.poNumber}</Link> : <Mono className="text-xs">{p.poNumber}</Mono>}</span>
                <span className="flex-none text-right"><Mono className="font-semibold">{rupees(p.price)}</Mono><span className="block text-xs text-ink-2">{num(p.qty)} {r.uom}</span></span>
              </li>
            ))}
          </ul>
          {n > 10 && <button type="button" onClick={() => setAll(!all)} className="min-h-9 cursor-pointer text-[13px] font-semibold text-accent">{all ? "Show fewer" : `Show all ${n}`}</button>}
        </div>
      )}
    </Card>
  );
}

export function ItemPlanPanel({ row: r, horizonDays, scrapPct, today, can, supplierId, qty, onSupplier, onQty, onClose, onOrder }: {
  row: MatRow; horizonDays: number; scrapPct: number; today: string; can: MatCan; supplierId: string | null; qty: string;
  onSupplier: (id: string) => void; onQty: (v: string) => void; onClose: () => void; onOrder: () => void;
}) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [allUsage, setAllUsage] = useState(false);
  const [allOrders, setAllOrders] = useState(false);

  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/v1/item-plan?item=${encodeURIComponent(r.itemId)}&horizon=${horizonDays}&scrap=${scrapPct}`, { signal: stop.signal });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        setPlan(body); setError(null);
      } catch (e) {
        if (!stop.signal.aborted) setError(e instanceof Error && e.message ? e.message : "Check your connection.");
      }
    })();
    return () => stop.abort();
  }, [r.itemId, horizonDays, scrapPct, attempt]);

  const made = r.category === "FG" || r.category === "REGRIND";
  const buying = r.list === "buy";
  const chosen = r.options.find((o) => o.id === supplierId);
  const by = orderByOf(r, chosen, today);
  const last = plan?.orders[0];
  const takes = (s: Plan["suppliers"][number]) => s.actualDays ?? s.leadTimeDays;
  const priced = plan?.suppliers.filter((s) => s.price !== null) ?? [];
  const cheapest = priced[0]?.id;
  const fastest = priced.length > 1 ? priced.reduce((a, b) => (takes(b) < takes(a) ? b : a)).id : undefined;
  const chosenPlan = plan?.suppliers.find((s) => s.id === supplierId);
  const arrives = chosen ? addDays(today, chosenPlan ? takes(chosenPlan) : chosen.leadTimeDays) : null;
  const usage = plan ? (allUsage ? plan.usage : plan.usage.slice(0, FEW)) : [];
  const older = plan?.orders.slice(1) ?? [];
  const use = (v: number) => num(roundUp(v, r.uom));
  const link = "text-[13px] font-semibold text-accent";

  return (
    <SidePanel narrow title={r.code} subtitle={r.name} onClose={onClose}>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle>How much we have</SectionTitle>
          {by && <Badge tone={by.late ? "danger" : "info"}>{by.late ? `Late, order was due ${shortDay(by.date)}` : by.date === today ? "Order today" : `Order by ${shortDay(by.date)}`}</Badge>}
        </div>
        <Sum r={r} />
        <p className="text-sm text-ink-2">{why(r)}</p>
        {r.pendingQc > 0 && <p className="text-sm text-ink-2">{num(r.pendingQc)} {r.uom} more is waiting for quality check and is not counted yet. {can.quality && <Link href="/quality?tab=inward" className={link}>Open quality check</Link>}</p>}
        {r.plannedDays > 0 && r.inProduction === 0 && <p className="text-sm text-ink-2">This part is planned on a machine, but its mould has no cycle time, so the output can&apos;t be counted.</p>}
        {r.rejected && <p className="rounded-[10px] bg-danger-bg px-3 py-2.5 text-sm text-danger-ink"><strong>Last request rejected{r.rejected.by ? ` by ${r.rejected.by}` : ""}:</strong> {r.rejected.reason}</p>}
        <div className="flex flex-wrap gap-4">
          {can.stock && <Link href={`/stock?q=${encodeURIComponent(r.code)}`} className={link}>See it in Stores</Link>}
          {can.planning && r.category === "FG" && <Link href="/planning" className={link}>Open machine plan</Link>}
        </div>
      </Card>

      {error ? (
        <Card className="flex flex-wrap items-center justify-between gap-3"><p role="alert" className="text-sm text-danger-ink">The rest of the details didn&apos;t load. {error}</p><button type="button" onClick={() => { setError(null); setAttempt((n) => n + 1); }} className={btnSecondaryCls}>Try again</button></Card>
      ) : !plan ? (
        <Card><p role="status" className="text-sm text-ink-3">Loading orders and suppliers…</p></Card>
      ) : (
        <>
          {!made && <PaidCard r={r} paid={plan.paid} today={today} orders={can.orders} />}
          <Card className="space-y-3">
            <SectionTitle>{r.category === "FG" ? "Customer orders" : "Where it is used"}</SectionTitle>
            {plan.usage.length === 0 ? <p className="text-sm text-ink-3">No customer order needs this in the next {days(horizonDays)}.</p> : (
              <>
                <ul className="divide-y divide-line text-sm">
                  {usage.map((u, i) => (
                    <li key={i} className="flex items-start justify-between gap-4 py-2">
                      <span className="min-w-0">
                        <span className="font-semibold">{u.customer}</span>
                        <span className="block text-xs text-ink-3">{u.customerPo ? <>PO <Mono>{u.customerPo}</Mono></> : "No PO number"}{u.partCodes.length === 1 ? <>, {num(u.parts)} of {u.partCodes[0]}</> : `, ${u.partCodes.length} different parts`}</span>
                      </span>
                      <span className="flex-none text-right">
                        <Mono className="font-semibold">{use(u.uses)} {r.uom}</Mono>
                        <span className={`block text-xs ${u.firstDue.slice(0, 10) < today ? "font-semibold text-danger" : "text-ink-3"}`}>{u.firstDue.slice(0, 10) < today ? "Late since" : "From"} {shortDay(u.firstDue)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-sm">
                  <span>{plan.usage.length} customer PO{plan.usage.length === 1 ? "" : "s"}, <strong>{use(plan.usesTotal)} {r.uom}</strong> in all</span>
                  {plan.usage.length > FEW && <button type="button" onClick={() => setAllUsage((v) => !v)} className={`${link} min-h-9 cursor-pointer`}>{allUsage ? "Show fewer" : `Show all ${plan.usage.length}`}</button>}
                </div>
                {!made && <p className="text-xs text-ink-3">This can differ from Need above. Finished parts already in stock don&apos;t have to be made again, and Need also covers parts made to refill stock.</p>}
              </>
            )}
          </Card>

          {!made && (
            <Card className="space-y-3">
              <SectionTitle>Last ordered</SectionTitle>
              {!last ? <p className="text-sm text-ink-3">Never ordered before.</p> : (
                <p className="text-sm"><strong>{shortDay(last.orderedAt)}</strong>, {num(last.qty)} {r.uom} from <strong>{last.supplier}</strong>. {last.days === null ? "Nothing received yet." : last.days === 0 ? "Came the same day." : `Came in ${days(last.days)}.`} {can.orders && <Link href={`/purchase/${last.poId}`} className={link}>{last.poNumber}</Link>}</p>
              )}
              {plan.coming.length > 0 && (
                <div className="space-y-1 border-t border-line pt-2">
                  <h3 className="text-[13px] font-semibold">Not here yet</h3>
                  <ul className="space-y-1 text-sm">
                    {plan.coming.map((p) => (
                      <li key={p.poId} className="flex flex-wrap items-center justify-between gap-2">
                        <span>{can.orders ? <Link href={`/purchase/${p.poId}`} className="font-mono font-semibold text-accent">{p.poNumber}</Link> : <Mono>{p.poNumber}</Mono>} <span className="text-ink-3">{p.supplier}</span></span>
                        {p.status === "PENDING_APPROVAL" ? <Badge tone="warn">Waiting for approval</Badge> : <span className="text-xs text-ink-2">{p.expected ? `Expected ${shortDay(p.expected)}` : "No date"}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {older.length > 0 && (
                <div className="space-y-1 border-t border-line pt-2">
                  <button type="button" aria-expanded={allOrders} onClick={() => setAllOrders((v) => !v)} className={`${link} min-h-9 cursor-pointer`}>{allOrders ? "Hide older orders" : `Show older orders (${older.length})`}</button>
                  {allOrders && (
                    <ul className="divide-y divide-line text-sm">
                      {older.slice(0, 20).map((p) => (
                        <li key={p.poId} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                          <span>{shortDay(p.orderedAt)}, {p.supplier}</span>
                          <span className="text-xs text-ink-2"><Mono>{num(p.qty)} {r.uom}</Mono>{p.days !== null && `, came in ${days(p.days)}`}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </Card>
          )}

          {!made && (
            <Card className="space-y-3">
              <SectionTitle>Who we buy from</SectionTitle>
              {plan.suppliers.length === 0 ? (
                <p className="text-sm text-ink-3">No supplier has a price for this item yet, so it can&apos;t be ordered. {can.masters && <Link href={`/masters?item=${r.itemId}`} className={link}>Add a supplier price</Link>}</p>
              ) : (
                <ul className="space-y-2">
                  {plan.suppliers.map((s) => {
                    const selectable = buying && r.options.some((o) => o.id === s.id);
                    const on = selectable && s.id === supplierId;
                    const body = (
                      <span className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4 gap-y-1">
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5 font-semibold">{s.name}{priced.length > 1 && s.id === cheapest && <Badge tone="ok">Cheapest</Badge>}{s.id === fastest && <Badge tone="info">Fastest</Badge>}</span>
                          <span className="block text-xs text-ink-3">{s.lastOrderedAt ? `Last bought ${shortDay(s.lastOrderedAt)}` : "Never bought from them"}</span>
                        </span>
                        <span className="text-right">
                          <Mono className="font-semibold">{s.price === null ? "No price now" : `${money(s.price)} / ${r.uom}`}</Mono>
                          <span className="block text-xs text-ink-2">{s.actualDays !== null ? `About ${days(s.actualDays)} (last ${s.deliveries === 1 ? "delivery" : `${s.deliveries} deliveries`})` : `${days(s.leadTimeDays)}, set by supplier`}</span>
                        </span>
                      </span>
                    );
                    const box = `flex items-start gap-3 rounded-[10px] border p-3 text-sm ${on ? "border-primary bg-primary-soft" : "border-line"}`;
                    return (
                      <li key={s.id}>
                        {selectable
                          ? <label className={`${box} cursor-pointer`}><input type="radio" name="panel-supplier" checked={on} onChange={() => onSupplier(s.id)} className="mt-0.5 size-5 flex-none accent-[var(--primary)]" />{body}</label>
                          : <div className={box}>{body}</div>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          )}
        </>
      )}

      {buying && chosen && (
        <div className="sticky -bottom-4 -mx-4 md:-bottom-6 -mb-4 flex flex-wrap items-end gap-3 border-t border-line bg-surface p-4 md:-mx-6 md:-mb-6 md:px-6">
          <label className="w-40 text-[13px] font-semibold">Quantity ({r.uom})
            <input type="number" min="0" step="any" value={qty} onChange={(e) => onQty(e.target.value)} className={`${inputCls} font-normal`} />
          </label>
          <span className="mr-auto pb-2 text-sm text-ink-2">{Number(qty) > 0 && <strong className="block text-ink">{money(Number(qty) * chosen.price)}</strong>}{arrives && `Arrives about ${shortDay(arrives)}`}</span>
          <button type="button" onClick={onOrder} disabled={!(Number(qty) > 0)} className={btnCls}>Create order</button>
        </div>
      )}
    </SidePanel>
  );
}
