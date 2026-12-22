import Link from "next/link";
import { num } from "@/components/partners/format";
import { PdirForm } from "@/components/quality/pdir-form";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, DataTable, headerBtnCls } from "@/components/ui";
import { buttonClass } from "@/components/ui/button";
import { qualityHref } from "@/lib/quality-tabs";
import { ago } from "@/server/services/home";
import { pdirQueue, type PdirRow } from "@/server/services/pdir";
import { checkLoad } from "../actions";

/** Loads waiting for QA's check before they go on the truck (PDIR), lot by lot, and what was decided this week. */
export async function PdirTab({ check, mayCheck }: { check?: string; mayCheck: boolean }) {
  const now = new Date(), { waiting, decided } = await pdirQueue(), here = qualityHref("pdir"), open = waiting.find((r) => r.id === check);
  const loads = new Map<string, PdirRow[]>();
  for (const r of waiting) loads.set(r.pdir.dispatch.id, [...(loads.get(r.pdir.dispatch.id) ?? []), r]);
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-ink-2">Dispatch has picked these boxes for a truck. Check a sample of each lot. Only lots you pass can be loaded; a lot that fails goes on hold.</p>
      {loads.size === 0 && <Card><p className="text-sm text-ink-2">No loads are waiting for a check.</p></Card>}
      {[...loads.values()].map((rows) => {
        const d = rows[0].pdir.dispatch;
        return (
          <section key={d.id} className="space-y-2">
            <h2 className="font-semibold">{d.dcNumber}, {d.customer.name}{d.vehicleNumber && <span className="font-normal text-ink-2">, truck {d.vehicleNumber}</span>}</h2>
            <DataTable>
              <thead><tr><th>Product</th><th>Lot</th><th className="text-right!">Parts</th><th>Sent to QA</th><th aria-label="Action" /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><span className="flex flex-col"><span className="font-semibold">{r.lot.item.name}</span><span className="text-xs text-ink-3">{r.lot.item.code}</span></span></td>
                    <td className="whitespace-nowrap">{r.lot.lotNumber}</td><td className="text-right font-semibold">{num(r.qty)}</td><td data-sort={r.createdAt.toISOString()}>{ago(r.createdAt, now)}</td>
                    <td>{mayCheck ? <Link href={`${here}&check=${r.id}`} scroll={false} aria-label={`Check ${r.lot.lotNumber}`} className={buttonClass({ size: "sm" })}>Check</Link> : <span className="text-sm text-ink-3">With QA</span>}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </section>
        );
      })}
      {decided.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Checked in the last 7 days</h2>
          <DataTable>
            <thead><tr><th>Load</th><th>Customer</th><th>Product</th><th>Lot</th><th>Result</th><th>When</th><th>Report</th></tr></thead>
            <tbody>
              {decided.map((r) => (
                <tr key={r.id}>
                  <td className="font-semibold">{r.pdir.dispatch.dcNumber}</td><td>{r.pdir.dispatch.customer.name}</td><td>{r.lot.item.name}</td><td className="whitespace-nowrap">{r.lot.lotNumber}</td>
                  <td><Badge tone={r.status === "PASSED" ? "ok" : "danger"}>{r.status === "PASSED" ? "Passed" : "Failed"}</Badge>{r.remarks && <span className="block text-xs text-ink-2">{r.remarks}</span>}</td>
                  <td data-sort={r.decidedAt!.toISOString()}>{ago(r.decidedAt!, now)}</td><td><Link target="_blank" href={`/dispatch/${r.pdir.dispatch.id}/pdir`} className={headerBtnCls}>Print</Link></td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </section>
      )}
      {open && (
        <SidePanel narrow title={`Check ${open.lot.lotNumber}`} subtitle={`${open.lot.item.name}, ${num(open.qty)} parts for ${open.pdir.dispatch.customer.name} on ${open.pdir.dispatch.dcNumber}`} closeHref={here}>
          <PdirForm key={open.id} id={open.id} qty={open.qty} action={checkLoad} />
        </SidePanel>
      )}
    </div>
  );
}
