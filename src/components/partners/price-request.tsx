import { Paperclip } from "lucide-react";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Badge, Card } from "@/components/ui";
import { changePct, pctText, rupees } from "@/lib/price-history";
import { isoDay } from "@/lib/partner-stats";
import { requestContext, type PriceRequest } from "@/server/services/prices";
import { fileUrl, isFileRef } from "@/server/services/storage";
import { approvePrice, rejectPrice, withdraw } from "@/app/(app)/partners/actions";
import { PriceChart } from "./price-chart";
import { day, dayYear } from "./format";

export const partyOf = (r: PriceRequest) => (r.side === "BUY" ? r.supplier?.name ?? "" : r.customer?.name ?? "All customers on the standard price");
const DONE = { PENDING: ["warn", "Waiting for admin"], APPROVED: ["ok", "Approved"], REJECTED: ["danger", "Rejected"], WITHDRAWN: ["neutral", "Withdrawn"] } as const;
export const PriceStatus = ({ status }: { status: PriceRequest["status"] }) => <Badge tone={DONE[status][0]}>{DONE[status][1]}</Badge>;

/** Old price, new price and the change. Dearer is bad news when buying and good news when selling, so only the sign is shown, in words. */
export function PriceMove({ r, big = false }: { r: Pick<PriceRequest, "oldPrice" | "newPrice">; big?: boolean }) {
  const old = r.oldPrice === null ? null : Number(r.oldPrice), now = Number(r.newPrice), pct = changePct(old, now);
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 tabular-nums">
      {old !== null && <><span className="font-mono text-ink-3">{rupees(old)}</span><span className="text-ink-3">to</span></>}
      <b className={`font-mono ${big ? "text-xl" : ""}`}>{rupees(now)}</b>
      {pct !== null && <span className="text-sm font-semibold text-ink-2">{pctText(pct)}</span>}
    </span>
  );
}

export const Letter = ({ file }: { file: string | null }) => isFileRef(file)
  ? <a href={fileUrl(file)} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-primary-ink"><Paperclip size={14} aria-hidden /> Open the letter</a> : null;

/** One price change waiting for a decision, with what the admin needs to decide it. */
export async function PriceRequestCard({ r, back, canDecide, mine }: { r: PriceRequest; back: string; canDecide: boolean; mine: boolean }) {
  const ctx = canDecide ? await requestContext(r) : null;
  const today = isoDay(new Date()), starts = isoDay(r.effectiveFrom);
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0"><p className="font-semibold">{r.item.name}</p><p className="text-sm text-ink-3"><span className="font-mono">{r.item.code}</span>, {r.side === "BUY" ? "bought from" : "sold to"} {partyOf(r)}</p></div>
        <div className="sm:text-right"><PriceMove r={r} big /><p className="text-xs text-ink-3">{r.side === "BUY" && r.oldPrice === null && "First price from them, "}per {r.item.uom}, from {dayYear(starts)}</p></div>
      </div>
      <div className={ctx?.points.length ? "grid gap-4 md:grid-cols-2" : ""}>
        <div className="space-y-2 text-sm">
          <p className="[overflow-wrap:anywhere]"><span className="text-ink-3">Reason: </span>{r.reason}</p>
          <p className="text-ink-3">Asked by {r.requestedBy ?? "someone"} on {day(r.createdAt.toISOString())}</p>
          <Letter file={r.attachment} />
          {ctx && ctx.others.length > 0 && (
            <ul className="space-y-0.5" aria-label="Compare with">
              {ctx.others.slice(0, 4).map((o) => <li key={o.name} className="flex justify-between gap-3 border-t border-line pt-1"><span className="truncate text-ink-3">{o.name}</span><b className="font-mono">{rupees(o.price)}</b></li>)}
            </ul>
          )}
        </div>
        {ctx && ctx.points.length > 0 && <PriceChart mini today={today} series={[{ id: "p", name: partyOf(r), points: ctx.points }]} />}
      </div>
      {canDecide ? (
        <div className="flex flex-wrap items-start gap-2 border-t border-line pt-3">
          <Form action={approvePrice}>
            <input type="hidden" name="id" value={r.id} /><input type="hidden" name="back" value={back} />
            <button className={btnCls} aria-label={`Approve ${rupees(Number(r.newPrice))} for ${r.item.code}`}>Approve</button>
          </Form>
          <details className="min-w-0 flex-1 basis-60">
            <summary className={`${btnSecondaryCls} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`} aria-label={`Reject the price for ${r.item.code}`}>Reject…</summary>
            <Form action={rejectPrice} className="mt-2 space-y-2">
              <input type="hidden" name="id" value={r.id} /><input type="hidden" name="back" value={back} />
              <label className="block text-sm">Why is it rejected?<textarea name="note" required maxLength={500} rows={2} className={inputCls} /></label>
              <button className={btnSecondaryCls}>Reject price change</button>
            </Form>
          </details>
        </div>
      ) : mine && (
        <Form action={withdraw}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="back" value={back} /><button className={btnSecondaryCls}>Withdraw request</button></Form>
      )}
    </Card>
  );
}
