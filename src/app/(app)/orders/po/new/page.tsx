import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { applyDuePrices } from "@/server/services/prices";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { createPurchaseOrder, nextPoNumber } from "@/server/services/inventory";
import { dateField, readLines } from "@/server/line-form";
import { NewPoForm, type LineOption } from "@/components/order-lines";
import { Flash } from "@/components/flash";
import { Mono, PageHeader } from "@/components/ui";
import { href } from "@/lib/url";
import { tellApprovers, tellPriceOnPo } from "@/server/po-approval-push";

export const instant = false;

// New supplier PO, full screen: supplier and delivery, then the items (search, the supplier's catalogue, or lines picked by hand).
// The PO number is given by the app (PO-YYMMDD-NNN); the number shown is the next free one when the page opened.

async function createPo(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage");
  let id = "", number = "";
  const waits = !can(user, "po.approve");
  return runAction(() => `/purchase/${id}`, () => (waits ? `PO ${number} sent to the store incharge for approval.` : `PO ${number} created and approved.`), async () => {
    const expected = dateField(formData.get("expected"));
    const lines = readLines(formData).map((l) => ({ itemId: l.itemId, qty: l.qty, price: l.price, expectedDate: expected }));
    const priceReason = String(formData.get("priceReason") ?? "");
    const po = await createPurchaseOrder({
      supplierId: String(formData.get("supplierId")),
      segment: formData.get("segment") === "AUTOMOTIVE" ? "AUTOMOTIVE" : "NON_AUTOMOTIVE",
      externalRef: String(formData.get("externalRef") || "") || undefined,
      expedite: formData.get("expedite") === "1", expediteNote: String(formData.get("expediteNote") || ""),
      lines, userId: user.id, userName: user.name, needsApproval: waits, priceReason,
    });
    id = po.id; number = po.poNumber;
    if (waits) tellApprovers([po], user);
    if (await db.poAmendment.count({ where: { poId: po.id, revision: 0 } })) tellPriceOnPo(po, priceReason, user);
  }, "/orders/po/new");
}

export default async function NewSupplierPoPage({ searchParams }: { searchParams: Promise<{ item?: string; qty?: string; error?: string }> }) {
  const user = await requireView("orders");
  if (!can(user, "po.manage")) redirect("/orders");
  const sp = await searchParams;
  await applyDuePrices();
  const [suppliers, items, prices, poNumber] = await Promise.all([
    db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    db.item.findMany({ where: { active: true, category: { notIn: ["FG", "REGRIND"] } }, orderBy: { code: "asc" } }),
    db.priceMaster.findMany({ where: { supplier: { active: true } } }),
    nextPoNumber(db),
  ]);
  const byItem = new Map<string, Record<string, number>>();
  for (const p of prices) (byItem.get(p.itemId) ?? byItem.set(p.itemId, {}).get(p.itemId)!)[p.supplierId] = Number(p.price);
  const options: LineOption[] = items.map((it) => ({ id: it.id, code: it.code, name: it.name, uom: it.uom, prices: byItem.get(it.id) ?? {} }));
  // Opened from "Raise PO" (Home, stock, MRP): start with that item and quantity, from its cheapest supplier.
  const pre = sp.item ? options.find((o) => o.code === sp.item) : undefined;
  const qty = Number(sp.qty) > 0 ? String(Number(sp.qty)) : undefined;
  const today = new Date(new Date().toDateString()).toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <PageHeader eyebrow="BUY & RECEIVE" title="New supplier PO"
        subtitle={can(user, "po.approve") ? "Pick the supplier, then search or tap the items. It is approved as soon as you create it." : "Pick the supplier, then search or tap the items. The store incharge approves it before it goes to the supplier."}
        right={<span className="rounded-[10px] border border-line bg-surface px-3 py-2 text-right text-xs text-ink-3">PO number<Mono className="block text-sm font-bold text-ink">{poNumber}</Mono></span>} />
      <Flash error={sp.error} />
      <NewPoForm needsApproval={!can(user, "po.approve")} action={createPo} today={today} poNumber={poNumber}
        suppliers={suppliers.map((s) => ({ id: s.id, name: s.name, leadTimeDays: s.leadTimeDays }))} items={options}
        pre={{ itemId: pre?.id, qty: pre ? qty : undefined }} />
      <p className="text-xs text-ink-3">Changed your mind? <a href={href("/orders", { kind: "po" })} className="font-semibold text-accent">Back to orders</a></p>
    </div>
  );
}
