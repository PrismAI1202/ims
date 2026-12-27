import Link from "next/link";
import { CheckCircle2, Search } from "lucide-react";
import { requireView } from "@/server/auth/guard";
import { can, mayCloseOrders } from "@/server/auth/permissions";
import { poAmendments } from "@/server/services/customer-po";
import { needsPod, poChanges, podPos, type PodPo } from "@/server/services/pod";
import { FileField } from "@/components/file-field";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Amendment, OrderAfter } from "@/components/amendment";
import { CustomerPoAmendment } from "@/components/customer-po-amendments";
import { SeeAmendments } from "@/components/see-amendments";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, DataTable, Mono, PageHeader } from "@/components/ui";
import { fmtDay, fmtMoment, dayStart, plantDay } from "@/lib/plant-time";
import { matches, href } from "@/lib/url";
import { addProofAction, closeShortAction, removeProofAction, reopenShortAction } from "./actions";

export const instant = false;

const n = (x: number) => x.toLocaleString("en-IN");
const day = (iso: string | null) => (iso ? fmtDay(dayStart(iso)) : "—");
const CLOSED_SHOWN = 50;
const STATE = { sending: { tone: "info", label: "Partly sent" }, waiting: { tone: "warn", label: "Waiting for POD" }, closed: { tone: "ok", label: "Closed" } } as const;

