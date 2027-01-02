import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionButton } from "@/components/action-button";
import { Flash, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { ArrivalFields } from "@/components/receive/arrival-fields";
import { PoPicker } from "@/components/receive/po-picker";
import { ReceiveFrame } from "@/components/receive/receive-frame";
import { SetupCard, SetupFoot, SetupHead } from "@/components/setup/setup";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { requireView } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { arrive } from "../actions";

export const instant = false;

const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** Step 1 of a delivery: the truck is here. Which PO, its papers, and which items are on it. */
export default async function NewDelivery({ searchParams }: { searchParams: Promise<{ po?: string; another?: string; error?: string; ok?: string }> }) {
  const user = await requireView("grn"), { po: poId, another, error, ok } = await searchParams;
  if (!can(user, "grn.create") && !can(user, "qc.inspect")) redirect("/receive");
  const pos = await db.purchaseOrder.findMany({ where: { status: { in: ["APPROVED", "PARTIAL"] } }, orderBy: { createdAt: "desc" }, include: { supplier: true, lines: { include: { item: true }, orderBy: { item: { code: "asc" } } }, gateEntries: { where: { status: "OPEN" } } } });
  const po = pos.find((p) => p.id === poId), here = po?.gateEntries[0];
  const open = (l: { qty: unknown; receivedQty: unknown }) => Math.max(0, Math.round((Number(l.qty) - Number(l.receivedQty)) * 1000) / 1000);
  return (
    <ReceiveFrame user={user} open="deliveries">
      <div className="space-y-4">
        <SetupHead back="/receive" backLabel="Back to deliveries" title="Record arrival" sub="The truck is at the dock. QA checks the goods next, and the GRN comes after that." />
        <Flash error={error} ok={ok} />
        <SetupCard n={1} title="Which order">
          <div className="grid grid-cols-1 items-end gap-x-6 gap-y-3 lg:grid-cols-2">
            <PoPicker picked={po?.id} options={pos.map((p) => ({ value: p.id, label: `${p.poNumber} · ${p.supplier.name}`, hint: p.lines.filter((l) => open(l) > 0).map((l) => l.item.code).slice(0, 6).join(", ") }))} />
            {po?.segment === "AUTOMOTIVE" && <p className="flex min-h-11 items-center"><Badge tone="info">Automotive</Badge></p>}
          </div>
          {poId && !po && <p className="mt-3 rounded-[10px] bg-warn-bg px-4 py-2.5 text-[15px] text-warn-ink">That PO isn&apos;t open for receiving. Choose another.</p>}
        </SetupCard>
        {po && here && !another && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-warn-bg px-4 py-3 text-[15px] text-warn-ink">
            <p>{here.vehicleNumber} is already at the dock for this PO, as {here.entryNumber}.</p>
            <span className="flex flex-wrap gap-4 font-semibold underline"><Link href={`/receive/${here.id}`}>Open that delivery</Link><Link href={`/receive/new?po=${po.id}&another=1`}>Another truck came</Link></span>
          </div>
        )}
        {po && (!here || another) && (
          <Form key={po.id} action={arrive} className="space-y-4">
            <input type="hidden" name="poId" value={po.id} />
            <SetupCard n={2} title="Truck and papers"><ArrivalFields coaNote={po.segment === "AUTOMOTIVE" || po.lines.some((l) => l.item.requiresCoa) ? "QA needs it to accept" : "optional"} /></SetupCard>
            <SetupCard n={3} title="What is on the truck" note="Untick what didn't come. Write the challan's quantity if it gives one; QA counts the goods.">
              <ul className="divide-y divide-line">
                {po.lines.map((l) => {
                  const left = open(l), got = Number(l.receivedQty);
                  return (
                    <li key={l.id} className="grid grid-cols-1 items-center gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_12rem]">
                      <label className="flex min-w-0 cursor-pointer items-start gap-3"><input type="checkbox" name="line" value={l.id} defaultChecked={left > 0} className="mt-0.5 size-6 flex-none accent-[var(--color-primary)]" />
                        <span className="min-w-0"><span className="block text-[15px] font-semibold">{l.item.code}</span>{l.item.name !== l.item.code && <span className="block truncate text-sm text-ink-2">{l.item.name}</span>}<span className="block text-sm text-ink-2">{left > 0 ? <><b className="font-semibold text-ink">{nf(left)} {l.item.uom}</b> still to come{got > 0 && ` of ${nf(Number(l.qty))}`}</> : `All ${nf(Number(l.qty))} ${l.item.uom} received`}</span></span></label>
                      <label className="flex flex-col gap-1 text-sm text-ink-2">On the challan ({l.item.uom})<input name={`dc_${l.id}`} type="number" inputMode="decimal" min="0" step={l.item.uom === "NOS" ? 1 : "any"} className={cn(inputCls, "mt-0")} /></label>
                    </li>
                  );
                })}
              </ul>
            </SetupCard>
            <SetupFoot told={<span className="text-ink-2">Nothing goes into stock yet.</span>}><ActionButton type="submit" level="main">Save arrival</ActionButton></SetupFoot>
          </Form>
        )}
      </div>
    </ReceiveFrame>
  );
}
