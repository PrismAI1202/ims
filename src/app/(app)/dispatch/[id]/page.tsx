import { CrumbTail } from "@/components/breadcrumbs";
import { LoadByCamera } from "@/components/load-by-camera";
import { Form } from "@/components/form";
import Link from "next/link";
import { DownloadLink } from "@/components/download-link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { canView } from "@/server/auth/permissions";
import { requireViewWith, requirePermission, runAction } from "@/server/auth/guard";
import { DomainError } from "@/server/services/inventory";
import { cancelDispatch, completeDispatch, dispatchProgress, scanBox, unscanBox, updateTransport } from "@/server/services/dispatch";
import { boxesToLoad, loadCheck, requestPdir } from "@/server/services/pdir";
import { fileUrl } from "@/server/services/storage";
import { pushAfter } from "@/server/push";
import { qualityHref } from "@/lib/quality-tabs";
import { DispatchCheck } from "@/components/dispatch-check";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { Badge, Card, DataTable, Eyebrow, Mono, PageHeader, ProgressBar } from "@/components/ui";
import { nameOf } from "@/server/names";
import { boxRanges } from "@/lib/pick-boxes";
import { statusWord } from "@/lib/status-words";

export const instant = false;

async function scan(formData: FormData) {
  "use server";
  await requirePermission("dispatch.manage");
  const id = String(formData.get("dispatchId"));
  let msg = "";
  return runAction(`/dispatch/${id}`, () => msg, async () => {
    // A refused scan puts the cursor back in the box, so the next label isn't scanned into nothing.
    const r = await scanBox({ dispatchId: id, scan: String(formData.get("scan") || "") }).catch((e) => { throw e instanceof DomainError ? new DomainError(e.message, ["scan"]) : e; });
    msg = `Loaded ${r.boxCode} (${r.qty.toLocaleString()}). ${r.scannedForLine.toLocaleString()} of ${r.ordered.toLocaleString()} for this part.`;
  });
}

async function sendToQa(formData: FormData) {
  "use server";
  const user = await requirePermission("dispatch.manage");
  const id = String(formData.get("dispatchId"));
  let msg = "";
  return runAction(`/dispatch/${id}`, () => msg, async () => {
    const r = await requestPdir({ dispatchId: id, scan: String(formData.get("scan") || ""), userId: user.id }), n = `${r.lots.length} lot${r.lots.length === 1 ? "" : "s"}`;
    msg = `${n} sent to QA.${r.short.length ? ` No boxes are ready yet for ${r.short.map((s) => `${s.qty.toLocaleString("en-IN")} of ${s.code}`).join(", ")}.` : " Lay the boxes out for the check."}`;
    pushAfter({ view: "quality", perm: "pdi.release", exceptUserId: user.id }, { title: "Load to check", body: `${r.dcNumber} for ${r.customer}: ${n} to check before loading.`, url: qualityHref("pdir"), tag: "pdir" });
  });
}

async function remove(formData: FormData) {
  "use server";
  await requirePermission("dispatch.manage");
  const id = String(formData.get("dispatchId"));
  return runAction(`/dispatch/${id}`, `Box ${String(formData.get("boxCode"))} taken off the load.`, async () => {
    await unscanBox({ dispatchId: id, boxCode: String(formData.get("boxCode")) });
  });
}

async function complete(formData: FormData) {
  "use server";
  const user = await requirePermission("dispatch.manage");
  const id = String(formData.get("dispatchId"));
  const crateItemId = String(formData.get("crateItemId") || "");
  const crateQty = Number(formData.get("crateQty") || 0);
  const what = await nameOf.dispatch(id);
  return runAction(`/dispatch/${id}`, `${what} dispatched. Its stock has been deducted.`, async () => {
    if (!formData.get("noVehicle") && !(await db.dispatch.findUnique({ where: { id }, select: { vehicleNumber: true } }))?.vehicleNumber) throw new DomainError("This load has no vehicle number. Save it under Transport, or tick that it goes without one.", ["noVehicle"]);
    await completeDispatch({ dispatchId: id, crates: crateItemId && crateQty > 0 ? [{ itemId: crateItemId, qty: crateQty }] : [], userId: user.id });
  });
}

