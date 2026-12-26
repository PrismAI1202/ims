import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireView } from "@/server/auth/guard";
import { can, seesCosts } from "@/server/auth/permissions";
import { decidedPrices, waitingPrices } from "@/server/services/prices";
import { isoDay } from "@/lib/partner-stats";
import { Flash } from "@/components/flash";
import { DataTable, PageHeader, SectionTitle } from "@/components/ui";
import { day, dayYear } from "@/components/partners/format";
import { partyOf, PriceMove, PriceRequestCard, PriceStatus } from "@/components/partners/price-request";

export const instant = false;

/** Every price change in one place: what waits for the admin, and what was decided in the last 90 days. */
export default async function PriceChangesPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const user = await requireView("partners");
  const canDecide = can(user, "price.approve");
  if (!canDecide && !can(user, "price.buy") && !can(user, "price.sell")) redirect("/partners");
  const sides = [...(seesCosts(user) ? ["BUY" as const] : []), ...(can(user, "customers.view") ? ["SELL" as const] : [])]; // what we pay is not shown to the planner, nor what we charge without customers
  const [sp, waiting, decided] = await Promise.all([searchParams, waitingPrices(sides), decidedPrices(sides)]);

  return (
    <div className="space-y-5">
      <PageHeader title="Price changes" subtitle={canDecide ? "The old price stays in use until you approve the new one." : "The old price stays in use until the admin approves the new one."}>
        <Link href="/partners" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold"><ChevronLeft size={16} aria-hidden /> Customers &amp; suppliers</Link>
      </PageHeader>
      <Flash error={sp.error} ok={sp.ok} />
      <section className="space-y-3">
        <SectionTitle>Waiting for the admin <span className="text-sm font-normal text-ink-3">{waiting.length}</span></SectionTitle>
        {waiting.length === 0 && <p className="text-sm text-ink-3">Nothing is waiting. To ask for a new price, open {sides.map((s) => (s === "BUY" ? "an item on a supplier" : "a part on a customer")).join(" or ")}.</p>}
        <div className="grid items-start gap-3 xl:grid-cols-2">{waiting.map((r) => <PriceRequestCard key={r.id} r={r} back="/partners/prices" canDecide={canDecide} mine={r.requestedById === user.id} />)}</div>
      </section>
      <section className="space-y-2">
        <SectionTitle>Decided in the last 90 days</SectionTitle>
        {decided.length === 0 ? <p className="text-sm text-ink-3">Nothing decided yet.</p> : (
          <DataTable>
            <thead><tr><th>Item</th><th>Supplier or customer</th><th>Price</th><th>Starts</th><th>Reason</th><th>Decision</th></tr></thead>
            <tbody>
              {decided.map((r) => (
                <tr key={r.id}>
                  <td><span className="font-mono font-semibold">{r.item.code}</span><span className="block text-xs text-ink-3">{r.item.name}</span></td>
                  <td>{partyOf(r)}</td>
                  <td><PriceMove r={r} /></td>
                  <td className="whitespace-nowrap">{dayYear(isoDay(r.effectiveFrom))}</td>
                  <td className="md:max-w-64 [overflow-wrap:anywhere]">{r.reason}<span className="block text-xs text-ink-3">Asked by {r.requestedBy}</span></td>
                  <td><PriceStatus status={r.status} /><span className="block text-xs text-ink-3">{r.decidedBy}{r.decidedAt && `, ${day(r.decidedAt.toISOString())}`}</span>{r.decisionNote && <span className="block text-xs">{r.decisionNote}</span>}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </section>
    </div>
  );
}
