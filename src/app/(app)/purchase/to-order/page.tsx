import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { askedRequests, materialsToOrder, orderAsked, rejectAsked } from "@/server/services/buy-requests";
import { DomainError } from "@/server/services/inventory";
import { dateField } from "@/server/line-form";
import { tellApprovers, tellAsked, tellPriceOnPo } from "@/server/po-approval-push";
import { MaterialsToOrder } from "@/components/materials-to-order";
import { RequestLog } from "@/components/request-log";
import { btnCls, btnSecondaryCls, Flash } from "@/components/flash";
import { href } from "@/lib/url";
import { Card, PageHeader } from "@/components/ui";

export const instant = false;

const BACK = "/purchase/to-order";

async function order(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage"), needsApproval = !can(user, "po.approve");
  let made: { id: string; poNumber: string }[] = [];
  return runAction(() => href(BACK, { raised: needsApproval ? undefined : made.map((p) => p.id).join(",") }), () => `${needsApproval ? "Sent for approval" : "Raised"}: ${made.map((p) => p.poNumber).join(", ")}.`, async () => {
    const number = (v: FormDataEntryValue | null, what: string) => { const s = String(v ?? ""), n = Number(s); if (s !== "" && !Number.isFinite(n)) throw new DomainError(`A ${what} isn't a number.`); return s === "" ? undefined : n; };
    const priceReason = String(formData.get("priceReason") || "") || undefined;
    made = await orderAsked({
      selections: formData.getAll("item").map(String).map((itemId) => ({
        itemId, lineIds: String(formData.get(`lines_${itemId}`) || "").split(",").filter(Boolean), supplierId: String(formData.get(`supplier_${itemId}`) || "") || undefined,
        qty: number(formData.get(`qty_${itemId}`), "quantity"), price: number(formData.get(`price_${itemId}`), "price"), expectedDate: dateField(formData.get(`expected_${itemId}`)),
      })),
      needsApproval, expedite: formData.get("expedite") === "1", expediteNote: String(formData.get("expediteNote") || ""), priceReason,
    }, { id: user.id, name: user.name });
    if (needsApproval) tellApprovers(made, user); else tellAsked({ ordered: made.map((p) => p.poNumber) }, user);
    if (priceReason) for (const p of await db.purchaseOrder.findMany({ where: { id: { in: made.map((m) => m.id) }, amendments: { some: { revision: 0 } } }, select: { id: true, poNumber: true } })) tellPriceOnPo(p, priceReason, user);
  }, BACK);
}

async function reject(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage");
  let what = "";
  return runAction(BACK, () => `Request for ${what} rejected. The planner has been told why.`, async () => {
    const ids = String(formData.get("lines") || "").split(",").filter(Boolean), reason = String(formData.get("reason") ?? "");
    await rejectAsked(ids, reason, { id: user.id, name: user.name });
    const codes = await db.buyRequestLine.findMany({ where: { id: { in: ids } }, select: { item: { select: { code: true } } } });
    what = [...new Set(codes.map((c) => c.item.code))].join(", ");
    tellAsked({ rejected: reason, codes: [...new Set(codes.map((c) => c.item.code))] }, user);
  });
}

const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** What the planner asked for, one row per item with every request added up. The store incharge picks suppliers and raises the orders here. */
export default async function MaterialsToOrderPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; raised?: string }> }) {
  const user = await requireView("orders");
  if (!can(user, "po.manage")) redirect("/orders?kind=po");
  const [{ error, ok, raised }, rows, log, toApprove] = await Promise.all([searchParams, materialsToOrder(), askedRequests(), can(user, "po.approve") ? db.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }) : 0]);
  // The orders just raised, until each has gone to its supplier.
  const toSend = raised ? await db.purchaseOrder.findMany({ where: { id: { in: raised.split(",").slice(0, 50) }, status: "APPROVED", sentAt: null }, orderBy: { poNumber: "asc" }, select: { id: true, poNumber: true, supplier: { select: { name: true } } } }) : [];
  return (
    <div className="space-y-4">
      <PageHeader title="Materials to order" subtitle="What the planner asked for, added up per item. Choose the supplier and raise the orders.">
      </PageHeader>
      <Flash error={error} ok={ok} />
      {toSend.length > 0 && (
        <Card className="space-y-2.5">
          <p className="text-sm"><strong>Next: send {toSend.length === 1 ? "it" : "them"} to the supplier.</strong> <span className="text-ink-2">Open the order to mark it as sent, and to enter the delivery date once the supplier accepts.</span></p>
          <div className="flex flex-wrap gap-2">{toSend.map((p) => <Link key={p.id} href={`/purchase/${p.id}`} className={toSend.length === 1 ? btnCls : btnSecondaryCls}>Open {p.poNumber}, {p.supplier.name}</Link>)}</div>
        </Card>
      )}
      {toApprove > 0 && <p className="rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink">{toApprove} supplier order{toApprove === 1 ? "" : "s"} asked for earlier {toApprove === 1 ? "is" : "are"} waiting for your approval. <Link href="/purchase/approvals" className="font-semibold underline">Open {toApprove === 1 ? "it" : "them"}</Link></p>}
      <MaterialsToOrder today={new Date().toISOString().slice(0, 10)} needsApproval={!can(user, "po.approve")} order={order} reject={reject}
        rows={rows.map((r) => ({ ...r, needBy: iso(r.neededBy), requests: r.requests.map((q) => ({ ...q, neededBy: iso(q.neededBy), at: q.at.toISOString() })) }))} />
      <RequestLog rows={log.map((a) => ({ ...a, at: a.at.toISOString(), lines: a.lines.map((l) => ({ ...l, neededBy: iso(l.neededBy), decidedAt: iso(l.decidedAt), po: l.po && { ...l.po, due: iso(l.po.due) } })) }))} />
    </div>
  );
}
