import Link from "next/link";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { DeliveryShare, OrderShare } from "@/lib/plan-orders";
import { fmtDate } from "@/lib/plant-time";
import { href } from "@/lib/url";
import type { PlanPoWeek } from "@/server/services/planning";

const n = (x: number) => Math.round(x).toLocaleString("en-IN");
type Share = DeliveryShare<PlanPoWeek>;

/** "Delivery 2 of 4": the customer's own schedule for this part on that PO. */
export const deliveryName = (w: PlanPoWeek) => (w.of > 1 ? `Delivery ${w.nth} of ${w.of}` : "One delivery");
/** "PO 4500012345", or the number alone when it already says PO. */
export const poName = ({ poNo }: { poNo: string | null }) => (!poNo ? "No PO number" : /^po\b/i.test(poNo) ? poNo : `PO ${poNo}`);

/** The customer POs and deliveries a job makes parts for, and what each still needs after it. `mine` names the job's own column. */
export function OrdersFor({ orders, spare, today, demandLink, mine = "This job", late }: {
  orders: OrderShare<PlanPoWeek>[]; spare: number; today: string; demandLink: boolean; mine?: string; late?: (due: string) => boolean;
}) {
  const shares = orders.flatMap((o) => o.shares);
  // the same columns for every delivery, so the figures line up; ones that are 0 everywhere are left out
  const cols: [string, (s: Share) => number, string?][] = [
    ["Ordered", (s) => s.delivery.ordered],
    ["Sent", (s) => s.delivery.sent],
    ["In stock", (s) => s.stock],
    ...(shares.some((s) => s.earlier > 0) ? [["Earlier jobs", (s: Share) => s.earlier] as [string, (s: Share) => number]] : []),
    [mine, (s) => s.mine, "font-semibold text-primary-ink"],
    ["Left to make", (s) => s.left, "font-semibold"],
  ];
  return (
    <div className="space-y-4 text-sm">
      {orders.map((o) => {
        const w = o.shares[0].delivery;
        return (
          <section key={o.poKey} className="space-y-2">
            <div>
              <h4 className="font-semibold">{demandLink && w.poNo ? <Link href={href("/demand", { q: w.poNo, state: "all" })} className="text-accent hover:underline">{poName(w)}</Link> : poName(w)}</h4>
              <p>{w.customer}</p>
              <p className="text-[13px] text-ink-3">{n(w.poOrdered)} of this part on the PO, {n(w.poSent)} sent</p>
            </div>
            <ul className="space-y-2">
              {o.shares.map((s) => (
                <li key={s.delivery.id} className="rounded-[10px] border border-line bg-surface p-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold">{deliveryName(s.delivery)}, due {fmtDate(s.delivery.due)}</span>
                    {s.delivery.due < today ? <Badge tone="danger">Overdue</Badge> : late?.(s.delivery.due) && <Badge tone="danger">Finishes late</Badge>}
                  </div>
                  <dl className="mt-1.5 grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-x-3 gap-y-1.5">
                    {cols.map(([name, of, cls]) => <div key={name}><dt className="text-[13px] text-ink-3">{name}</dt><dd className={cn("tabular-nums", cls)}>{n(of(s))}</dd></div>)}
                  </dl>
                </li>
              ))}
            </ul>
            <p className="text-ink-2">{o.left <= 0 ? "After this, nothing is left to make for this PO." : (
              <>After this, <b className="font-semibold">{n(o.left)} left to make</b> for the whole PO. {o.later <= 0 ? "None of it is planned yet." : o.unplanned <= 0 ? "All of it is on other jobs." : `${n(o.later)} on other jobs, ${n(o.unplanned)} not planned yet.`}</>
            )}</p>
          </section>
        );
      })}
      {spare > 0 && <p className="rounded-[10px] bg-surface-sunken p-2.5 text-ink-2">{orders.length ? `${n(spare)} more than the open orders need. They go to stock.` : `No open order needs these ${n(spare)}. They go to stock.`}</p>}
    </div>
  );
}
