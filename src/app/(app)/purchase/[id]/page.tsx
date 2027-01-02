import { Explain } from "@/components/info-tip";
import { CrumbTail } from "@/components/breadcrumbs";
import Link from "next/link";
import { statusWord } from "@/lib/status-words";
import { notFound } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { Check } from "lucide-react";
import { db } from "@/server/db";
import { applyDuePrices } from "@/server/services/prices";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { can, canView, seesCosts } from "@/server/auth/permissions";
import {
  amendPurchaseOrder, cancelPurchaseOrder, closePurchaseOrderShort, markPoAccepted, markPoSent, reviewAmendment,
  setPoExpedite, supplierStage, updatePurchaseOrder, type AmendChange,
} from "@/server/services/purchase";
import { pushAfter } from "@/server/push";
import { approvePoRequest, rejectPoRequest } from "@/server/services/po-approval";
import { tellApprovers, tellLatePromise, tellPlanner, tellPriceOnPo } from "@/server/po-approval-push";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { EditPoLines, type LineOption } from "@/components/order-lines";
import { lineChanged, revisions, type Snap } from "@/lib/po-revisions";
import { Amendment, OrderAfter } from "@/components/amendment";
import { SeeAmendments } from "@/components/see-amendments";
import { fmtDay, plantDay } from "@/lib/plant-time";
import { jobsAtRisk } from "@/server/services/plan-deliveries";
import { dateField, readLines } from "@/server/line-form";
import { Badge, Card, Eyebrow, Mono, PageHeader } from "@/components/ui";
import { SortTable } from "@/components/data-table";
import { nameOf } from "@/server/names";

export const instant = false;

const back = (id: string) => `/purchase/${id}`;

/** The lines a form posted, with a blank price taken from the supplier's price master as when the PO was raised. */
async function postedLines(id: string, formData: FormData) {
  const po = await db.purchaseOrder.findUnique({ where: { id }, select: { supplierId: true } });
  const master = new Map((await db.priceMaster.findMany({ where: { supplierId: po?.supplierId ?? "" } })).map((p) => [p.itemId, Number(p.price)]));
  return readLines(formData).map((l) => ({ itemId: l.itemId, qty: l.qty, price: l.price ?? master.get(l.itemId) ?? 0, expectedDate: dateField(l.date) }));
}

async function save(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage");
  const id = String(formData.get("id"));
  const no = await nameOf.po(id);
  let msg = `${no} updated.`;
  return runAction(back(id), () => msg, async () => {
    const was = await db.purchaseOrder.findUnique({ where: { id }, select: { sentAt: true } });
    const po = await updatePurchaseOrder(id, await postedLines(id, formData), db, can(user, "po.approve") ? undefined : { name: user.name }, { reason: String(formData.get("priceReason") ?? ""), by: { id: user.id, name: user.name } });
    if (po.priceNoted) { tellPriceOnPo(po, String(formData.get("priceReason")), user); msg = `${no} updated. Admins have been told about the price.`; }
    if (po.status !== "PENDING_APPROVAL") return;
    msg = `${no} changed, and sent to the store incharge for approval.${was?.sentAt ? " The supplier has the old version, so ask them to wait." : ""}`;
    tellApprovers([po], user);
  }, back(id));
}

async function amend(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage");
  const id = String(formData.get("id"));
  let msg = "";
  return runAction(back(id), () => msg, async () => {
    const reason = String(formData.get("reason") ?? "");
    const r = await amendPurchaseOrder(id, await postedLines(id, formData), reason, { id: user.id, name: user.name });
    const supplier = await db.supplier.findUnique({ where: { id: r.po.supplierId }, select: { name: true } });
    msg = `${r.po.poNumber} amended (R${r.amendment.revision}). Admins have been told.`;
    pushAfter({ view: "settings", perm: "users.manage", exceptUserId: user.id }, {
      title: `${r.po.poNumber} amended (R${r.amendment.revision})`, body: `${supplier?.name ?? "Supplier"}: ${reason.trim()}`, url: back(id), tag: "po-amendment",
    });
  }, back(id));
}

// The Store Incharge decides an order the Planner asked for (po.approve, re-checked here), and the Planner is told either way.
async function approve(formData: FormData) {
  "use server";
  const user = await requirePermission("po.approve");
  const id = String(formData.get("id"));
  const no = await nameOf.po(id);
  return runAction(back(id), `${no} approved. It can go to the supplier now.`, async () => {
    await approvePoRequest(id, { id: user.id, name: user.name });
    const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { poNumber: true } });
    tellPlanner(po, {}, user);
  }, back(id));
}

