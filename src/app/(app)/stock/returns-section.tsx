import Link from "next/link";
import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { RETURN_SOURCES, returnSourceLabel, type StoreDef } from "@/lib/stores";
import { href } from "@/lib/url";
import { storeHoldings, type ReturnFor } from "@/server/services/stores";
import { Form } from "@/components/form";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { CreateButton, CreatePanel, CreateProvider } from "@/components/new-panel";
import { Badge, Card, Eyebrow, Mono, ScrollArea } from "@/components/ui";
import { Combobox } from "@/components/ui/combobox";
import type { HomeUser } from "@/components/home/types";
import { receiveReturnAction } from "./actions";

const DAY = 86_400_000;
const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** The customer PO week or forecast a lot was made for. Opens in place, so the store sees it without access to Demand. */
export function ReturnForLink({ f, demandHref }: { f: ReturnFor; demandHref?: string }) {
  return (
    <details className="group relative inline-block">
      <summary className="cursor-pointer list-none text-xs font-semibold text-accent [&::-webkit-details-marker]:hidden">
        {f.type === "FORECAST" ? "Forecast" : "PO"} <Mono>{f.ref}</Mono> ▾
      </summary>
      <div className="absolute z-20 mt-1 w-64 space-y-1 rounded-lg border border-border bg-surface p-3 text-xs shadow-lg">
        <div className="font-semibold">{f.customer}</div>
        <div>{f.type === "FORECAST" ? "Forecast" : f.type === "SPOT" ? "Spot order" : "Firm order"} <Mono>{f.ref}</Mono></div>
        <div>Part <Mono>{f.part}</Mono> · due {f.due}</div>
        <div>{n(f.shipped)} of {n(f.qty)} pcs shipped</div>
        {demandHref && <Link href={demandHref} className="inline-block font-semibold text-accent">Open in Customer demand →</Link>}
      </div>
    </details>
  );
}

/**
 * Material coming back into a store: regrind from parts rejected at first QC, final QC, PDI or returned by a customer, and BOPs
 * taken out of them. Each regrind composition is its own item and each return its own lot, with why it came back (the QC report or
 * log), the PO or forecast it was made for and, from a customer, the POD.
 */
