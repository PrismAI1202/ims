import { ExplainField } from "@/components/info-tip";
import { qcWord } from "@/lib/status-words";
import { ScanField } from "@/components/scan-button";
import { Form } from "@/components/form";
import { FileField } from "@/components/file-field";
import { db } from "@/server/db";
import { requireView, requirePermission, runAction } from "@/server/auth/guard";
import { createGrn, DomainError } from "@/server/services/inventory";
import { saveUpload } from "@/server/services/storage";
import { pushAfter } from "@/server/push";
import { CoaRef } from "@/components/coa-ref";
import Link from "next/link";
import { Plus } from "lucide-react";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { SearchBar } from "@/components/search-bar";
import { href, matches } from "@/lib/url";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, DataTable, Eyebrow, Mono } from "@/components/ui";
import { StoresFrame } from "@/components/stores/stores-frame";
import { storeDef, STORES } from "@/lib/stores";
import { count } from "@/server/names";

export const instant = false;

async function receive(formData: FormData) {
  "use server";
  const user = await requirePermission("grn.create");
  const poId = String(formData.get("poId"));
  const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { lines: true } });
  const store = STORES.find((s) => s.key === formData.get("store"))?.key;
  let what = "";
  return runAction(store ? `/grn?store=${store}` : "/grn", () => `${what} in staging, pending QC.`, async () => {
    const lines = po.lines
      .map((l) => ({
        poLineId: l.id,
        qty: Number(formData.get(`qty_${l.id}`) || 0),
        supplierLotNo: String(formData.get(`lot_${l.id}`) || ""),
        make: String(formData.get(`make_${l.id}`) || "") || undefined,
        bags: formData.get(`bags_${l.id}`) ? Number(formData.get(`bags_${l.id}`)) : undefined,
      }))
      .filter((l) => l.qty > 0);
    // An uploaded certificate wins over a typed reference.
    let coaUrl = String(formData.get("coaUrl") || "").trim() || undefined;
    const file = formData.get("coaFile");
    if (file instanceof File && file.size > 0) {
      try {
        coaUrl = await saveUpload({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      } catch (e) {
        throw e instanceof DomainError ? new DomainError(e.message, ["coaFile"]) : new DomainError("The certificate could not be saved.", ["coaFile"]);
      }
    }
    // Say which boxes are the problem, so the form comes back with those highlighted and everything else kept.
    if (lines.length === 0) throw new DomainError("Enter the received quantity on at least one line.", po.lines.map((l) => `qty_${l.id}`));
    const noLot = lines.filter((l) => !l.supplierLotNo.trim());
    if (noLot.length) throw new DomainError("Enter the manufacturer lot / heat number for each line you received.", noLot.map((l) => `lot_${l.poLineId}`));
    try {
      const grn = await createGrn({
        poId,
        vehicleNumber: String(formData.get("vehicleNumber")),
        invoiceNumber: String(formData.get("invoiceNumber")),
        coaUrl,
        lines,
        overReason: String(formData.get("overReason") || ""),
        userId: user.id,
      });
      what = `${grn.grnNumber} posted for ${po.poNumber}: ${count(lines.length, "lot")}`;
    } catch (e) {
      if (e instanceof DomainError && /COA/.test(e.message)) throw new DomainError(e.message, ["coaFile", "coaUrl"]);
      throw e;
    }
    pushAfter({ view: "quality", perm: "qc.inspect", exceptUserId: user.id }, {
      title: "Lots waiting for QC", body: `${po.poNumber}: ${lines.length} line${lines.length === 1 ? "" : "s"} received`, url: "/quality?tab=inward", tag: "qc",
    });
  });
}

export default async function GrnPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; po?: string; q?: string; store?: string; new?: string }> }) {
  const user = await requireView("grn");
  const { error, ok, po: poId, q: rawQ, store: storeKey, new: isNew } = await searchParams;
  const q = rawQ?.trim() || undefined;
  // Opened from a store's tab: the POs bringing that store's items. Opened on its own: every open PO.
  const store = STORES.some((s) => s.key === storeKey && s.sections.includes("receive")) ? storeDef(storeKey) : null;
  const openPos = await db.purchaseOrder.findMany({
    where: { status: { in: ["APPROVED", "PARTIAL"] }, ...(store ? { lines: { some: { item: { category: { in: store.categories as never[] } } } } } : {}) },
    orderBy: { createdAt: "desc" },
    include: { supplier: true },
  });
  const selected = poId
    ? await db.purchaseOrder.findUnique({ where: { id: poId }, include: { supplier: true, lines: { include: { item: true } } } })
    : null;
  // New GRN is a window over the list, opened by a link: "New GRN" here, or "Receive goods" on a PO.
  const open = isNew === "1" || !!selected;
  const recent = await db.grn.findMany({
    orderBy: { createdAt: "desc" }, take: 100,
    include: { po: true, gateEntry: true, lines: { include: { lots: { where: { parentLotId: null }, take: 1 } } } },
  });

  return (
    <StoresFrame user={user} store={store} section="receive" title="Gate entry & GRN"
      action={<Link href={href("/grn", { store: store?.key, q, new: "1" })} scroll={false} className={btnCls}><Plus size={18} aria-hidden /> New GRN</Link>}>
      {!open && <Flash error={error} ok={ok} />}

      {open && (
      <SidePanel popup title="New GRN" subtitle="What came in at the gate, against its PO." closeHref={href("/grn", { store: store?.key, q })}>
        <Flash error={error} />
      <div className="space-y-4">
        <Card>
          <form className="flex max-w-xl items-end gap-3" method="get">
            <input type="hidden" name="new" value="1" />
            {store && <input type="hidden" name="store" value={store.key} />}
            <label className="flex-1 text-[13px]">Receive against PO
              <select name="po" defaultValue={poId ?? ""} className={inputCls}>
                <option value="">Select an open PO…</option>
                {openPos.map((p) => <option key={p.id} value={p.id}>{p.poNumber} · {p.supplier.name} ({p.segment === "AUTOMOTIVE" ? "Auto" : "Non-auto"})</option>)}
              </select>
            </label>
            <button className={btnCls}>Load</button>
          </form>
        </Card>

        {selected && (
          <Form action={receive} className="space-y-4">
            <input type="hidden" name="poId" value={selected.id} />
            {store && <input type="hidden" name="store" value={store.key} />}
            <Card className="space-y-3">
              <Eyebrow>GATE</Eyebrow>
              <div className="text-sm text-ink-2"><Mono>{selected.poNumber}</Mono> · {selected.supplier.name}</div>
              <div className="grid gap-3 md:grid-cols-3">
                <label className="text-[13px]">Vehicle no.<input name="vehicleNumber" required className={inputCls} /></label>
                <label className="text-[13px]">Supplier invoice no.<input name="invoiceNumber" required className={inputCls} /></label>
                <div className="space-y-1 text-[13px]">
                  <div>COA {selected.segment === "AUTOMOTIVE" && <b className="text-danger">(mandatory)</b>}</div>
                  <FileField name="coaFile" label="COA file" />
                  <input name="coaUrl" placeholder="or type a certificate reference" aria-label="COA reference" className={inputCls} />
                </div>
              </div>
            </Card>
            <Card className="space-y-3">
              <Eyebrow>RECEIVE</Eyebrow>
              {selected.lines.map((l) => {
                const ordered = Number(l.qty), got = Number(l.receivedQty), open = Math.max(0, ordered - got), f = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
                return (
                <div key={l.id} className="grid items-end gap-3 border-t border-line pt-3 first:border-t-0 first:pt-0 md:grid-cols-5">
                  <div className="text-sm"><div className="font-semibold">{l.item.code}</div>
                    <div className="text-ink-3">{l.item.name}</div>
                    {/* On its own line, to compare with what is typed beside it. */}
                    <div className="mt-1 inline-block rounded-md bg-info-bg px-2 py-0.5 font-semibold text-info-ink">{got > 0 ? "Still to come" : "Ordered"} <Mono>{f(open)}</Mono> {l.item.uom}</div>
                    {got > 0 && <div className="text-xs text-ink-3">{f(got)} of {f(ordered)} received</div>}</div>
                  <label className="text-[13px]">Received qty<input name={`qty_${l.id}`} type="number" step="any" min="0" className={inputCls} /></label>
                  <ScanField label="Mfr lot / heat no." name={`lot_${l.id}`} title="Scan the supplier's lot or heat number" hint="The barcode on the supplier's bag, box or certificate." />
                  <ExplainField word="Make / brand"><label className="text-[13px]">Make / brand <span className="text-ink-3">(optional)</span><input name={`make_${l.id}`} maxLength={60} placeholder="if bought from a trader" className={inputCls} /></label></ExplainField>
                  <label className="text-[13px]">Bags<input name={`bags_${l.id}`} type="number" min="0" className={inputCls} /></label>
                </div>
                );
              })}
              <label className="block border-t border-line pt-3 text-[13px]">Why more came than was ordered <span className="text-ink-3">(only if it did)</span>
                <input name="overReason" maxLength={200} placeholder="e.g. supplier sends full bags only" autoComplete="off" className={inputCls} />
              </label>
            </Card>
            <button className={`${btnCls} w-full md:w-auto`}>Post GRN</button>
          </Form>
        )}
      </div>
      </SidePanel>
      )}

      <Eyebrow>RECENT GRNs</Eyebrow>
      <SearchBar q={q} scan={{ title: "Scan a lot tag" }} placeholder="Search GRN, PO, vehicle, invoice or lot" keep={{ store: store?.key }} clearHref={store ? `/grn?store=${store.key}` : "/grn"} />
      <DataTable>
        <thead><tr>
          <th data-sort-default="desc">GRN</th><th>PO</th><th>Vehicle / Invoice</th><th>COA</th><th>Lots (pending QC → QC queue)</th>
        </tr></thead>
        <tbody>
          {recent.filter((g) => matches(q, g.grnNumber, g.po.poNumber, g.gateEntry?.vehicleNumber, g.gateEntry?.invoiceNumber, ...g.lines.map((l) => l.lots[0]?.lotNumber))).map((g) => (
            <tr key={g.id}>
              <td className="font-semibold"><Mono>{g.grnNumber}</Mono></td>
              <td><Mono>{g.po.poNumber}</Mono></td>
              <td>{g.gateEntry?.vehicleNumber} / {g.gateEntry?.invoiceNumber}</td>
              <td><CoaRef value={g.coaUrl} /></td>
              <td>
                <div className="flex flex-wrap gap-1">
                  {g.lines.map((l) => l.lots[0] && (
                    <Badge key={l.id} tone={l.lots[0].qcStatus === "APPROVED" ? "ok" : l.lots[0].qcStatus === "REJECTED" ? "danger" : "warn"}>
                      {l.lots[0].lotNumber} · {qcWord(l.lots[0].qcStatus)}
                    </Badge>
                  ))}
                </div>
              </td>
            </tr>
          ))}
          {recent.length === 0 && <tr><td className="text-ink-3" colSpan={5}>No GRNs yet.</td></tr>}
        </tbody>
      </DataTable>
    </StoresFrame>
  );
}