async function reject(formData: FormData) {
  "use server";
  const user = await requirePermission("po.approve");
  const id = String(formData.get("id"));
  const no = await nameOf.po(id);
  return runAction(back(id), `${no} rejected. The planner has been told why.`, async () => {
    const reason = String(formData.get("reason") ?? "");
    await rejectPoRequest(id, reason, { id: user.id, name: user.name });
    const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { poNumber: true } });
    tellPlanner(po, { rejected: reason }, user);
  }, back(id));
}

async function sent(formData: FormData) {
  "use server";
  await requirePermission("po.manage");
  const id = String(formData.get("id"));
  const no = await nameOf.po(id);
  return runAction(back(id), `${no} marked as sent to the supplier.`, async () => { await markPoSent(id); }, back(id));
}

async function accepted(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage");
  const id = String(formData.get("id"));
  let msg = "";
  return runAction(back(id), () => msg, async () => {
    const day = (v: FormDataEntryValue | null) => dateField(String(v ?? ""))!;
    const perLine = [...formData.keys()].filter((k) => k.startsWith("date_"));
    const po = await markPoAccepted(id, {
      date: perLine.length ? undefined : day(formData.get("date")),
      dates: perLine.length ? Object.fromEntries(perLine.map((k) => [k.slice(5), day(formData.get(k))])) : undefined,
      note: String(formData.get("note") ?? ""), ack: String(formData.get("ack") ?? ""),
    });
    tellLatePromise(po, po.later, user);
    msg = `Accepted by the supplier.${po.later.length ? " It comes later than asked, so the planner has been told." : ""} Changes from now on are amendments.`;
  }, back(id));
}

async function cancel(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage");
  const id = String(formData.get("id"));
  const no = await nameOf.po(id);
  let msg = `${no} cancelled.`;
  return runAction(back(id), () => msg, async () => {
    const reason = String(formData.get("reason") ?? "");
    const po = await cancelPurchaseOrder(id, undefined, { reason, by: { id: user.id, name: user.name } });
    if (po.revision > 0 && po.acceptedAt) {
      msg = `${no} cancelled. Admins have been told.`;
      pushAfter({ view: "settings", perm: "users.manage", exceptUserId: user.id }, {
        title: `${po.poNumber} cancelled after acceptance`, body: reason.trim(), url: back(id), tag: "po-amendment",
      });
    }
  }, back(id));
}

async function closeShort(formData: FormData) {
  "use server";
  await requirePermission("po.manage");
  const id = String(formData.get("id"));
  const no = await nameOf.po(id);
  return runAction(back(id), `${no} closed. The balance is no longer expected.`, async () => { await closePurchaseOrderShort(id); }, back(id));
}

async function seen(formData: FormData) {
  "use server";
  const user = await requirePermission("users.manage");
  const id = String(formData.get("poId"));
  const no = await nameOf.po(id);
  return runAction(back(id), `Change to ${no} marked as seen.`, async () => { await reviewAmendment(String(formData.get("id")), { id: user.id, name: user.name }); }, back(id));
}

async function expedite(formData: FormData) {
  "use server";
  await requirePermission("po.manage");
  const id = String(formData.get("id")), on = formData.get("on") === "1";
  const no = await nameOf.po(id);
  return runAction(back(id), on ? `${no}: the supplier is marked as asked to hurry.` : `${no}: the request to hurry was taken back.`, async () => {
    await setPoExpedite(id, on, String(formData.get("note") || ""));
  }, back(id));
}

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const when = (d: Date) => d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