export async function ReturnsSection({ user, store, error, ok, open }: { user: HomeUser; store: StoreDef; error?: string; ok?: string; open?: boolean }) {
  const back = `/stock?store=${store.key}&view=returns`;
  const category = store.kind === "REGRIND" ? "REGRIND" : "BOP";
  const now = new Date().getTime();
  const [items, demand, holdings, staged] = await Promise.all([
    db.item.findMany({ where: { active: true, category }, orderBy: { code: "asc" } }),
    db.demandLine.findMany({
      where: { dueDate: { gte: new Date(now - 120 * DAY), lte: new Date(now + 90 * DAY) } }, orderBy: { dueDate: "desc" }, take: 600,
      include: { customer: { select: { name: true } }, customerPo: { select: { poNumber: true } }, fgItem: { select: { code: true } } },
    }),
    storeHoldings(store.kind),
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: "STAGING" }, lot: { returnSource: { not: null }, item: { category } } },
      include: { lot: { include: { item: true } } },
    }),
  ]);
  const canReceive = can(user, "stock.transfer");
  const demandHref = (f: ReturnFor) => (canView(user, "demand") ? href("/demand", { q: f.q }) : undefined);
  // Regrind: every lot, each with its source. RM store: only BOPs that came back.
  const rows = holdings.filter((i) => i.category === category).map((i) => ({ ...i, lots: store.kind === "REGRIND" ? i.lots : i.lots.filter((l) => l.returnSource) })).filter((i) => i.lots.length);

  return (
    <CreateProvider defaultOpen={open}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl text-sm text-ink-2">
            {store.kind === "REGRIND"
              ? "Regrind from rejected parts (first QC, final QC, PDI) and customer returns. Each composition is kept apart, and each lot carries why it came back and the PO or forecast it was made for."
              : "BOPs taken out of rejected or returned parts come back into the RM store here, with the QC report or log, the PO or forecast it was made for and, from a customer, the POD."}
          </p>
          {canReceive && <CreateButton label={store.kind === "REGRIND" ? "Receive regrind" : "Receive returned BOPs"} />}
        </div>
        <Flash error={error} ok={ok} />

        {canReceive && (
          <CreatePanel>
            <Card>
              <Form action={receiveReturnAction} className="grid gap-3 md:grid-cols-4">
                <input type="hidden" name="back" value={back} />
                <div className="md:col-span-2">
                  <Combobox name="itemId" label={store.kind === "REGRIND" ? "Regrind (composition)" : "BOP"} required placeholder="Choose the item" searchPlaceholder="Search code or name" emptyText="No such item"
                    options={items.map((i) => ({ value: i.id, label: `${i.code} · ${i.name}`, hint: i.polymerGrade ?? undefined }))} />
                </div>
                <label className="text-[13px]">Quantity<input name="qty" type="number" step="any" min="0" required className={inputCls} /></label>
                <label className="text-[13px]">Came back from
                  <select name="source" required className={inputCls}>{RETURN_SOURCES.filter((r) => r.key !== "RUNNER").map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
                </label>
                <label className="text-[13px] md:col-span-2">Why it came back<input name="reason" required minLength={3} maxLength={300} placeholder="e.g. short shot, flash, customer complaint" className={inputCls} /></label>
                <label className="text-[13px]">QC report / log no.<input name="reportRef" maxLength={120} placeholder="report no. or link" className={inputCls} /></label>
                <label className="text-[13px]">POD no. <span className="text-ink-3">(customer returns)</span><input name="podRef" maxLength={120} className={inputCls} /></label>
                <div className="md:col-span-4">
                  <Combobox name="returnForId" label="Made for (customer PO week or forecast)" required placeholder="Choose the PO or forecast" searchPlaceholder="Search PO, customer or part" emptyText="Nothing matches"
                    options={demand.map((d) => ({
                      value: d.id,
                      label: `${d.type === "FORECAST" ? "Forecast" : d.customerPo?.poNumber ?? d.customerRef ?? "Order"} · ${d.fgItem.code} · due ${d.dueDate.toISOString().slice(0, 10)}`,
                      hint: `${d.customer.name} · ${d.qty.toLocaleString("en-IN")} pcs · ${d.type.toLowerCase()}`,
                    }))} />
                </div>
                <div className="md:col-span-4"><button className={`${btnCls} w-full md:w-auto`}>Receive into staging</button></div>
              </Form>
            </Card>
          </CreatePanel>
        )}

        {staged.length > 0 && (
          <Card className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{staged.length} returned lot{staged.length === 1 ? "" : "s"} in staging, waiting to be counted and stored.</span>
            <Link href={`/stock?store=${store.key}&view=staging`} className="font-semibold text-accent">Count & store →</Link>
          </Card>
        )}

        <Eyebrow>{store.kind === "REGRIND" ? "REGRIND IN STORE" : "RETURNED BOPs IN STORE"} · {rows.reduce((a, r) => a + r.lots.length, 0)} lots</Eyebrow>
        {rows.length === 0 && <Card><p className="text-sm text-ink-3">Nothing returned is in store.</p></Card>}
        <ScrollArea label="Returned lots">
          <div className="space-y-3">
            {rows.map((it) => (
              <Card key={it.itemId} className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span><Mono className="font-semibold">{it.code}</Mono> <span className="text-sm text-ink-2">{it.name}</span></span>
                  <Mono className="text-sm">{n(it.lots.reduce((a, l) => a + l.qty, 0))} {it.uom}</Mono>
                </div>
                <ul className="divide-y divide-line text-[13px]">
                  {[...it.lots].reverse().slice(0, 20).map((l) => (
                    <li key={l.lotId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                      <span className="flex flex-wrap items-center gap-2">
                        <Mono className="font-semibold">{l.lotNumber}</Mono>
                        <Badge tone={l.returnSource === "CUSTOMER" ? "danger" : l.returnSource ? "warn" : "neutral"}>{returnSourceLabel(l.returnSource)}</Badge>
                        <span className="text-ink-2">{l.returnReason ?? "—"}</span>
                      </span>
                      <span className="flex flex-wrap items-center gap-3 text-xs text-ink-3">
                        {l.reportRef && <span>Report <Mono className="text-ink">{l.reportRef}</Mono></span>}
                        {l.podRef && <span>POD <Mono className="text-ink">{l.podRef}</Mono></span>}
                        {l.returnFor ? <ReturnForLink f={l.returnFor} demandHref={demandHref(l.returnFor)} /> : <span>No PO linked</span>}
                        <span>{l.bins.join(", ")} · <Mono className="text-ink">{n(l.qty)}</Mono> {it.uom}</span>
                      </span>
                    </li>
                  ))}
                  {it.lots.length > 20 && <li className="py-2 text-xs text-ink-3">Newest 20 shown · {it.lots.length - 20} older lots, oldest from {it.lots[0].receivedAt.toISOString().slice(0, 10)}</li>}
                </ul>
              </Card>
            ))}
          </div>
        </ScrollArea>
      </div>
    </CreateProvider>
  );
}
