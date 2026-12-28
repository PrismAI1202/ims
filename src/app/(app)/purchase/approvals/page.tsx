import { Explain } from "@/components/info-tip";
import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { approvePoRequest, rejectPoRequest } from "@/server/services/po-approval";
import { DomainError } from "@/server/services/inventory";
import { tellPlanner } from "@/server/po-approval-push";
import { stockByItem, supplyByItem } from "@/server/services/stock";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { SortTable } from "@/components/data-table";
import { Badge, Card, Mono, PageHeader, ScrollArea } from "@/components/ui";
import { nameOf } from "@/server/names";

export const instant = false;

const BACK = "/purchase/approvals";
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "—");
const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

async function approve(formData: FormData) {
  "use server";
  const user = await requirePermission("po.approve");
  const ids = formData.getAll("id").map(String);
  const by = { id: user.id, name: user.name };
  let done = 0, skipped = 0;
  return runAction(BACK, () => `${done === 1 ? "1 order" : `${done} orders`} approved.${skipped ? ` ${skipped} had already been decided or cancelled.` : ""}`, async () => {
    for (const id of ids) {
      try { await approvePoRequest(id, by); } catch (e) { if (ids.length > 1 && e instanceof DomainError) { skipped++; continue; } throw e; }
      done++;
      tellPlanner(await db.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { poNumber: true } }), {}, by);
    }
  });
}

async function reject(formData: FormData) {
  "use server";
  const user = await requirePermission("po.approve");
  const what = await nameOf.po(formData.get("id"));
  return runAction(BACK, `${what} rejected. The planner has been told why.`, async () => {
    const id = String(formData.get("id")), reason = String(formData.get("reason") ?? "");
    await rejectPoRequest(id, reason, { id: user.id, name: user.name });
    tellPlanner(await db.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { poNumber: true } }), { rejected: reason }, user);
  });
}

// Supplier orders the planner asked for (PENDING_APPROVAL), waiting for the store incharge: each line with what stores already hold, so the approver
// sees whether the order is needed before it goes to the supplier.
export default async function PoApprovalsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const user = await requireView("orders");
  if (!can(user, "po.approve")) redirect("/orders?kind=po");
  const { error, ok } = await searchParams;
  const [drafts, stock, supply] = await Promise.all([
    db.purchaseOrder.findMany({
      where: { status: "PENDING_APPROVAL" }, orderBy: { createdAt: "asc" },
      include: { supplier: true, lines: { include: { item: true } }, amendments: { where: { revision: 0 } } },
    }),
    stockByItem(),
    supplyByItem(),
  ]);
  const stockOf = new Map(stock.map((r) => [r.itemId, r]));

  return (
    <div className="space-y-4">
      <PageHeader title="Supplier orders to approve" subtitle={`${drafts.length} order${drafts.length === 1 ? "" : "s"} the planner asked for, waiting for you`}>
      </PageHeader>
      <Flash error={error} ok={ok} />
      {drafts.length === 0 && <Card><Badge tone="ok">All clear</Badge><p className="mt-2 text-sm text-ink-3">No supplier order is waiting for approval.</p></Card>}
      {drafts.length > 1 && (
        <Form action={approve} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3.5 text-sm">
          {drafts.map((p) => <input key={p.id} type="hidden" name="id" value={p.id} />)}
          <span>Checked them all? Approve the {drafts.length} orders at once.</span>
          <button className={btnSecondaryCls}>Approve all {drafts.length}</button>
        </Form>
      )}
      <ScrollArea label="Orders waiting for approval">
        <ul className="space-y-3">
          {drafts.map((p) => {
            const value = p.lines.reduce((a, l) => a + Number(l.qty) * Number(l.price), 0);
            return (
              <li key={p.id}>
                <Card className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <Link href={`/purchase/${p.id}`} className="font-semibold text-accent"><Mono>{p.poNumber}</Mono></Link>
                      <span className="text-sm">{p.supplier.name}</span>
                      {p.segment === "AUTOMOTIVE" && <Badge tone="info">Automotive</Badge>}
                      {p.expedite && <Badge tone="warn">Expedite</Badge>}
                    </span>
                    <span className="text-xs text-ink-3">Asked for {day(p.createdAt)}{p.requestedBy ? ` by ${p.requestedBy}` : ""} · ₹{n(value)} · lead time {p.supplier.leadTimeDays} days</span>
                  </div>
                  <div className="overflow-x-auto">
                    <SortTable className="w-full text-sm">
                      <thead><tr className="text-left text-xs text-ink-3"><th className="py-1 pr-3 font-semibold">Item <Explain word="Item" /></th><th className="pr-3 font-semibold">Ordering <Explain word="Ordering" /></th><th className="pr-3 font-semibold">On hand <Explain word="On hand" /></th><th className="pr-3 font-semibold">Also ordered or asked for <Explain word="Also ordered or asked for" /></th><th className="pr-3 font-semibold">Min / ROP <Explain word="Min / ROP" /></th><th className="font-semibold">Wanted by <Explain word="Wanted by" /></th></tr></thead>
                      <tbody>
                        {p.lines.map((l) => {
                          const s = stockOf.get(l.itemId);
                          // Approved orders still to come, plus anything else asked for; this order is in requestedQty, so only that part is taken off.
                          const sup = supply.get(l.itemId);
                          const others = (sup?.openPoQty ?? 0) + Math.max((sup?.requestedQty ?? 0) - (Number(l.qty) - Number(l.receivedQty)), 0);
                          const covered = s && s.onHand + others > s.reorderPoint;
                          return (
                            <tr key={l.id} className="border-t border-line">
                              <td className="py-1.5 pr-3"><Mono className="font-semibold">{l.item.code}</Mono> <span className="text-ink-3">{l.item.name}</span></td>
                              <td className="pr-3"><Mono>{n(Number(l.qty))}</Mono> {l.item.uom}</td>
                              <td className={`pr-3 ${s?.status === "RED" ? "font-semibold text-danger-ink" : s?.status === "YELLOW" ? "text-warn-ink" : ""}`}><Mono>{n(s?.onHand ?? 0)}</Mono></td>
                              <td className="pr-3"><Mono>{n(others)}</Mono>{covered && <span className="ml-1 text-xs text-warn-ink">already above ROP</span>}</td>
                              <td className="pr-3 text-ink-3"><Mono>{n(s?.minStock ?? 0)} / {n(s?.reorderPoint ?? 0)}</Mono></td>
                              <td>{day(l.expectedDate)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </SortTable>
                  </div>
                  {p.amendments[0] && (
                    <p className="rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn-ink"><strong>Different price.</strong> A price on this order isn&apos;t the supplier&apos;s price on file. Reason given: {p.amendments[0].reason}</p>
                  )}
                  <div className="flex flex-wrap items-end gap-3">
                    <Form action={approve}><input type="hidden" name="id" value={p.id} /><button className={btnCls}>Approve</button></Form>
                    <Form action={reject} className="flex min-w-64 flex-1 flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={p.id} />
                      <label className="min-w-48 flex-1 text-[13px]">Reason
                        <input name="reason" required minLength={5} maxLength={300} placeholder="e.g. stock already covers it; order 500 kg, not 800" className={inputCls} />
                      </label>
                      <button className={`${btnSecondaryCls} text-danger`}>Reject</button>
                    </Form>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      </ScrollArea>
    </div>
  );
}