type PoWithAmendments = Prisma.PurchaseOrderGetPayload<{ include: { lines: { include: { item: true } }; amendments: true } }>;
/** Every amendment, newest first, with the whole order after it. Without costs, prices are left out, and so is the reason of a change that was only about them. */
async function amendmentsOf(po: PoWithAmendments, costs: boolean) {
  const all = po.amendments.map((a) => ({ ...a, changes: a.changes as unknown as AmendChange[] }));
  const ids = [...new Set(all.flatMap((a) => a.changes.map((c) => c.itemId)))]; // some are no longer on the order
  const names = new Map((ids.length ? await db.item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, uom: true } }) : []).map((i) => [i.id, i]));
  const now = po.lines.map((l) => ({ itemId: l.itemId, code: l.item.code, name: l.item.name, uom: l.item.uom, qty: Number(l.qty), price: Number(l.price), date: l.expectedDate?.toISOString().slice(0, 10) ?? null }));
  const hide = (s: Snap | null) => s && { ...s, price: costs ? s.price : null };
  // Revision 0 is not a change to the order: it notes a price that isn't the one on file.
  const real = all.filter((a) => a.revision > 0), tables = revisions(now, real.map((a) => a.changes), names, po.status === "CANCELLED" && po.revision > 0);
  return all.map((a) => {
    const lines = a.revision > 0 ? tables[real.indexOf(a)] : revisions([], [a.changes], names)[0];
    const shown = lines.map((l) => ({ ...l, before: hide(l.before), after: hide(l.after) }));
    return { ...a, title: a.revision === 0 ? "Different price" : `R${a.revision}`, lines: shown, reason: shown.some(lineChanged) ? a.reason : "Only prices were changed." };
  }).filter((a) => costs || a.revision > 0);
}

/** One step of the supplier hand-over: done shows when, not done shows what to do next. */
function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <li className="flex min-w-0 flex-1 basis-56 gap-3 rounded-xl border border-border bg-white p-3">
      <span className={`flex size-7 flex-none items-center justify-center rounded-full text-[13px] font-bold ${done ? "bg-ok-bg text-ok-ink" : "bg-canvas text-ink-3"}`}>
        {done ? <Check size={15} aria-label="Done" /> : n}
      </span>
      <span className="min-w-0 flex-1 space-y-1.5 text-[13px]">
        <strong className="block">{title}</strong>
        {children}
      </span>
    </li>
  );
}