async function saveTransport(formData: FormData) {
  "use server";
  await requirePermission("dispatch.manage");
  const id = String(formData.get("dispatchId"));
  return runAction(`/dispatch/${id}`, `Transport saved: ${[formData.get("vehicleNumber"), formData.get("driverName")].map((v) => String(v || "").trim()).filter(Boolean).join(", ") || "no vehicle or driver"}.`, async () => {
    await updateTransport(id, { vehicleNumber: String(formData.get("vehicleNumber") || ""), driverName: String(formData.get("driverName") || "") });
  });
}

async function cancel(formData: FormData) {
  "use server";
  await requirePermission("dispatch.manage");
  const id = String(formData.get("dispatchId"));
  const what = await nameOf.dispatch(id);
  return runAction(`/dispatch/${id}`, `${what} cancelled. Its boxes are free again.`, async () => { await cancelDispatch(id); });
}

export default async function DispatchDetail({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }) {
  const user = await requireViewWith("orders", "dispatch.manage");
  const [{ id }, { error, ok }] = await Promise.all([params, searchParams]);
  const d = await db.dispatch.findUnique({ where: { id }, include: { customer: true, proofs: { where: { removedAt: null } } } });
  if (!d) notFound();
  const [progress, check, crates] = await Promise.all([
    dispatchProgress(id), d.pdirRequired ? loadCheck(id) : null, db.item.findMany({ where: { category: "RETURNABLE", active: true }, orderBy: { code: "asc" } }),
  ]);
  const loading = d.status === "LOADING", canLoad = !check || check.lots.some((l) => l.status === "PASSED");

  const toLoad = loading && canLoad && !progress.complete ? await boxesToLoad(id) : null;

  const totalOrdered = progress.lines.reduce((a, l) => a + l.ordered, 0);
  const totalScanned = progress.lines.reduce((a, l) => a + Math.min(l.scanned, l.ordered), 0);
  const tone = d.status === "DISPATCHED" ? "ok" : d.status === "CANCELLED" ? "danger" : "warn";

  return (
    <div className="space-y-4">
      <CrumbTail items={[{ label: "Dispatches", href: "/orders?kind=dispatch" }, { label: d.dcNumber }]} />
      <PageHeader eyebrow={d.customer.name} title={d.dcNumber}
        subtitle={d.vehicleNumber || d.driverName ? [d.vehicleNumber && `Vehicle ${d.vehicleNumber}`, d.driverName && `Driver ${d.driverName}`].filter(Boolean).join(" · ") : undefined} right={<Badge tone={tone}>{statusWord(d.status)}</Badge>}>
      </PageHeader>
      <Flash error={error} ok={ok} />

      <Card className="space-y-2.5">
        <div className="flex items-baseline justify-between"><span className="font-display text-base font-bold">Pick-list scan</span><Mono className="text-[15px]">{totalScanned.toLocaleString()} / {totalOrdered.toLocaleString()}</Mono></div>
        <ProgressBar value={totalScanned} max={totalOrdered} color={totalScanned >= totalOrdered ? "#1E7A46" : "#1D4ED8"} />
        <div className="grid gap-2.5 pt-1 md:grid-cols-2">
          {progress.lines.map((l) => (
            <div key={l.itemId} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-sm"><span><strong>{l.code}</strong> <span className="text-ink-3">{l.name}</span></span>
                <span className={`text-xs font-semibold ${l.scanned === l.ordered ? "text-ok" : l.scanned > l.ordered ? "text-danger" : "text-warn-ink"}`}>
                  {l.scanned === l.ordered ? "Complete" : l.scanned > l.ordered ? "Over" : `${(l.ordered - l.scanned).toLocaleString()} to go`}</span></div>
              <ProgressBar value={Math.min(l.scanned, l.ordered)} max={l.ordered} color={l.scanned === l.ordered ? "#1E7A46" : "#1D4ED8"} />
              <div className="text-[11px] text-ink-3"><Mono>{l.scanned.toLocaleString()}</Mono> of <Mono>{l.ordered.toLocaleString()}</Mono></div>
            </div>
          ))}
        </div>
      </Card>

      {check && d.status !== "CANCELLED" && <DispatchCheck id={d.id} check={check} loading={loading} action={sendToQa} />}

      {loading && !canLoad && <Card><p className="text-sm text-ink-2">Boxes can be loaded once QA has passed their lot.</p></Card>}
      {loading && canLoad && (
        <Card>
          <Form action={scan} className="flex items-end gap-3">
            <input type="hidden" name="dispatchId" value={d.id} />
            <label className="flex-1 text-[13px] font-semibold">Scan box label
              <input name="scan" data-rescan autoFocus required autoComplete="off" autoCapitalize="characters" spellCheck={false} className={inputCls} />
            </label>
            <LoadByCamera dispatchId={d.id} />
            <button className={btnCls}>Load box</button>
          </Form>
          {canView(user, "scan") && <p className="mt-2 text-xs text-ink-3">No signal at the dock? <Link href="/scan/dispatch" className="font-semibold text-accent">Load with the offline scanner</Link>: scans are kept on the phone and sent when it reconnects.</p>}
          {!check && <Form action={sendToQa}><input type="hidden" name="dispatchId" value={d.id} /><button className="mt-1 min-h-11 cursor-pointer text-sm font-semibold text-accent">Ask QA to check this load first</button></Form>}
        </Card>
      )}

      {toLoad && (toLoad.rows.length > 0 || toLoad.short.length > 0) && (
        <Card className="space-y-2.5">
          <div><h2 className="font-display text-base font-bold">Boxes to fetch</h2><p className="text-[13px] text-ink-3">The oldest boxes that make up what is still to load. Any other box of the part works too.</p></div>
          {toLoad.rows.length > 0 && (
            <DataTable>
              <thead><tr><th>Bin</th><th>Part</th><th>Boxes</th><th>Lot</th><th className="text-right!">Parts</th></tr></thead>
              <tbody>
                {toLoad.rows.map((r) => (
                  <tr key={`${r.bin}|${r.code}|${r.lotNumber}`}>
                    <td className="whitespace-nowrap font-semibold"><Mono>{r.bin}</Mono></td><td>{r.code}</td>
                    <td data-sort={r.boxes.length}><b className="font-semibold">{r.boxes.length} box{r.boxes.length === 1 ? "" : "es"}</b><span className="block text-xs text-ink-3">{boxRanges(r.boxes).join(", ")}</span></td>
                    <td><Mono className="text-xs">{r.lotNumber}</Mono></td><td className="text-right"><Mono>{r.qty.toLocaleString("en-IN")}</Mono></td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          {toLoad.short.length > 0 && <p className="text-sm text-warn-ink">No boxes that fit for {toLoad.short.map((s) => `${s.qty.toLocaleString("en-IN")} of ${s.code}`).join(", ")}. Pack {toLoad.short.length === 1 ? "it" : "them"}{check ? " or get QA to pass the lot" : ""} first.</p>}
        </Card>
      )}

      <Eyebrow>BOXES ON THIS LOAD · {progress.boxes.length}</Eyebrow>
      <DataTable>
        <thead><tr><th>Box</th><th>Part</th><th>Batch</th><th className="text-right!">Qty</th><th></th></tr></thead>
        <tbody>
          {progress.boxes.map((b) => (
            <tr key={b.boxCode}>
              <td className="font-semibold"><Mono className="text-xs">{b.boxCode}</Mono></td><td>{b.itemCode}</td><td><Mono className="text-xs">{b.batchCode ?? "—"}</Mono></td>
              <td className="text-right"><Mono>{b.qty.toLocaleString()}</Mono></td>
              <td>{loading && (
                <Form action={remove}><input type="hidden" name="dispatchId" value={d.id} /><input type="hidden" name="boxCode" value={b.boxCode} /><button className="cursor-pointer text-xs font-semibold text-danger">Remove</button></Form>
              )}</td>
            </tr>
          ))}
          {progress.boxes.length === 0 && <tr><td className="text-ink-3" colSpan={5}>No boxes scanned yet.</td></tr>}
        </tbody>
      </DataTable>

      {d.status !== "CANCELLED" && (
        <Card className="space-y-3">
          <Eyebrow>TRANSPORT</Eyebrow>
          <Form action={saveTransport} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <input type="hidden" name="dispatchId" value={d.id} />
            <label className="text-[13px]">Vehicle no.<input name="vehicleNumber" defaultValue={d.vehicleNumber ?? ""} autoCapitalize="characters" placeholder="e.g. MH12AB1234" className={inputCls} /></label>
            <label className="text-[13px]">Driver<input name="driverName" defaultValue={d.driverName ?? ""} className={inputCls} /></label>
            <button className={btnSecondaryCls}>Save</button>
          </Form>
          <p className="text-xs text-ink-3">Printed on the challan and needed for the e-way bill. Add it before the goods leave.</p>
        </Card>
      )}

      {loading && (
        <div className="space-y-3">
          <Card>
            <Form action={complete} className="space-y-3">
              <input type="hidden" name="dispatchId" value={d.id} />
              <span className="font-display text-base font-bold">Complete dispatch</span>
              <p className="text-sm text-ink-2">Stock is deducted only when you complete. Add the returnable crates going out with this load, if any.</p>
              <div className="grid gap-3 md:grid-cols-3">
                <label className="text-[13px] md:col-span-2">Crates / trolleys / pallets
                  <select name="crateItemId" className={inputCls}><option value="">None</option>{crates.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select>
                </label>
                <label className="text-[13px]">Quantity<input name="crateQty" type="number" min="0" step="1" className={inputCls} /></label>
              </div>
              {!d.vehicleNumber && (
                <div className="space-y-1 rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink">
                  <p><strong>No vehicle number yet.</strong> The challan prints without it, and the e-way bill needs it. Save it under Transport above.</p>
                  <label className="flex min-h-11 items-center gap-2.5 font-semibold"><input type="checkbox" name="noVehicle" value="1" required className="size-5 flex-none" /> Send this load without a vehicle number</label>
                </div>
              )}
              <button className={`${btnCls} w-full disabled:cursor-not-allowed disabled:opacity-50 md:w-auto`} disabled={!progress.complete}>{progress.complete ? "Complete & dispatch" : "Scan the full pick list first"}</button>
            </Form>
          </Card>
          <Form action={cancel}><input type="hidden" name="dispatchId" value={d.id} /><button className="min-h-10 cursor-pointer text-sm font-semibold text-danger">Cancel this dispatch</button></Form>
        </div>
      )}

      {d.status !== "CANCELLED" && (
        <Card className="space-y-2">
          <Eyebrow>DOCUMENTS</Eyebrow>
          <div className="flex flex-wrap gap-2">
            <Link className={btnSecondaryCls} target="_blank" href={`/dispatch/${d.id}/dc`}>Delivery challan &amp; packing list</Link>
            <DownloadLink href={`/api/v1/dispatch/${d.id}/eway`}>Download e-way bill data (JSON)</DownloadLink>
            {d.proofs.map((p) => <a key={p.id} className={btnSecondaryCls} target="_blank" rel="noreferrer" href={fileUrl(p.fileRef)}>Proof of delivery{p.number ? ` ${p.number}` : ""}</a>)}
            {d.status === "DISPATCHED" && d.proofs.length === 0 && <Link className={btnSecondaryCls} href={`/orders/close?q=${encodeURIComponent(d.dcNumber)}`}>Upload proof of delivery</Link>}
          </div>
        </Card>
      )}
    </div>
  );
}
