import Link from "next/link";
import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { waitingPrices } from "@/server/services/prices";
import { PriceRequestCard } from "@/components/partners/price-request";
import { Badge, Card, Mono, SectionTitle } from "@/components/ui";
import type { HomeProps } from "./types";

const SHOWN = 3;

/** What waits for this person's decision: price changes first (decided right here), then stock counts. */
export async function Approvals({ user }: HomeProps) {
  const prices = canView(user, "partners") && can(user, "price.approve"), counts = canView(user, "stock") && can(user, "stock.adjust");
  if (!prices && !counts) return null;
  const [asked, waiting] = await Promise.all([
    prices ? waitingPrices(can(user, "customers.view") ? ["BUY", "SELL"] : ["BUY"]) : [],
    counts ? db.stockCount.findMany({ where: { status: "SUBMITTED" }, orderBy: { submittedAt: "asc" }, take: 5, include: { location: true, lines: true } }) : [],
  ]);
  const diffs = (c: (typeof waiting)[number]) => c.lines.filter((l) => Math.abs(Number(l.countedQty) - Number(l.systemQty)) > 1e-9).length;
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <SectionTitle>Approvals</SectionTitle>
        {prices && <Link href="/partners/prices" className="text-[13px] font-semibold text-accent">All price changes{asked.length > SHOWN ? ` (${asked.length})` : ""}</Link>}
      </div>
      {asked.slice(0, SHOWN).map((r) => <PriceRequestCard key={r.id} r={r} back="/dashboard" canDecide mine={false} />)}
      {waiting.length > 0 && (
        <Card className="p-0">
          <ul className="divide-y divide-line">
            {waiting.map((c) => (
              <li key={c.id}>
                <Link href="/stock?view=bins" className="flex min-h-12 items-center justify-between gap-2 px-3 text-sm">
                  <span>Stock count <Mono className="font-semibold">{c.countNumber}</Mono> <span className="text-ink-3">in bin {c.location.code}</span></span>
                  <Badge tone={diffs(c) ? "warn" : "ok"}>{diffs(c) ? `${diffs(c)} ${diffs(c) === 1 ? "difference" : "differences"}` : "No differences"}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {asked.length === 0 && waiting.length === 0 && <Card><p className="text-sm text-ink-3">No price changes or stock counts are waiting for a decision.</p></Card>}
    </section>
  );
}
