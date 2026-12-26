import Link from "next/link";
import { db } from "@/server/db";
import { canView } from "@/server/auth/permissions";
import { RETURN_SOURCES, returnSourceLabel, type StoreDef } from "@/lib/stores";
import { href } from "@/lib/url";
import { storeHoldings, type ReturnFor } from "@/server/services/stores";
import { Form } from "@/components/form";
import { btnCls, inputCls } from "@/components/flash";
import { Badge, DataTable, Mono, ScrollArea } from "@/components/ui";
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
 * log), the PO or forecast it was made for and, from a customer, the POD. It lands in staging, to be weighed, labelled and binned.
 */
export async function ReceiveReturnForm({ store, back }: { store: StoreDef; back: string }) {
  const category = store.kind === "REGRIND" ? "REGRIND" : "BOP";
  const now = new Date().getTime();
  const [items, demand] = await Promise.all([
    db.item.findMany({ where: { active: true, category }, orderBy: { code: "asc" } }),
    db.demandLine.findMany({
      where: { dueDate: { gte: new Date(now - 120 * DAY), lte: new Date(now + 90 * DAY) } }, orderBy: { dueDate: "desc" }, take: 600,
      include: { customer: { select: { name: true } }, customerPo: { select: { poNumber: true } }, fgItem: { select: { code: true } } },
    }),
  ]);
  return (
    <Form action={receiveReturnAction} className="grid gap-3 md:grid-cols-2">
      <input type="hidden" name="back" value={back} />
      <div className="md:col-span-2">
        <Combobox name="itemId" label={store.kind === "REGRIND" ? "Regrind (composition)" : "BOP"} required placeholder="Choose the item" searchPlaceholder="Search code or name" emptyText="No such item"
          options={items.map((i) => ({ value: i.id, label: `${i.code} · ${i.name}`, hint: i.polymerGrade ?? undefined }))} />
      </div>
      <label className="text-[13px] font-semibold">Quantity<input name="qty" type="number" step="any" min="0" required className={inputCls} /></label>
      <label className="text-[13px] font-semibold">Came back from
        <select name="source" required className={inputCls}>{RETURN_SOURCES.filter((r) => r.key !== "RUNNER").map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
      </label>
      <label className="text-[13px] font-semibold md:col-span-2">Why it came back<input name="reason" required minLength={3} maxLength={300} placeholder="e.g. short shot, flash, customer complaint" className={inputCls} /></label>
      <label className="text-[13px] font-semibold">QC report / log no.<input name="reportRef" maxLength={120} placeholder="report no. or link" className={inputCls} /></label>
      <label className="text-[13px] font-semibold">POD no. <span className="font-normal text-ink-3">(customer returns)</span><input name="podRef" maxLength={120} className={inputCls} /></label>
      <div className="md:col-span-2">
        <Combobox name="returnForId" label="Made for (customer PO week or forecast)" required placeholder="Choose the PO or forecast" searchPlaceholder="Search PO, customer or part" emptyText="Nothing matches"
          options={demand.map((d) => ({
            value: d.id,
            label: `${d.type === "FORECAST" ? "Forecast" : d.customerPo?.poNumber ?? d.customerRef ?? "Order"} · ${d.fgItem.code} · due ${d.dueDate.toISOString().slice(0, 10)}`,
            hint: `${d.customer.name} · ${d.qty.toLocaleString("en-IN")} pcs · ${d.type.toLowerCase()}`,
          }))} />
      </div>
      <div className="flex justify-end md:col-span-2"><button className={btnCls}>Receive into staging</button></div>
    </Form>
  );
}

/** Regrind in store, lot by lot: what it is, why it came back, what it was made for, whether QA approved it, and where it is. */
export async function RegrindLots({ user, store, search }: { user: HomeUser; store: StoreDef; search?: string }) {
  const holdings = (await storeHoldings(store.kind)).filter((i) => i.category === "REGRIND");
  const demandHref = (f: ReturnFor) => (canView(user, "demand") ? href("/demand", { q: f.q }) : undefined);
  const rows = holdings.flatMap((it) => it.lots.map((l) => ({ it, l })))
    .filter(({ it, l }) => !search || `${it.code} ${it.name} ${l.lotNumber} ${l.returnReason ?? ""}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.l.receivedAt.getTime() - a.l.receivedAt.getTime());
  const SHOWN = 200; // newest first; a search finds older ones
  const shown = rows.slice(0, SHOWN);
  const qcTone = (s: string) => (s === "APPROVED" ? "ok" : s === "DEVIATED" ? "warn" : s === "REJECTED" ? "danger" : "info");
  return (
    <ScrollArea label="Regrind lots">
      <DataTable>
        <thead><tr><th data-sort-default="desc">Lot</th><th>Composition</th><th className="text-right">Qty</th><th>Linked</th><th>Approval</th><th>Bin</th><th></th></tr></thead>
        <tbody>
          {shown.map(({ it, l }) => (
            <tr key={l.lotId}>
              <td data-label="Lot"><Mono className="font-semibold">{l.lotNumber}</Mono><span className="block text-xs text-ink-3">{l.returnSource ? `${returnSourceLabel(l.returnSource)} · ` : ""}{l.receivedAt.toISOString().slice(0, 10)}</span></td>
              <td data-label="Composition"><b>{it.code}</b><span className="block max-w-56 truncate text-xs text-ink-3">{l.returnReason ?? it.name}</span></td>
              <td data-label="Qty" className="text-right font-mono">{n(l.qty)} {it.uom}</td>
              <td data-label="Linked">{l.returnFor ? <ReturnForLink f={l.returnFor} demandHref={demandHref(l.returnFor)} /> : <span className="text-xs text-ink-3">—</span>}</td>
              <td data-label="Approval"><Badge tone={qcTone(l.qc)}>{l.qc === "APPROVED" ? "Approved" : l.qc === "DEVIATED" ? "Deviation" : l.qc === "REJECTED" ? "Rejected" : "With QA"}</Badge></td>
              <td data-label="Bin"><Link href={`/stock?store=${store.key}&view=bins&bin=${encodeURIComponent(l.bins[0] ?? "")}`} className="font-mono text-[13px] font-semibold text-accent">{l.bins.join(", ") || "—"}</Link></td>
              <td data-label="">{l.reportRef ? <span className="text-xs">QA report <Mono>{l.reportRef}</Mono></span> : null}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-sm text-ink-3">{search ? "Nothing matches." : "No regrind in store."}</td></tr>}
        </tbody>
      </DataTable>
      {rows.length > SHOWN && <p className="px-1 py-2 text-xs text-ink-3">Newest {SHOWN} of {rows.length} lots shown. Search for a lot, composition or reason to find older ones.</p>}
    </ScrollArea>
  );
}
