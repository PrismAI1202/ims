import { Explain } from "@/components/info-tip";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import type { OrderShare } from "@/lib/plan-orders";
import { fmtDate } from "@/lib/plant-time";
import { href } from "@/lib/url";
import type { PlanPoWeek } from "@/server/services/planning";

const n = (x: number) => Math.round(x).toLocaleString("en-IN");

/** "Delivery 2 of 4": the customer's own schedule for this part on that PO. */
export const deliveryName = (w: PlanPoWeek) => (w.of > 1 ? `Delivery ${w.nth} of ${w.of}` : "One delivery");
/** "PO 4500012345", or the number alone when it already says PO. */
export const poName = ({ poNo }: { poNo: string | null }) => (!poNo ? "No PO number" : /^po\b/i.test(poNo) ? poNo : `PO ${poNo}`);

const th = "px-2 py-1.5 text-right font-medium first:pl-3 last:pr-3", td = "px-2 py-2 text-right tabular-nums first:pl-3 last:pr-3";
const wide = "hidden @min-[30rem]:table-cell", tight = "@min-[30rem]:hidden";

/**
 * The customer POs and deliveries a job makes parts for, as one table: ordered = sent + in stock + earlier jobs + this job + left to make.
 * Where there is little room (the list beside the plan) sent, stock and earlier jobs are one column, Covered. `mine` names the job's column.
 */
export function OrdersFor({ orders, spare, today, demandLink, mine = "This job", late, forStock = false }: {
  orders: OrderShare<PlanPoWeek>[]; spare: number; today: string; demandLink: boolean; mine?: string; late?: (due: string) => boolean; forStock?: boolean;
}) {
  const earlier = orders.some((o) => o.shares.some((s) => s.earlier > 0));
  return (
    <div className="@container space-y-3 text-sm">
      {orders.map((o) => {
        const w = o.shares[0].delivery;
        return (
          <section key={o.poKey} className="overflow-hidden rounded-[10px] border border-line bg-surface">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2">
              <h4 className="font-semibold">{demandLink && w.poNo ? <Link href={href("/demand", { q: w.poNo, state: "all" })} className="text-accent hover:underline">{poName(w)}</Link> : poName(w)} <span className="font-normal text-ink-2">{w.customer}</span></h4>
              <span className="text-[13px] text-ink-3">{n(w.poSent)} of {n(w.poOrdered)} sent</span>
            </div>
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full text-[13px]">
                <caption className="sr-only">Deliveries of {poName(w)} this job is for</caption>
                <thead className="bg-surface-sunken text-ink-3">
                  <tr>
                    <th scope="col" className={cn(th, "text-left")}>Due <Explain word="Due" /></th><th scope="col" className={th}>Ordered <Explain word="Ordered" /></th>
                    <th scope="col" className={cn(th, tight)}>Covered <Explain word="Covered" /></th>
                    <th scope="col" className={cn(th, wide)}>Sent <Explain word="Sent" /></th><th scope="col" className={cn(th, wide)}>In stock <Explain word="In stock" /></th>{earlier && <th scope="col" className={cn(th, wide)}>Earlier jobs <Explain word="Earlier jobs" /></th>}
                    <th scope="col" className={cn(th, "text-primary-ink")}>{mine}</th><th scope="col" className={th}>Left <Explain word="Left" /></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {o.shares.map((s) => {
                    const over = s.delivery.due < today, behind = !over && late?.(s.delivery.due);
                    return (
                      <tr key={s.delivery.id}>
                        <th scope="row" className={cn(td, "whitespace-nowrap text-left font-semibold")}>{fmtDate(s.delivery.due)}
                          <span className={cn("block font-normal", over || behind ? "text-danger-ink" : "text-ink-3")}>{over ? "Overdue" : behind ? "Finishes late" : w.of > 1 ? `${s.delivery.nth} of ${s.delivery.of}` : ""}</span>
                        </th>
                        <td className={td}>{n(s.delivery.ordered)}</td>
                        <td className={cn(td, tight)}>{n(s.delivery.sent + s.stock + s.earlier)}</td>
                        <td className={cn(td, wide)}>{n(s.delivery.sent)}</td><td className={cn(td, wide)}>{n(s.stock)}</td>{earlier && <td className={cn(td, wide)}>{n(s.earlier)}</td>}
                        <td className={cn(td, "font-semibold text-primary-ink")}>{n(s.mine)}</td><td className={cn(td, "font-semibold")}>{n(s.left)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line px-3 py-2 text-[13px] text-ink-2">{o.left <= 0 ? "Nothing is left to make for this PO after this." : (
              <><b className="font-semibold">{n(o.left)} left to make</b> for the whole PO after this. {o.later <= 0 ? "None of it is planned yet." : o.unplanned <= 0 ? "All of it is on other jobs." : `${n(o.later)} on other jobs, ${n(o.unplanned)} not planned.`}</>
            )}</p>
          </section>
        );
      })}
      {forStock ? <p className="rounded-[10px] bg-surface-sunken p-2.5 text-ink-2">Made for stock. The open orders for this part still need their own job.</p>
        : spare > 0 && <p className="rounded-[10px] bg-surface-sunken p-2.5 text-ink-2">{orders.length ? `${n(spare)} more than the open orders need. They go to stock.` : `No open order needs these ${n(spare)}. They go to stock.`}</p>}
    </div>
  );
}

/** What a job is for, as the planner picks it: a delivery's id, `ALL` (the orders due first) or `STOCK`. */
export const ALL = "all", STOCK = "stock";
export const pickedFor = (value: string, first: string | null = null) => ({ demandLineId: value === STOCK ? null : value === ALL ? first : value, forStock: value === STOCK });
/** One delivery in a list of choices. */
export const deliveryOption = (w: PlanPoWeek, left: number, verb: string) => `${poName(w)}, ${w.customer}, due ${fmtDate(w.due)}, ${n(left)} ${verb}`;
