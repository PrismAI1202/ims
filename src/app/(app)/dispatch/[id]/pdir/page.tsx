import { PrintButton } from "@/components/print-button";
import { CrumbTail } from "@/components/breadcrumbs";
import { notFound } from "next/navigation";
import { requireAnyPermission } from "@/server/auth/guard";
import { company } from "@/lib/company";
import { PDIR_CHECKS, readChecks } from "@/lib/pdir";
import { fmtDate } from "@/lib/plant-time";
import { poName } from "@/server/services/fg-view";
import { pdirReport } from "@/server/services/pdir";

export const instant = false;

/** The printable pre-dispatch inspection report of a load. QA and dispatch can open it. */
export default async function PdirPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAnyPermission("dispatch.manage", "pdi.release");
  const r = await pdirReport((await params).id);
  if (!r) notFound();
  const d = r.dispatch, waiting = r.lots.filter((l) => l.status === "PENDING").length;
  const day = (x: Date) => fmtDate(x.toISOString().slice(0, 10));
  return (
    <div className="max-w-4xl space-y-5 rounded-lg border bg-white p-6 text-sm text-black print:border-0 print:p-0">
      <CrumbTail items={[{ label: "Dispatches", href: "/orders?kind=dispatch" }, { label: d.dcNumber, href: `/dispatch/${d.id}` }, { label: "Inspection report" }]} />
      <div className="flex justify-end print:hidden"><PrintButton>Print report</PrintButton></div>
      <div className="flex flex-wrap justify-between gap-4 border-b pb-3">
        <div><div className="text-lg font-bold">{company.name}</div><div className="text-slate-600">{company.address || "Address not set"}</div></div>
        <div className="sm:text-right">
          <h1 className="text-lg font-bold">Pre-dispatch inspection report</h1>
          <div>No: <b>{r.number}</b></div><div>Delivery challan: <b>{d.dcNumber}</b></div><div>Date: {day(r.createdAt)}</div>
          {waiting > 0 && <div className="font-semibold text-red-700">Draft: {waiting} lot{waiting === 1 ? "" : "s"} still to check</div>}
        </div>
      </div>
      <div><div className="text-xs text-slate-600">Customer</div><div className="font-semibold">{d.customer.name}</div><div>{d.customer.address}</div>{d.vehicleNumber && <div>Vehicle: {d.vehicleNumber}</div>}</div>
      {r.lots.map((l) => {
        const c = readChecks(l.checks), pos = [...new Set(l.lot.boxes.flatMap((b) => (b.demandLine ? [poName(b.demandLine)] : [])))];
        return (
          <section key={l.id} className="break-inside-avoid space-y-2 border-t pt-4">
            <div className="flex flex-wrap justify-between gap-2">
              <h2 className="font-semibold">{l.lot.item.name} ({l.lot.item.code})</h2>
              <b className={l.status === "PASSED" ? "text-green-800" : l.status === "FAILED" ? "text-red-700" : ""}>{l.status === "PASSED" ? "Passed" : l.status === "FAILED" ? "Failed" : "Not checked yet"}</b>
            </div>
            <div>Lot {l.lot.lotNumber}, {l.qty.toLocaleString("en-IN")} parts{l.sampleQty !== null && `, ${l.sampleQty.toLocaleString("en-IN")} checked`}{pos.length > 0 && `. Customer PO ${pos.join(", ")}`}</div>
            {l.status !== "PENDING" && (
              <>
                <table className="w-full">
                  <thead className="border-y text-left"><tr><th className="py-1">Check</th><th className="py-1 text-right">Result</th></tr></thead>
                  <tbody>{PDIR_CHECKS.map((k) => <tr key={k.key} className="border-b"><td className="py-1">{k.ask}</td><td className="py-1 text-right font-semibold">{c.answers[k.key] ? "OK" : "Not OK"}</td></tr>)}</tbody>
                </table>
                <div>Sizes measured: {c.sizes}</div>{l.remarks && <div>Remarks: {l.remarks}</div>}
                <div>Checked by {(l.decidedById && r.checkedBy.get(l.decidedById)) ?? "QA"} on {day(l.decidedAt!)}</div>
              </>
            )}
          </section>
        );
      })}
      <div className="grid grid-cols-2 gap-8 pt-10 text-xs text-slate-600"><div className="border-t pt-1">QA signature</div><div className="border-t pt-1">Customer signature and stamp</div></div>
    </div>
  );
}
