import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton, actionButton } from "@/components/action-button";
import { CrumbTail } from "@/components/breadcrumbs";
import { CoaRef } from "@/components/coa-ref";
import { Flash, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { ArrivalFields } from "@/components/receive/arrival-fields";
import { DockForm } from "@/components/receive/dock-form";
import { GrnForm } from "@/components/receive/grn-form";
import { LotList } from "@/components/receive/lot-list";
import { ReceiveFrame } from "@/components/receive/receive-frame";
import { DeliverySteps, Facts, type Step } from "@/components/receive/steps";
import { RemoveButton } from "@/components/setup/remove-button";
import { fieldLabel, SetupCard, SetupFoot, SetupHead } from "@/components/setup/setup";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { storedAnswers } from "@/lib/qc-checks";
import { reportHref } from "@/lib/quality-tabs";
import { packsText, resultOf, splitOf, standardIqc, type IqcDecision } from "@/lib/receive";
import { storeByKind, storeOfCategory } from "@/lib/stores";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { presetFor } from "@/server/services/qc-presets";
import { fileUrl, isFileRef } from "@/server/services/storage";
import { anotherLot, cancelDelivery, checkLot, generateGrn, notOnTruck, savePapers } from "../actions";

export const instant = false;

const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const when = (d: Date) => d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
const Waits = ({ children }: { children: React.ReactNode }) => <p className="rounded-[10px] bg-info-bg px-4 py-3 text-[15px] text-info-ink">{children}</p>;
const PICKED: Record<IqcDecision, string> = { APPROVED: "Accepted", DEVIATED: "Accepted on deviation", REJECTED: "Rejected" };

/** One delivery: its arrival, QA's check of every lot, and the GRN. QA and the store share it; each sees whose turn it is. */
export default async function Delivery({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ step?: string; item?: string; again?: string; error?: string; ok?: string }> }) {
  const user = await requireView("grn"), [{ id }, sp] = await Promise.all([params, searchParams]);
  const gate = await db.gateEntry.findUnique({
    where: { id }, include: { po: { include: { supplier: true, lines: { include: { item: true } } } }, grns: true, lines: { orderBy: { seq: "asc" }, include: { poLine: { include: { item: true } }, lot: { include: { inspections: { where: { stage: "IQC", reportNumber: { not: null } }, orderBy: { inspectedAt: "desc" }, take: 1 } } } } } },
  });
  if (!gate?.po) notFound();
  const { po } = gate, inspects = can(user, "qc.inspect"), receives = can(user, "grn.create"), isOpen = gate.status === "OPEN";
  const people = new Map((await db.user.findMany({ where: { id: { in: [gate.createdById, gate.closedById, ...gate.lines.map((l) => l.checkedById)].filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const lines = gate.lines.map((l) => {
    const counted = l.countedQty === null ? null : Number(l.countedQty), failed = Number(l.failedQty ?? 0), decision = l.decision as IqcDecision | null, item = l.poLine.item;
    const same = gate.lines.filter((x) => x.poLineId === l.poLineId);
    return { ...l, item, counted, failed, decision, ...splitOf({ counted: counted ?? 0, decision, failed }), result: resultOf({ decision, failed }), lotOf: same.length > 1 ? `Lot ${same.indexOf(l) + 1} of ${same.length}` : null, answers: storedAnswers(l.checks) };
  });
  const left = lines.filter((l) => !l.decision), done = lines.length > 0 && left.length === 0, grn = gate.grns[0], base = `/receive/${gate.id}`;
  const step: Step | null = !isOpen ? null : sp.step === "arrival" ? "arrival" : sp.step === "iqc" || sp.item || !done ? "iqc" : "grn";
  const signed = lines.flatMap((l) => (l.checkedAt ? [l.checkedAt] : [])).sort((a, b) => b.getTime() - a.getTime())[0], signers = [...new Set(lines.map((l) => people.get(l.checkedById ?? "")).filter(Boolean))].join(", ");
  const status = gate.status === "CANCELLED" ? <Badge tone="neutral">Cancelled</Badge> : gate.status === "DONE" ? <Badge tone={grn ? "ok" : "danger"}>{grn ? "Received" : "All rejected"}</Badge> : done ? <Badge tone="ok">IQC done</Badge> : <Badge tone="warn">At dock</Badge>;
  const facts: [string, React.ReactNode][] = [
    ["Vehicle", gate.vehicleNumber], ["Arrived", `${when(gate.arrivedAt)}${people.get(gate.createdById ?? "") ? `, ${people.get(gate.createdById ?? "")}` : ""}`],
    ["Invoice", gate.paperUrl && isFileRef(gate.paperUrl) ? <a href={fileUrl(gate.paperUrl)} target="_blank" rel="noreferrer" className="text-primary-ink underline">{gate.invoiceNumber}</a> : gate.invoiceNumber], ["Challan or ASN", gate.dcNumber], ["COA", <CoaRef key="coa" value={gate.coaUrl} />],
  ];

  // ── IQC: what is on the truck on the left, one lot at a time beside it.
  const iqc = async () => {
    const l = lines.find((x) => x.id === sp.item) ?? left[0] ?? lines[0];
    if (!l) return <Waits>Nothing is on this delivery.</Waits>;
    const form = inspects && (!l.decision || sp.again === "1");
    const preset = form ? await presetFor(l.item.id, "IQC") : null, hasCoa = !!(gate.coaUrl || l.coaUrl), pending = Math.max(0, r3(Number(l.poLine.qty) - Number(l.poLine.receivedQty)));
    return (
      <div className={cn("grid gap-4", lines.length > 1 && "lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start 2xl:grid-cols-[20rem_minmax(0,1fr)]")}>
        {lines.length > 1 && <LotList open={l.id} items={lines.map((x) => ({ id: x.id, href: `${base}?step=iqc&item=${x.id}`, code: x.item.code, sub: [x.lotOf, x.counted !== null ? `${nf(x.counted)} ${x.item.uom}` : x.dcQty !== null ? `${nf(Number(x.dcQty))} ${x.item.uom} on the challan` : null].filter(Boolean).join(" · ") || x.item.name, text: x.result.text, tone: x.result.tone }))} />}
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0"><h2 className="text-[19px] font-semibold">{l.item.code}{l.lotOf && <span className="font-normal text-ink-2"> · {l.lotOf}</span>}</h2>{l.item.name !== l.item.code && <p className="text-[15px] text-ink-2">{l.item.name}</p>}</div>
            <div className="flex flex-wrap gap-2">
              {inspects && <Form action={anotherLot}><input type="hidden" name="line" value={l.id} /><ActionButton type="submit" level="text">Add a lot</ActionButton></Form>}
              {!l.decision && lines.length > 1 && (inspects || receives) && <RemoveButton action={notOnTruck} fields={{ line: l.id, code: l.item.code }} label="Not on the truck" title={`Take ${l.item.code} off this delivery?`} text="The PO still waits for it." yes="Take it off" />}
            </div>
          </div>
          {form ? (
            <DockForm key={`${l.id}:${preset?.version ?? ""}:${l.checkedAt?.getTime() ?? ""}`} action={checkLot} last={left.filter((x) => x.id !== l.id).length === 0} line={{
              id: l.id, code: l.item.code, uom: l.item.uom, packSize: l.item.packSize === null ? null : Number(l.item.packSize), pending, dcQty: l.dcQty === null ? null : Number(l.dcQty),
              preset: preset && { id: preset.id, name: preset.name, version: preset.version, sampling: preset.sampling }, checks: preset?.checks ?? standardIqc(l.item.category), hasCoa, needsCoa: !hasCoa && (po.segment === "AUTOMOTIVE" || l.item.requiresCoa || !!preset?.needsCoa),
              was: { counted: l.counted, lotNo: l.supplierLotNo ?? "", make: l.make ?? "", packs: l.packs, remarks: l.remarks ?? "" },
            }} />
          ) : !l.decision ? <Waits>QA hasn&apos;t checked this yet.</Waits> : (
            <SetupCard title={PICKED[l.decision]} right={isOpen && inspects && <Link href={`${base}?step=iqc&item=${l.id}&again=1`} scroll={false} className={actionButton("soft")}>Check again</Link>}>
              <Facts items={[["Counted", `${nf(l.counted!)} ${l.item.uom}`], ["Accepted", `${nf(l.accepted)} ${l.item.uom}`], ["Rejected", `${nf(l.rejected)} ${l.item.uom}`], ["Supplier's lot", l.supplierLotNo], ["Packs", packsText(l.packs, l.counted!, l.item.uom)], ["Make", l.make], ["Checked by", l.checkedAt && `${people.get(l.checkedById ?? "") ?? "QA"}, ${when(l.checkedAt)}`], ["Remarks", l.remarks]]} />
              <ul className="mt-4 divide-y divide-line border-t border-line">
                {l.answers.map((c) => <li key={c.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-[15px]"><span>{c.label}{c.want && <span className="text-ink-2"> · {c.want}</span>}</span><span className="flex items-center gap-3">{c.photo && isFileRef(c.photo) && <a href={fileUrl(c.photo)} target="_blank" rel="noreferrer" className="font-semibold text-primary-ink underline">Photo</a>}{c.value && <b className="font-semibold">{c.value}</b>}<Badge tone={c.ok ? "ok" : "danger"}>{c.ok ? "OK" : "Not OK"}</Badge></span></li>)}
              </ul>
            </SetupCard>
          )}
        </div>
      </div>
    );
  };

  // ── GRN: what QA passed goes in, what failed goes back.
  const grnStep = () => {
    if (!receives) return <Waits>IQC is done{signers && `, signed off by ${signers}`}. The store raises the GRN.</Waits>;
    const after = [...Map.groupBy(lines, (l) => l.poLineId).values()].map(([l, ...more]) => { const d = r3(Number(l.poLine.qty) - Number(l.poLine.receivedQty) - [l, ...more].reduce((a, x) => a + x.accepted, 0)); return { code: l.item.code, uom: l.item.uom, left: Math.max(0, d), over: Math.max(0, -d) }; });
    const others = po.lines.filter((p) => !lines.some((l) => l.poLineId === p.id)).map((p) => ({ code: p.item.code, uom: p.item.uom, left: Math.max(0, r3(Number(p.qty) - Number(p.receivedQty))), over: 0 }));
    return (
      <GrnForm action={generateGrn} gateId={gate.id} receivedBy={user.name ?? "you"} vehicle={gate.vehicleNumber} poNumber={po.poNumber} after={[...after, ...others]}
        rows={lines.map((l) => ({
          id: l.id, code: l.item.code, name: l.item.name, uom: l.item.uom, accepted: l.accepted, rejected: l.rejected, lotNo: l.supplierLotNo ?? "", packs: l.rejected > 0 ? null : packsText(l.packs, l.counted ?? 0, l.item.uom), deviated: l.decision === "DEVIATED",
          why: l.remarks || l.answers.filter((c) => !c.ok).map((c) => c.label).join(", ") || "Failed IQC", store: storeByKind(storeOfCategory(l.item.category)).title,
        }))} />
    );
  };

  const arrival = () => (
    <div className="space-y-4">
      {inspects || receives ? (
        <Form action={savePapers} className="space-y-4">
          <input type="hidden" name="gate" value={gate.id} />
          <SetupCard title="Truck and papers"><ArrivalFields was={gate} hasPaper={!!gate.paperUrl} hasCoa={!!gate.coaUrl} coaNote={gate.coaUrl ? "one is on file" : "optional"} /></SetupCard>
          <SetupFoot><ActionButton type="submit" level="main">Save</ActionButton></SetupFoot>
        </Form>
      ) : <SetupCard title="Truck and papers"><Facts items={facts} /></SetupCard>}
      {(inspects || receives) && (
        <SetupCard title="Cancel this delivery" note="For a truck that was sent away, or entered by mistake. What QA checked on it is dropped, and the PO still waits for the goods.">
          <Form action={cancelDelivery} className="flex flex-wrap items-end gap-3"><input type="hidden" name="gate" value={gate.id} /><label className={cn(fieldLabel, "min-w-0 flex-[1_1_18rem]")}>Reason<input name="reason" required maxLength={200} className={cn(inputCls, "mt-0")} /></label><ActionButton type="submit" level="risk">Cancel the delivery</ActionButton></Form>
        </SetupCard>
      )}
    </div>
  );

  // ── Finished: what came in, what went back, and what the store does next.
  const finished = async () => {
    const lotIds = lines.flatMap((l) => (l.lotId ? [l.lotId] : []));
    const [returns, waiting] = await Promise.all([
      db.returnToVendor.findMany({ where: { lot: { OR: [{ id: { in: lotIds } }, { parentLotId: { in: lotIds } }] } }, include: { lot: { include: { item: true } } }, orderBy: { rtvNumber: "asc" } }),
      db.lot.findMany({ where: { id: { in: lotIds }, qcStatus: { in: ["APPROVED", "DEVIATED"] }, balances: { some: { qty: { gt: 0 }, location: { type: "STAGING" } } } }, include: { item: true } }),
    ]);
    const stores = can(user, "stock.transfer") && canView(user, "stock") ? [...Map.groupBy(waiting, (l) => storeByKind(storeOfCategory(l.item.category)))] : [];
    return (
      <div className="space-y-4">
        {stores.length > 0 && (
          <SetupCard title="Next: count, label and put away" note="The goods are in staging.">
            <div className="flex flex-wrap gap-2">{stores.map(([s, ls], i) => <Link key={s.key} href={`/stock?store=${s.key}&view=staging&label=${ls.map((l) => encodeURIComponent(l.lotNumber)).join(",")}`} className={actionButton(i === 0 ? "main" : "soft")}>{s.title}: {ls.length} lot{ls.length === 1 ? "" : "s"}</Link>)}</div>
          </SetupCard>
        )}
        <SetupCard title={grn ? grn.grnNumber : "What came"} note={gate.closedAt && `${when(gate.closedAt)}${people.get(gate.closedById ?? "") ? `, ${people.get(gate.closedById ?? "")}` : ""}`} right={canView(user, "orders") && <Link href={`/purchase/${po.id}`} className={actionButton("text")}>Open {po.poNumber}</Link>}>
          <ul className="divide-y divide-line">
            {lines.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0 flex-[1_1_16rem]"><span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">{l.item.code}<Badge tone={l.result.tone}>{l.result.text}</Badge></span><span className="block text-sm text-ink-2">{[l.accepted > 0 && l.lot?.lotNumber, `supplier's lot ${l.supplierLotNo}`, l.rejected === 0 && packsText(l.packs, l.counted ?? 0, l.item.uom)].filter(Boolean).join(" · ")}</span></span>
                <span className="text-[15px] tabular-nums"><b className="font-semibold">{nf(l.accepted)}</b> in{l.rejected > 0 && <span className="text-danger-ink">, {nf(l.rejected)} back</span>} {l.item.uom}</span>
                {l.lot?.inspections[0]?.reportNumber && <Link href={reportHref("IQC", l.lot.inspections[0].reportNumber)} className="text-[15px] font-semibold text-primary-ink underline">{l.lot.inspections[0].reportNumber}</Link>}
              </li>
            ))}
          </ul>
        </SetupCard>
        {returns.length > 0 && (
          <SetupCard title="Returned to the supplier">
            <ul className="divide-y divide-line">
              {returns.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0">
                  <span className="min-w-0 flex-[1_1_16rem]"><span className="block text-[15px] font-semibold">{r.lot.item.code} {nf(Number(r.qty))} {r.lot.item.uom}</span><span className="block text-sm text-ink-2">{r.reason}</span></span>
                  <Badge tone={r.sentAt ? "neutral" : "warn"}>{r.sentAt ? "Sent back" : "In the reject area"}</Badge>
                  {can(user, "rtv.manage") ? <Link href={`/rtv/${r.id}/debit-note`} className="text-[15px] font-semibold text-primary-ink underline">Debit note {r.debitNoteNumber}</Link> : <span className="text-[15px]">{r.debitNoteNumber}</span>}
                </li>
              ))}
            </ul>
          </SetupCard>
        )}
      </div>
    );
  };

  return (
    <ReceiveFrame user={user} open="deliveries">
      <CrumbTail items={[{ label: "Deliveries", href: "/receive", tab: true }, { label: gate.entryNumber }]} />
      <div className="space-y-4">
        <SetupHead back="/receive" backLabel="Back to deliveries" title={po.supplier.name} tag={status} sub={`${po.poNumber} · ${gate.entryNumber} · ${gate.vehicleNumber}`} />
        <Flash error={sp.error} ok={sp.ok} />
        {gate.status !== "CANCELLED" && lines.length > 0 && <DeliverySteps open={step} items={[
          { key: "arrival", label: "Arrival", note: when(gate.arrivedAt), done: true, href: isOpen ? `${base}?step=arrival` : undefined },
          { key: "iqc", label: "IQC · QA", note: done ? signed ? when(signed) : "Done" : `${lines.length - left.length} of ${lines.length} checked`, done, href: isOpen ? `${base}?step=iqc` : undefined },
          { key: "grn", label: "GRN · Store", note: grn?.grnNumber ?? (gate.status === "DONE" ? "Nothing accepted" : done ? "Ready" : "After IQC"), done: gate.status === "DONE", href: isOpen && done ? base : undefined },
        ]} />}
        {step !== "arrival" && <details className="rounded-[10px] border border-line bg-surface px-4 py-3"><summary className="min-h-6 cursor-pointer text-[15px] font-semibold">Arrival details</summary><div className="pt-3"><Facts items={facts} /></div></details>}
        {gate.status === "CANCELLED" ? <Waits>Cancelled{gate.closedAt && ` on ${when(gate.closedAt)}`}: {gate.cancelReason}</Waits>
          : gate.status === "DONE" ? await finished() : step === "arrival" ? arrival() : step === "iqc" ? await iqc() : grnStep()}
      </div>
    </ReceiveFrame>
  );
}
