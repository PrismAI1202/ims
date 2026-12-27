import Link from "next/link";
import { db } from "@/server/db";
import { RETURN_SOURCES, type StoreDef } from "@/lib/stores";
import { type ReturnFor } from "@/server/services/stores";
import { Form } from "@/components/form";
import { btnCls, inputCls } from "@/components/flash";
import { Mono } from "@/components/ui";
import { Combobox } from "@/components/ui/combobox";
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