/** Close order: the POs that wait for the customer's signed proof of delivery. Uploading the last one closes the PO (lib/pod.ts). */
export default async function CloseOrderPage({ searchParams }: { searchParams: Promise<{ po?: string; q?: string; show?: string; error?: string; ok?: string }> }) {
  const user = await requireView("orders");
  if (!mayCloseOrders(user)) return <div className="space-y-4"><PageHeader title="Close order" /><Card><p className="text-sm text-ink-2">The Planner and Dispatch add proof of delivery and close orders.</p></Card></div>;
  const sp = await searchParams, q = sp.q?.trim() || undefined, closedTab = sp.show === "closed", tab = closedTab ? "closed" : sp.show === "partly" ? "partly" : undefined;
  const all = (await podPos()).sort((a, b) => (a.lastSent ?? "").localeCompare(b.lastSent ?? "") || (a.poNumber ?? "").localeCompare(b.poNumber ?? ""));
  const waiting = all.filter(needsPod), partly = all.filter((p) => p.state === "sending"), closed = all.filter((p) => p.state === "closed").reverse();
  const found = (closedTab ? closed : tab === "partly" ? partly : waiting).filter((p) => !q || matches(q, p.poNumber, p.customer, ...p.deliveries.map((d) => d.dcNumber), ...p.proofs.map((x) => x.number)));
  const rows = closedTab ? found.slice(0, CLOSED_SHOWN) : found, open = all.find((p) => p.key === sp.po);
  const base = { q, show: tab };
  return (
    <div className="space-y-4">
      <PageHeader title="Close order" subtitle="Upload the proof of delivery (POD) the customer signed. A PO closes when all of it is sent and every delivery has its POD." />
      {!open && <Flash error={sp.error} ok={sp.ok} />}
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Orders shown" className="inline-flex rounded-xl border border-border bg-white p-0.5">
          {([["Waiting for POD", undefined, waiting.length], ["Partly sent", "partly", partly.length], ["Closed", "closed", closed.length]] as const).map(([label, show, count]) => (
            <Link key={label} href={href("/orders/close", { q, show })} scroll={false} aria-current={show === tab ? "true" : undefined}
              className={`flex min-h-10 items-center rounded-[10px] px-3 text-[13px] font-semibold ${show === tab ? "bg-ink text-white" : "text-ink-2 hover:bg-canvas"}`}>{label} {n(count)}</Link>
          ))}
        </nav>
        <form method="get" action="/orders/close" role="search" className="flex min-w-0 flex-1 basis-64 gap-1.5">
          {tab && <input type="hidden" name="show" value={tab} />}
          <label className="relative min-w-0 flex-1"><span className="sr-only">Search PO, customer or delivery challan</span>
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input type="search" name="q" defaultValue={q} placeholder="Search PO, customer or delivery challan…" autoComplete="off" className="min-h-11 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm" />
          </label>
          <button className={btnSecondaryCls}>Search</button>
        </form>
      </div>

      {rows.length === 0 ? <Card><p className="text-sm text-ink-3">{q ? "No order matches." : closedTab ? "No order is closed yet." : tab === "partly" ? "No order is partly sent." : "No delivery is waiting for its proof."}</p></Card> : (
        <DataTable>
          <thead><tr><th>Customer PO</th><th>Customer</th><th>Status</th><th>Deliveries without POD</th><th className="text-right!">Sent</th><th>Last sent</th><th></th></tr></thead>
          <tbody>
            {rows.map((p) => {
              const left = p.deliveries.filter((d) => !d.proved);
              return (
                <tr key={p.key}>
                  <td className="font-semibold"><Mono>{p.poNumber ?? "No PO number"}</Mono></td><td>{p.customer}</td><td><Badge tone={STATE[p.state].tone}>{STATE[p.state].label}</Badge>{p.short && <span className="block text-xs text-ink-3">{n(p.short.parts)} not sent</span>}</td>
                  <td>{left.length ? `${left.slice(0, 3).map((d) => d.dcNumber).join(", ")}${left.length > 3 ? ` and ${left.length - 3} more` : ""}` : p.state === "waiting" ? "No challan recorded" : "None"}</td>
                  <td className="whitespace-nowrap text-right" data-sort={p.sent}>{n(p.sent)} <span className="text-ink-3">of {n(p.qty)}</span></td><td className="whitespace-nowrap" data-sort={p.lastSent ?? ""}>{day(p.lastSent)}</td>
                  <td className="text-right"><Link href={href("/orders/close", { ...base, po: p.key })} scroll={false} aria-label={`${needsPod(p) ? "Upload POD" : "View"}, ${p.poNumber ?? p.customer}`} className={needsPod(p) ? btnCls : btnSecondaryCls}>{needsPod(p) ? "Upload POD" : "View"}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
      {closedTab && found.length > CLOSED_SHOWN && <p className="text-[13px] text-ink-3">The latest {CLOSED_SHOWN} of {n(found.length)}. Search to find an older one.</p>}
      {open && <PodPanel prices={can(user, "customers.view")} po={open} today={plantDay(new Date().getTime())} closeHref={href("/orders/close", base)} error={sp.error} ok={sp.ok} />}
      {sp.po && !open && <p role="status" className="text-sm text-ink-3">Nothing has been sent on that PO yet, so there is no delivery to prove.</p>}
    </div>
  );
}

async function PodPanel({ po, today, closeHref, error, ok, prices }: { po: PodPo; today: string; closeHref: string; error?: string; ok?: string; prices: boolean }) {
  const left = po.deliveries.filter((d) => !d.proved), [changes, amended] = await Promise.all([poChanges(po.key), poAmendments(po.key, prices)]);
  return (
    <SidePanel narrow title={po.poNumber ? `PO ${po.poNumber}` : "Order without a PO number"} subtitle={po.customer} closeHref={closeHref}>
      <Flash error={error} ok={ok} />
      <SeeAmendments title={po.poNumber ? `Amendments to PO ${po.poNumber}` : "Amendments to this order"} count={changes.length + amended.length}>
        {changes.map((c) => (
          <Amendment key={c.id} title={c.what === "closed" ? "Closed without sending the rest" : "Opened again"} by={c.by} at={fmtMoment(c.at)} reason={c.note}><OrderAfter lines={c.lines} dates={false} /></Amendment>
        ))}
        {amended.map((a) => <CustomerPoAmendment key={a.id} a={a} />)}
      </SeeAmendments>
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2"><p><b className="font-display text-2xl font-bold tabular-nums">{n(po.sent)}</b> <span className="text-ink-2">of {n(po.qty)} sent</span></p><Badge tone={STATE[po.state].tone}>{STATE[po.state].label}</Badge></div>
        {po.state === "sending" && <p className="text-[13px] text-ink-2">{n(po.qty - po.sent)} parts are still to be sent. You can add proof for what has gone; the PO closes after the rest is sent and proved.</p>}
        {po.short && (
          <div className="space-y-1 rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink">
            <p><b>Closed with a note, {n(po.short.parts)} parts not sent.</b> {po.short.note}</p>
            <p className="text-[13px]">{po.short.lines.map((l) => `${n(l.qty)} of ${l.code}`).join(", ")}. {day(po.short.on)}{po.short.by && `, by ${po.short.by}`}</p>
            <Form action={reopenShortAction}><input type="hidden" name="po" value={po.key} /><button className="min-h-10 cursor-pointer text-[13px] font-semibold underline">Open the order again</button></Form>
          </div>
        )}
        {po.deliveries.length > 0 && (
          <ul className="divide-y divide-line text-sm">
            {po.deliveries.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"><Mono className="font-semibold">{d.dcNumber}</Mono><span className="text-ink-3">{n(d.parts)} parts, left {day(d.at)}</span>
                <span className="ml-auto">{d.proved ? <span className="inline-flex items-center gap-1 font-semibold text-ok-ink"><CheckCircle2 size={15} aria-hidden /> POD in</span> : <Badge tone="warn">No POD</Badge>}</span></li>
            ))}
          </ul>
        )}
      </Card>

      {needsPod(po) && (
        <Card>
          <Form action={addProofAction} className="space-y-3">
            <input type="hidden" name="po" value={po.key} />
            <h3 className="font-semibold">Upload proof of delivery</h3>
            {left.length > 0 && (
              <fieldset className="space-y-1"><legend className="text-[13px] font-semibold">Deliveries it proves</legend>
                {left.map((d) => <label key={d.id} className="flex min-h-11 items-center gap-2.5 text-sm"><input type="checkbox" name="dispatchId" value={d.id} defaultChecked={left.length === 1} className="size-5 flex-none" /> <Mono className="font-semibold">{d.dcNumber}</Mono> <span className="text-ink-3">{n(d.parts)} parts, left {day(d.at)}</span></label>)}
              </fieldset>
            )}
            <div className="space-y-1"><p className="text-[13px] font-semibold">Signed copy (photo or PDF)</p><FileField name="file" label="Signed proof of delivery" /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[13px] font-semibold">Received by the customer on<input name="receivedOn" type="date" required max={today} defaultValue={today} className={inputCls} /></label>
              <label className="text-[13px] font-semibold">POD no. <span className="font-normal text-ink-3">(if it has one)</span><input name="number" maxLength={60} autoComplete="off" className={inputCls} /></label>
            </div>
            <label className="block text-[13px] font-semibold">Note <span className="font-normal text-ink-3">(optional)</span><input name="note" maxLength={300} placeholder="e.g. 2 boxes damaged" className={inputCls} /></label>
            <button className={btnCls}>{po.state === "waiting" && left.length <= 1 ? "Save POD and close order" : "Save POD"}</button>
          </Form>
        </Card>
      )}

      {po.state === "sending" && (
        <Card>
          <Form action={closeShortAction} className="space-y-3">
            <input type="hidden" name="po" value={po.key} />
            <h3 className="font-semibold">Close it without sending the rest</h3>
            <p className="text-[13px] text-ink-2">For when the customer accepts what they got. The other {n(po.qty - po.sent)} parts are no longer ordered, so they won&apos;t be planned. The deliveries still need their POD.</p>
            <label className="block text-[13px] font-semibold">Note<input name="note" required minLength={3} maxLength={300} placeholder="e.g. Customer accepted the short quantity, by email" className={inputCls} /></label>
            <button className={btnSecondaryCls}>Close with this note</button>
          </Form>
        </Card>
      )}

      {po.proofs.length > 0 && (
        <Card className="space-y-2">
          <h3 className="font-semibold">Proof on this order</h3>
          <ul className="divide-y divide-line text-sm">
            {po.proofs.map((p) => (
              <li key={p.id} className="space-y-1 py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><a href={p.url} target="_blank" rel="noreferrer" className="font-semibold text-accent hover:underline">{p.number ? `POD ${p.number}` : "Signed copy"}</a><span className="text-ink-3">received {day(p.receivedOn)}{p.dcNumbers.length > 0 && `, for ${p.dcNumbers.join(", ")}`}{p.by && `, added by ${p.by}`}</span></div>
                {p.note && <p className="text-ink-2">{p.note}</p>}
                <details><summary className="cursor-pointer text-[13px] font-semibold text-accent">Wrong file?</summary>
                  <Form action={removeProofAction} className="flex flex-wrap items-center gap-3 pt-2"><input type="hidden" name="po" value={po.key} /><input type="hidden" name="id" value={p.id} />
                    <span className="text-[13px] text-ink-2">The deliveries it proves need a new POD, and a closed order opens again.</span><button className={btnSecondaryCls}>Remove this proof</button></Form>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </SidePanel>
  );
}