export default async function PurchaseOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }) {
  const user = await requireView("orders");
  const [{ id }, { error, ok }] = await Promise.all([params, searchParams]);
  const po = await db.purchaseOrder.findUnique({
    where: { id },
    include: { supplier: true, lines: { include: { item: true }, orderBy: { item: { code: "asc" } } }, amendments: { orderBy: { revision: "desc" } }, gateEntries: { where: { status: "OPEN" }, orderBy: { arrivedAt: "asc" }, take: 1 } },
  });
  if (!po) notFound();
  const atDock = po.gateEntries[0]; // its truck is here, before the GRN
  const canPo = can(user, "po.manage"), costs = seesCosts(user);
  const isAdmin = can(user, "users.manage");
  const open = po.status === "APPROVED" || po.status === "PARTIAL";
  const anyReceived = po.lines.some((l) => Number(l.receivedQty) > 0);
  // One main button at a time, for the next step with the supplier: send it, note what they promised, then receive the goods.
  const next = !open ? null : po.acceptedAt || anyReceived ? "receive" : po.sentAt ? "accept" : "send", canReceive = open && can(user, "grn.create") && canView(user, "grn");
  await applyDuePrices();
  const [items, prices] = canPo && open ? await Promise.all([
    db.item.findMany({ where: { active: true, category: { notIn: ["FG", "REGRIND"] } }, orderBy: { code: "asc" } }),
    db.priceMaster.findMany({ where: { supplierId: po.supplierId } }),
  ]) : [[], []];
  // Only what this supplier supplies, and what is on the order already.
  const options: LineOption[] = items.filter((it) => prices.some((p) => p.itemId === it.id) || po.lines.some((l) => l.itemId === it.id)).map((it) => ({ id: it.id, code: it.code, name: it.name, uom: it.uom, prices: Object.fromEntries(prices.filter((p) => p.itemId === it.id).map((p) => [po.supplierId, Number(p.price)])) }));
  const initial = po.lines.map((l) => ({ itemId: l.itemId, qty: String(Number(l.qty)), price: String(Number(l.price)), date: l.expectedDate?.toISOString().slice(0, 10) ?? "" }));
  const stage = supplierStage(po);
  // The supplier's promise: one date when everything was asked for on the same day, otherwise a date per item.
  const today = plantDay(new Date().getTime()), toCome = po.lines.filter((l) => Number(l.receivedQty) < Number(l.qty));
  const oneDate = new Set(toCome.map((l) => l.expectedDate?.getTime() ?? 0)).size <= 1;
  const toDate = (d: Date | null | undefined) => { const v = d?.toISOString().slice(0, 10); return v && v >= today ? v : undefined; };
  // The planned jobs this order holds up, or will if it is late.
  const held = open || po.status === "PENDING_APPROVAL" ? (await jobsAtRisk()).filter((j) => j.waits.some((w) => w.po?.id === po.id) || j.short.some((s) => s.orders.some((o) => o.po === po.poNumber))) : [];
  const amendments = await amendmentsOf(po, costs);
  const priceNote = po.amendments.find((a) => a.revision === 0);
  const tone = po.status === "CLOSED" ? "ok" : po.status === "CANCELLED" || po.status === "REJECTED" ? "danger" : po.status === "PARTIAL" || po.status === "PENDING_APPROVAL" ? "warn" : "info";

  return (
    <div className="space-y-4">
      <CrumbTail items={[{ label: "Supplier POs", href: "/orders?dir=buy" }, { label: po.poNumber }]} />
      <PageHeader eyebrow={po.supplier.name} title={po.poNumber}
        subtitle={`Raised ${day(po.createdAt)}${po.revision ? ` · revision R${po.revision}` : ""}${po.externalRef ? ` · ref ${po.externalRef}` : ""}`}
        right={<span className="flex flex-wrap items-center gap-1.5">{stage && <Badge tone={po.acceptedAt ? "ok" : "neutral"}>{stage}</Badge>}<Badge tone={tone}>{statusWord(po.status)}</Badge>
          <SeeAmendments title={`Amendments to ${po.poNumber}`} count={amendments.length} unseen={isAdmin ? amendments.filter((a) => !a.reviewedAt).length : 0}>
            {amendments.map((a) => (
              <Amendment key={a.id} title={a.title} by={a.createdBy ?? "Unknown"} at={when(a.createdAt)} reason={a.reason}
                aside={a.reviewedAt ? <span className="text-xs text-ink-3">Seen by {a.reviewedBy ?? "an admin"}, {when(a.reviewedAt)}</span>
                  : isAdmin ? <Form action={seen}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="poId" value={po.id} /><button className={btnSecondaryCls}>Mark as seen</button></Form>
                  : <Badge tone="warn">Not yet seen by an admin</Badge>}>
                <OrderAfter lines={a.lines} caption={a.revision === 0 ? "Price on file, and the price on this order" : undefined} />
              </Amendment>
            ))}
          </SeeAmendments></span>}>
      </PageHeader>
      <Flash error={error} ok={ok} />

      {/* Asked for by the Planner, decided by the Store Incharge (po.approve): Approve, or Reject with a reason. */}
      {po.status === "PENDING_APPROVAL" && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm"><strong className="block">Waiting for the store incharge to approve</strong><span className="text-ink-3">Asked for {po.requestedBy ? `by ${po.requestedBy} ` : ""}on {day(po.createdAt)}. Don&apos;t send it to the supplier until it is approved.</span></span>
            {canPo && <Form action={cancel}><input type="hidden" name="id" value={po.id} /><button className={btnSecondaryCls}>Cancel this request</button></Form>}
          </div>
          {costs && priceNote && (
            <p className="rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn-ink"><strong>Different price.</strong> A price on this order isn&apos;t the supplier&apos;s price on file. Reason given: {priceNote.reason}</p>
          )}
          {can(user, "po.approve") && (
            <div className="flex flex-wrap items-end gap-3">
              <Form action={approve}><input type="hidden" name="id" value={po.id} /><button className={btnCls}>Approve</button></Form>
              <Form action={reject} className="flex min-w-64 flex-1 flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={po.id} />
                <label className="min-w-48 flex-1 text-[13px]">Reason
                  <input name="reason" required minLength={5} maxLength={300} placeholder="e.g. stock already covers it; order 500 kg, not 800" className={inputCls} />
                </label>
                <button className={`${btnSecondaryCls} text-danger`}>Reject</button>
              </Form>
            </div>
          )}
        </Card>
      )}
      {po.status === "REJECTED" && (
        <p role="status" className="rounded-[10px] bg-danger-bg px-3 py-2.5 text-sm text-danger-ink">
          <strong>Rejected{po.decidedBy ? ` by ${po.decidedBy}` : ""}{po.decidedAt ? ` on ${day(po.decidedAt)}` : ""}.</strong> {po.rejectReason ?? "No reason was given."}
        </p>
      )}

      {held.length > 0 && (
        <div role="status" className="space-y-1.5 rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink">
          <p className="font-semibold">{po.acceptedAt ? "Planned jobs that need this delivery. If it is late, they can’t run." : "Planned jobs that need this order. It counts for them once the supplier has accepted it with a delivery date."}</p>
          <ul>{held.map((j) => <li key={j.id}>{j.name} on {j.machine}, {j.qty.toLocaleString("en-IN")} pcs, starts {fmtDay(j.start)}{j.short.length > 0 && <b className="font-semibold text-danger-ink"> (not enough material now)</b>}</li>)}</ul>
        </div>
      )}

      {/* Where the PO stands with the supplier. Once accepted, the lines are what was agreed and only an amendment changes them. */}
      {(open || po.sentAt) && (
        <Card className="space-y-3">
          <Eyebrow>WITH THE SUPPLIER</Eyebrow>
          <ol className="flex flex-wrap gap-2">
            <Step n={1} title="Raised and approved" done><span className="text-ink-3">{day(po.createdAt)}</span></Step>
            <Step n={2} title="Sent to supplier" done={!!po.sentAt}>
              {po.sentAt ? <span className="text-ink-3">{when(po.sentAt)}</span>
                : canPo && open ? (
                  <Form action={sent}><input type="hidden" name="id" value={po.id} /><button className={next === "send" ? btnCls : btnSecondaryCls}>Mark as sent</button></Form>
                ) : <span className="text-ink-3">Not yet</span>}
            </Step>
            <Step n={3} title="Accepted by supplier" done={!!po.acceptedAt}>
              {po.acceptedAt ? <span className="text-ink-3">{when(po.acceptedAt)}{po.supplierAck && <> , their number <Mono className="text-ink">{po.supplierAck}</Mono></>}</span>
                : <span className="text-ink-3">{canPo && open ? "Fill in what they promised below" : "Not yet"}</span>}
              {po.supplierNote && <span className="block">&ldquo;{po.supplierNote}&rdquo;</span>}
            </Step>
            <Step n={4} title="Goods received" done={po.status === "CLOSED"}>
              <span className="block text-ink-3">{po.status === "CLOSED" ? "Nothing more to come" : anyReceived ? "Part received" : "Not yet"}</span>
              {canReceive && next === "receive" && <Link href={atDock ? `/receive/${atDock.id}` : `/receive/new?po=${po.id}`} className={btnCls}>{atDock ? "Open the delivery" : "Receive goods"}</Link>}
            </Step>
          </ol>
          {canPo && open && !po.acceptedAt && (
            <Form action={accepted} className="space-y-3 rounded-xl border border-border bg-canvas p-3.5">
              <input type="hidden" name="id" value={po.id} />
              <h3 className="text-sm font-semibold">What did the supplier promise?</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {oneDate ? (
                  <label className="text-[13px]">Expected delivery date
                    <input type="date" name="date" required min={today} defaultValue={toDate(toCome[0]?.expectedDate)} className={inputCls} />
                    <span className="mt-1 block text-xs text-ink-3">{toCome[0]?.expectedDate ? `You asked for ${day(toCome[0].expectedDate)}` : "No date was asked for"}</span>
                  </label>
                ) : toCome.map((l) => (
                  <label key={l.id} className="text-[13px]">{l.item.code} expected on
                    <input type="date" name={`date_${l.id}`} required min={today} defaultValue={toDate(l.expectedDate)} className={inputCls} />
                    <span className="mt-1 block text-xs text-ink-3">{l.expectedDate ? `You asked for ${day(l.expectedDate)}` : "No date was asked for"}</span>
                  </label>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <label className="text-[13px]">Comment
                  <input name="note" required minLength={3} maxLength={300} placeholder="e.g. confirmed by phone, full quantity in one lot" className={inputCls} />
                </label>
                <label className="text-[13px]">Their order number <span className="text-ink-3">(optional)</span>
                  <input name="ack" maxLength={60} className={inputCls} />
                </label>
              </div>
              <button className={next === "accept" ? btnCls : btnSecondaryCls}>Mark as accepted</button>
            </Form>
          )}
          {!po.acceptedAt && open && <p className="text-xs text-ink-3">Until the supplier accepts, the lines can be edited. After that they are locked, and a change is an amendment with a reason that admins are told about.</p>}
        </Card>
      )}

      {canPo && open && (
        po.expedite ? (
          <Form action={expedite} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn-ink bg-warn-bg p-3.5 text-sm">
            <input type="hidden" name="id" value={po.id} /><input type="hidden" name="on" value="0" />
            <span><strong className="text-warn-ink">Supplier asked to expedite.</strong> {po.expediteNote ?? "No note was left."} <span className="text-ink-3">Lead time {po.supplier.leadTimeDays} days.</span></span>
            <button className={btnSecondaryCls}>Take the request back</button>
          </Form>
        ) : (
          <Form action={expedite} className="flex flex-wrap items-end gap-3 rounded-xl bg-white p-3.5 text-sm">
            <input type="hidden" name="id" value={po.id} /><input type="hidden" name="on" value="1" />
            <label className="min-w-56 flex-1 text-[13px]">Need it sooner? Ask {po.supplier.name} to expedite <span className="text-ink-3">(lead time {po.supplier.leadTimeDays} days)</span>
              <input name="note" maxLength={200} placeholder="Reason for the supplier, e.g. line stops on the 30th" className={inputCls} />
            </label>
            <button className={btnSecondaryCls}>Ask to expedite</button>
          </Form>
        )
      )}

      <Card className="space-y-3">
        <Eyebrow>ORDER LINES{po.revision ? ` · R${po.revision}` : ""}</Eyebrow>
        {canPo && open && !po.acceptedAt && !anyReceived ? (
          <>
            {!can(user, "po.approve") && <p className="text-sm text-ink-3">If you change this order, the store incharge has to approve it again.</p>}
            <EditPoLines action={save} poId={po.id} supplierId={po.supplierId} locked={false} items={options} initial={initial} />
          </>
        ) : (
          <>
            <div className="overflow-x-auto">
              <SortTable className="w-full min-w-[36rem] text-[13px]">
                <thead className="text-left text-xs text-ink-3">
                  <tr><th className="py-1.5 pr-3 font-semibold">Item <Explain word="Item" /></th><th className="py-1.5 pr-3 text-right font-semibold">Ordered <Explain word="Ordered" /></th><th className="py-1.5 pr-3 text-right font-semibold">Received <Explain word="Received" /></th>{costs && <th className="py-1.5 pr-3 text-right font-semibold">Price <Explain word="Price" /></th>}<th className="py-1.5 font-semibold">Expected <Explain word="Expected" /></th></tr>
                </thead>
                <tbody>
                  {po.lines.map((l) => (
                    <tr key={l.id} className="border-t border-line">
                      <td className="py-2 pr-3"><Mono className="font-semibold">{l.item.code}</Mono> <span className="text-ink-3">{l.item.name}</span></td>
                      <td className="py-2 pr-3 text-right"><Mono>{Number(l.qty).toLocaleString()} {l.item.uom}</Mono></td>
                      <td className="py-2 pr-3 text-right"><Mono>{Number(l.receivedQty).toLocaleString()}</Mono></td>
                      {costs && <td className="py-2 pr-3 text-right"><Mono>{Number(l.price).toLocaleString()}</Mono></td>}
                      <td className="py-2">{l.expectedDate ? day(l.expectedDate) : "—"}{l.askedDate && l.expectedDate && l.askedDate.getTime() !== l.expectedDate.getTime() && <span className={`block text-xs ${l.expectedDate > l.askedDate ? "text-danger-ink" : "text-ink-3"}`}>asked for {day(l.askedDate)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </SortTable>
            </div>
            {canPo && open && (po.acceptedAt || anyReceived) && (
              <details className="rounded-xl border border-border bg-canvas p-3.5 open:bg-white">
                <summary className="cursor-pointer text-[13px] font-semibold text-accent">Amend this PO</summary>
                <p className="mt-2 text-xs text-ink-3">{po.acceptedAt ? "The supplier accepted this PO" : "Goods have already come in"}, so a change is saved as revision R{po.revision + 1} with your reason and every line before and after. A line can&apos;t go below what has been received.</p>
                <div className="mt-3"><EditPoLines action={amend} poId={po.id} supplierId={po.supplierId} locked={false} items={options} initial={initial} amend /></div>
              </details>
            )}
          </>
        )}
      </Card>

      {canPo && open && (
        <Card className="flex flex-wrap items-end gap-3">
          {po.status === "PARTIAL" ? (
            <Form action={closeShort} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="id" value={po.id} />
              <span className="text-[13px] text-ink-2">The supplier won&apos;t send the rest?</span>
              <button className={btnSecondaryCls}>Close short</button>
            </Form>
          ) : !anyReceived && (
            <Form action={cancel} className="flex flex-1 flex-wrap items-end gap-3">
              <input type="hidden" name="id" value={po.id} />
              {po.acceptedAt && (
                <label className="min-w-56 flex-1 text-[13px]">Reason for cancelling (the supplier already accepted)
                  <input name="reason" required minLength={5} maxLength={300} className={inputCls} />
                </label>
              )}
              <button className={`${btnSecondaryCls} text-danger`}>Cancel PO</button>
            </Form>
          )}
        </Card>
      )}
    </div>
  );
}
