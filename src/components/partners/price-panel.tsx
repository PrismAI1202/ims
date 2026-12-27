import { Form } from "@/components/form";
import { btnCls, inputCls } from "@/components/flash";
import { SidePanel } from "@/components/side-panel";
import { Card, DataTable, SectionTitle } from "@/components/ui";
import { isoDay } from "@/lib/partner-stats";
import { rupees } from "@/lib/price-history";
import { askPrice } from "@/app/(app)/partners/actions";
import { db } from "@/server/db";
import { buyingHistory, priceLog, sellingHistory } from "@/server/services/prices";
import { dayYear } from "./format";
import { PriceChart, type ChartSeries } from "./price-chart";
import { Letter, PriceMove, PriceRequestCard, PriceStatus } from "./price-request";

/** One price over time: the graph, every change with its reason and who approved it, and asking for the next one. */
export async function PricePanel({ side, partner, itemId, userId, canAsk, canDecide, closeHref, here }: {
  side: "BUY" | "SELL"; partner: { id: string; name: string }; itemId: string; userId: string; canAsk: boolean; canDecide: boolean; closeHref: string; here: string;
}) {
  const item = await db.item.findUnique({ where: { id: itemId } });
  if (!item) return null;
  const today = isoDay(new Date()), buy = side === "BUY";
  let series: ChartSeries[], current: number | null, note = "", listed = true;
  if (buy) {
    const all = await buyingHistory(itemId), me = all.find((s) => s.id === partner.id);
    series = me ? [me, ...all.filter((s) => s !== me)] : []; // this supplier first, so it is the one drawn
    current = me?.current ?? null; listed = !!me;
  } else {
    const h = await sellingHistory(partner.id, itemId);
    series = [{ id: partner.id, name: partner.name, points: h.points }]; current = h.current;
    note = h.current === null ? "" : h.own ? `Their own price. The standard price is ${h.standard === null ? "not set" : rupees(h.standard)}.` : "The standard price, as they have no price of their own yet.";
  }
  const log = await priceLog({ side, itemId, supplierId: buy ? partner.id : null, customerId: buy ? null : partner.id });
  const waiting = log.filter((r) => r.status === "PENDING");
  const free = waiting.filter((r) => buy || r.customerId).length === 0;
  const stdFree = waiting.every((r) => r.customerId);

  return (
    <SidePanel narrow title={item.name} subtitle={`${item.code}, ${buy ? "bought from" : "sold to"} ${partner.name}`} closeHref={closeHref}>
      <Card className="space-y-3">
        <div>
          <p className="text-sm text-ink-3">{buy ? "They charge us" : "We charge them"}</p>
          <p className="font-mono text-[28px] font-semibold leading-9">{current === null ? "No price" : rupees(current)}{current !== null && <small className="ml-1 font-sans text-sm font-medium text-ink-3">per {item.uom}</small>}</p>
          {note && <p className="text-sm text-ink-3">{note}</p>}
        </div>
        <PriceChart series={series} today={today} unit={item.uom} />
      </Card>

      {waiting.map((r) => <PriceRequestCard key={r.id} r={r} back={here} canDecide={canDecide} mine={r.requestedById === userId} />)}

      {canAsk && listed && (free || (!buy && stdFree)) && (
        <Card>
          <details className="group">
            <summary className={`${btnCls} w-full cursor-pointer list-none group-open:hidden md:w-auto [&::-webkit-details-marker]:hidden`}>Change price</summary>
            <Form action={askPrice} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="side" value={side} /><input type="hidden" name="itemId" value={itemId} /><input type="hidden" name="back" value={here} />
              <input type="hidden" name={buy ? "supplierId" : "customerId"} value={partner.id} />
              <div className="sm:col-span-2"><SectionTitle>Ask for a new price</SectionTitle><p className="text-sm text-ink-3">{current === null ? "It is used once the admin approves it." : `${rupees(current)} stays in use until the admin approves the new one.`} Orders already raised keep their price.</p></div>
              {!buy && (
                <fieldset className="space-y-1 text-sm sm:col-span-2"><legend className="mb-1">Who is it for?</legend>
                  {free && <label className="flex min-h-11 items-center gap-2"><input type="radio" name="scope" value="own" defaultChecked className="size-5" /> Only {partner.name}</label>}
                  {stdFree && <label className="flex min-h-11 items-center gap-2"><input type="radio" name="scope" value="standard" defaultChecked={!free} className="size-5" /> The standard price, for every customer without their own price</label>}
                </fieldset>
              )}
              <label className="text-sm">New price (₹ per {item.uom})<input name="price" type="number" inputMode="decimal" step="any" min="0.0001" required className={inputCls} /></label>
              <label className="text-sm">Starts on<input name="effectiveFrom" type="date" required defaultValue={today} min={buy ? undefined : today} className={inputCls} /></label>
              <label className="text-sm sm:col-span-2">Reason<textarea name="reason" required minLength={5} maxLength={500} rows={2} placeholder={buy ? "Why the supplier changed it" : "Why we are changing it"} className={inputCls} /></label>
              <label className="text-sm sm:col-span-2">{buy ? "Supplier's letter or quotation" : "Letter or agreement"} (optional, PDF or photo)<input name="attachment" type="file" accept=".pdf,.png,.jpg,.jpeg" className={`${inputCls} py-2`} /></label>
              <div className="sm:col-span-2"><button className={btnCls}>Send to admin</button></div>
            </Form>
          </details>
        </Card>
      )}

      <section className="space-y-2">
        <SectionTitle>Every change</SectionTitle>
        <DataTable>
          <thead><tr><th>Starts</th><th>Price</th><th>Reason</th><th>Who</th><th>Status</th></tr></thead>
          <tbody>
            {log.filter((r) => r.status !== "PENDING").map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{dayYear(isoDay(r.effectiveFrom))}</td>
                <td><PriceMove r={r} />{!buy && !r.customerId && <span className="block text-xs text-ink-3">Standard price</span>}</td>
                <td className="md:max-w-64 [overflow-wrap:anywhere]">{r.reason}{r.decisionNote && <span className="block text-xs text-ink-3">Admin: {r.decisionNote}</span>}<Letter file={r.attachment} /></td>
                <td className="text-xs">{r.requestedBy ? <>Asked: {r.requestedBy}{r.decidedBy && <span className="block">Decided: {r.decidedBy}</span>}</> : <span className="text-ink-3">Set-up</span>}</td>
                <td><PriceStatus status={r.status} /></td>
              </tr>
            ))}
          </tbody>
        </DataTable>
        {!log.some((r) => r.status !== "PENDING") && <p className="text-sm text-ink-3">No changes recorded yet.</p>}
      </section>
    </SidePanel>
  );
}
