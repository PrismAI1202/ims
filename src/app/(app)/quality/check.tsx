import { ExplainField } from "@/components/info-tip";
import Link from "next/link";
import { db } from "@/server/db";
import { can } from "@/server/auth/permissions";
import type { HomeUser } from "@/components/home/types";
import { QUEUES, type QcRow } from "@/server/services/quality";
import { boxSizeOf } from "@/server/services/fg";
import { canRegrind } from "@/server/services/rejects";
import { pendingScrap } from "@/server/services/scrap";
import { rejectedLots } from "@/server/services/rtv";
import { checkHref, qualityHref, returnTo, TAB_STAGE, type CheckTab } from "@/lib/quality-tabs";
import { btnCls, btnDangerCls, btnOkCls, btnWarnCls, inputCls } from "@/components/flash";
import { CoaRef } from "@/components/coa-ref";
import { DetailView } from "@/components/detail-view";
import { Form } from "@/components/form";
import { FileField } from "@/components/file-field";
import { PartsCheck, PressSplit } from "@/components/parts-check";
import { PdiSample } from "@/components/pdi-sample";
import { Badge, Mono } from "@/components/ui";
import { checkAssembled, checkBeforeDispatch, checkMoulded, decideInward, decidePressRejects, holdAtPdi, markForReturn, scrapRejected, sendBack } from "./actions";
import { storeOfLocation } from "@/lib/stores";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** Label and value pairs: what the inspector needs to know about the lot before deciding. */
/** Back to Stores staging or Traceability when the check was opened there, else to the check's own list. */
const labelOf = (back: string, own: string) => (returnTo(back) ? (back.startsWith("/trace?") ? "Back to Traceability" : "Back to staging") : own);
/** Sends the save back to Stores staging or Traceability when the check was opened there. */
const FromField = ({ back }: { back: string }) => (returnTo(back) ? <input type="hidden" name="from" value={back} /> : null);

export function Facts({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl bg-surface-sunken p-4 text-sm md:grid-cols-4">
      {items.map(([k, v]) => <div key={k}><dt className="text-xs text-ink-3">{k}</dt><dd className="font-semibold [overflow-wrap:anywhere]">{v ?? "—"}</dd></div>)}
    </dl>
  );
}

/** "150 parts; this is about 6 boxes and 60 loose": the box size, and what the quantity comes to in boxes. */
const boxFact = (size: { qty: number } | null, qty: number) => {
  if (!size) return "Not packed before";
  const full = Math.floor(qty / size.qty), rest = Math.round(qty - full * size.qty);
  const comes = full === 0 ? "less than one box" : `${n(full)} box${full === 1 ? "" : "es"}${rest > 0 ? ` and ${n(rest)} loose` : ""}`;
  return <>{n(size.qty)} parts <span className="block text-xs font-normal text-ink-3">{n(qty)} is {comes}</span></>;
};

/** "9 of 100, 1 of 50", biggest first. */
function boxSizes(boxes: { qty: number }[]) {
  const by = new Map<number, number>();
  for (const b of boxes) by.set(b.qty, (by.get(b.qty) ?? 0) + 1);
  const all = [...by].sort((a, b) => b[0] - a[0]);
  return all.slice(0, 4).map(([qty, k]) => `${n(k)} of ${n(qty)}`).join(", ") + (all.length > 4 ? ", …" : "");
}

/** One row of a Quality table, opened: what it is, the values to enter, and the decision. */
export async function CheckDetail({ tab, id, user, back, mayCheck }: { tab: CheckTab; id: string; user: HomeUser; back: string; mayCheck: boolean }) {
  const row = (await QUEUES[TAB_STAGE[tab]]()).find((r) => r.key === id);
  if (!row) {
    return (
      <DetailView back={back} backLabel={labelOf(back, "Back to the list")} title={id.startsWith("B:") ? "Press rejects" : id}>
        <p className="text-sm text-ink-2">This isn&apos;t waiting here any more. It may have just been decided: look under <Link href={`${qualityHref(tab)}&show=log`} className="font-semibold text-accent underline">QC log</Link>.</p>
      </DetailView>
    );
  }
  if (row.kind === "press") return <PressRejects bookingId={id.slice(2)} row={row} back={back} mayCheck={mayCheck} />;
  if (row.kind === "rejected") return <Rejected row={row} user={user} back={back} />;
  if (tab === "inward") return <Inward row={row} back={back} mayCheck={mayCheck} />;
  return <Parts row={row} tab={tab} back={back} mayCheck={mayCheck} />;
}

/** In place of the decision, for someone who may only look. */
const WithQa = () => <p className="rounded-lg bg-info-bg px-3 py-2 text-sm text-info-ink">Waiting for QA to decide.</p>;

/** The decision that was taken back, if this lot is here to have its QC edited. */
async function earlier(lotId: string, stage: "IQC" | "FIRST_QC" | "PDI") {
  const last = await db.qcInspection.findFirst({ where: { lotId, stage }, orderBy: { inspectedAt: "desc" } });
  return last?.reopenedAt ? last : null;
}
const Editing = ({ was }: { was: NonNullable<Awaited<ReturnType<typeof earlier>>> }) => (
  <p className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn-ink">
    You are editing QC {was.reportNumber}. Before: {was.decision === "REJECTED" ? "rejected" : was.decision === "DEVIATED" ? "accepted on deviation" : Number(was.failQty ?? 0) > 0 ? `${n(Number(was.passQty))} passed, ${n(Number(was.failQty))} failed` : "accepted"}{was.remarks ? ` (${was.remarks})` : ""}.
  </p>
);

async function Inward({ row, back, mayCheck }: { row: QcRow; back: string; mayCheck: boolean }) {
  const lot = await db.lot.findUniqueOrThrow({
    where: { lotNumber: row.lotNumber! },
    include: { item: true, grnLine: { include: { grn: { include: { po: true, lines: { include: { lots: { where: { parentLotId: null }, include: { item: true } } } } } } } } },
  });
  const grn = lot.grnLine?.grn, others = (grn?.lines ?? []).flatMap((l) => l.lots).filter((l) => l.id !== lot.id);
  const was = await earlier(lot.id, "IQC"), val = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
  const needsCoa = !grn?.coaUrl && !was?.coaUrl && (grn?.po.segment === "AUTOMOTIVE" || lot.item.requiresCoa);
  return (
    <DetailView accent back={back} backLabel={labelOf(back, "Back to IQC")} title={<>{mayCheck ? "Inspect" : "Received lot"} <Mono>{lot.lotNumber}</Mono></>} subtitle={`${lot.item.code} ${lot.item.name}`}
      right={<Badge tone={row.automotive ? "info" : "neutral"}>{row.automotive ? "Automotive" : "Non-auto"}</Badge>}>
      <Facts items={[
        ["Supplier", row.from], ["Quantity", `${n(row.qty)} ${row.uom}`], ["Supplier lot / heat no.", lot.supplierLotNo], ["Make", lot.make],
        ["PO", grn?.po.poNumber], ["GRN", grn?.grnNumber ?? row.ref], ["Received", day(lot.receivedAt)], ["COA", <CoaRef key="coa" value={was?.coaUrl ?? grn?.coaUrl} />],
      ]} />
      {was && <Editing was={was} />}
      {others.length > 0 && (
        <p className="text-sm text-ink-2">Also on {grn!.grnNumber}: {others.map((o, i) => (
          <span key={o.id}>{i > 0 && ", "}{o.qcStatus === "PENDING_QC" ? <Link href={checkHref("inward", o.lotNumber)} scroll={false} className="font-semibold text-accent underline">{o.item.code}</Link> : `${o.item.code} (${o.qcStatus.toLowerCase()})`}</span>
        ))}</p>
      )}
      {!mayCheck ? <WithQa /> : <Form key={lot.id} action={decideInward} className="space-y-4">
        <FromField back={back} />
        <input type="hidden" name="lotId" value={lot.id} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <ExplainField word="MFI (g/10min)"><label className="text-[13px]">MFI (g/10min)<input name="mfi" type="number" step="any" defaultValue={val(was?.mfi)} className={inputCls} /></label></ExplainField>
          <ExplainField word="Moisture %"><label className="text-[13px]">Moisture %<input name="moisture" type="number" step="any" defaultValue={val(was?.moisturePct)} className={inputCls} /></label></ExplainField>
          <label className="text-[13px]">Density (g/cm³)<input name="density" type="number" step="any" defaultValue={val(was?.density)} className={inputCls} /></label>
          <label className="text-[13px]">Tensile (MPa)<input name="tensile" type="number" step="any" defaultValue={val(was?.tensile)} className={inputCls} /></label>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-[13px]">{grn?.coaUrl || was?.coaUrl ? "Replace the COA (optional)" : "Attach the supplier's COA"}{needsCoa && <b className="text-danger-ink"> (required to release)</b>}
            <FileField name="coaFile" label="COA file" />
          </label>
          <label className="text-[13px]">or certificate reference<input name="coaUrl" placeholder="e.g. COA-PP-H2231" className={inputCls} /></label>
        </div>
        <label className="block text-[13px]">Remarks <span className="text-ink-3">(required to reject, to accept on deviation, or when any test above is left empty)</span><input name="remarks" defaultValue={was?.remarks ?? undefined} className={inputCls} /></label>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <button name="decision" value="APPROVED" className={btnOkCls}>Approve</button>
          <button name="decision" value="DEVIATED" className={btnWarnCls}>Accept on deviation</button>
          <button name="decision" value="REJECTED:RETURN" disabled={!grn} className={`${btnDangerCls} disabled:opacity-40`}>Reject, return to supplier</button>
          <button name="decision" value="REJECTED:SCRAP" className={btnDangerCls}>Reject, scrap</button>
        </div>
      </Form>}
    </DetailView>
  );
}

async function Rejected({ row, user, back }: { row: QcRow; user: HomeUser; back: string }) {
  const l = (await rejectedLots()).find((x) => x.lotNumber === row.lotNumber)!;
  const tests = l.qc ? ([["MFI", l.qc.mfi, "g/10min"], ["Moisture", l.qc.moisturePct, "%"], ["Density", l.qc.density, "g/cm³"], ["Tensile", l.qc.tensile, "MPa"]] as const).filter(([, v]) => v !== null) : [];
  const canReturn = can(user, "rtv.manage"), canScrap = can(user, "qc.inspect"), marked = row.status === "To send back";
  return (
    <DetailView accent back={back} backLabel={labelOf(back, "Back to IQC")} title={<>Rejected lot <Mono>{l.lotNumber}</Mono></>} subtitle={`${l.itemCode} ${l.itemName}`} right={<Badge tone="danger">{row.status}</Badge>}>
      <Facts items={[
        ["Supplier", l.supplier], ["Left in stock", `${n(l.onHand)} ${l.uom}`], ["Supplier lot / heat no.", l.supplierLotNo], ["GRN", l.grnNumber],
        ["Why it was rejected", l.qc?.remarks?.trim() || "No remarks"], ["Inspector", l.qc?.inspector], ["Rejected on", l.qc ? day(l.qc.decidedAt) : null],
        ["Test results", tests.length ? tests.map(([k, v, u]) => `${k} ${v} ${u}`).join(", ") : "None recorded"],
      ]} />
      {canReturn && (
        <Form action={sendBack} className="space-y-3">
          <h3 className="text-sm font-semibold">Return to the supplier</h3>
          <input type="hidden" name="lot" value={l.lotNumber} />
          <div className="grid gap-3 md:grid-cols-[10rem_minmax(0,1fr)]">
            <label className="text-[13px]">Quantity ({l.uom})<input name="qty" type="number" step="any" min="0" max={l.onHand} defaultValue={l.onHand} required className={inputCls} /></label>
            <label className="text-[13px]">Reason on the debit note<input name="reason" required defaultValue={l.suggestedReason} className={inputCls} /></label>
          </div>
          <button className={btnCls} disabled={!l.supplier}>Return and create debit note</button>
        </Form>
      )}
      {!canReturn && (marked
        ? <p className="rounded-lg bg-info-bg px-3 py-2 text-sm text-info-ink">Marked for return to {l.supplier ?? "the supplier"}. The store sends it back with a debit note.</p>
        : canScrap && (
          <Form action={markForReturn} className="space-y-3">
            <h3 className="text-sm font-semibold">Return to the supplier</h3>
            <input type="hidden" name="lot" value={l.lotNumber} />
            <p className="text-sm text-ink-2">All {n(l.onHand)} {l.uom} goes back to {l.supplier ?? "the supplier"}. It stays in stock until the store raises the debit note.</p>
            <button className={btnCls} disabled={!l.supplier}>Return to supplier</button>
          </Form>
        ))}
      {canScrap && (
        <Form action={scrapRejected} className="space-y-3 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Scrap it instead</h3>
          <input type="hidden" name="lot" value={l.lotNumber} />
          <label className="block text-[13px]">Note (optional)<input name="scrapReason" className={inputCls} /></label>
          <button className={btnDangerCls}>Scrap all {n(l.onHand)} {l.uom}</button>
        </Form>
      )}
    </DetailView>
  );
}

async function PressRejects({ bookingId, row, back, mayCheck }: { bookingId: string; row: QcRow; back: string; mayCheck: boolean }) {
  const p = (await pendingScrap()).find((x) => x.bookingId === bookingId)!;
  const booking = await db.productionBooking.findUniqueOrThrow({ where: { id: p.bookingId }, select: { id: true, bookingNumber: true } });
  const regrind = await canRegrind(db, { id: "", supplierLotNo: booking.bookingNumber });
  return (
    <DetailView accent back={back} backLabel={labelOf(back, "Back to First QC")} title={<>Press rejects of <Mono>{p.bookingNumber}</Mono></>} subtitle={p.part} right={<Badge tone="danger">{`${n(p.remaining)} to decide`}</Badge>}>
      <Facts items={[["Machine", p.machine], ["Booked", day(row.since)], ["Rejected", `${n(p.rejectParts)} parts`], ["Part weight", `${n(p.partWeightG)} g`]]} />
      {mayCheck ? <PressSplit action={decidePressRejects} bookingId={p.bookingId} qty={p.remaining} noRegrind={regrind.ok ? undefined : regrind.why} /> : <WithQa />}
    </DetailView>
  );
}

const PARTS = {
  firstqc: { title: "First QC of", back: "Back to First QC", action: checkMoulded, passTo: "go to WIP staging, for the store to count, label and bin" },
  finalqc: { title: "Final QC of", back: "Back to Final QC", action: checkAssembled, passTo: "stay at assembly, passed, for the store to put away in WIP or move to FG" },
  pdi: { title: "PDI of", back: "Back to PDI", action: checkBeforeDispatch, passTo: "are released where they are, ready to dispatch" },
} as const;

async function Parts({ row, tab, back, mayCheck }: { row: QcRow; tab: Exclude<CheckTab, "inward">; back: string; mayCheck: boolean }) {
  const t = PARTS[tab];
  const lot = await db.lot.findUniqueOrThrow({
    where: { lotNumber: row.lotNumber! },
    include: { demandLine: { include: { customer: true } }, inspections: { orderBy: { inspectedAt: "desc" }, take: 1 } },
  });
  const [booking, regrind, size] = await Promise.all([
    db.productionBooking.findFirst({ where: { OR: [{ fgLotId: lot.id }, { bookingNumber: lot.supplierLotNo }] }, include: { machine: true } }), canRegrind(db, lot), boxSizeOf(lot.itemId),
  ]);
  const was = tab === "finalqc" ? null : await earlier(lot.id, TAB_STAGE[tab]);
  // PDI covers the lot and any packs Count & label once split it into: every box of theirs in the FG store.
  const boxes = tab === "pdi" ? (await db.fgBox.findMany({
    where: { status: "IN_STOCK", dispatchId: null, OR: [{ lotId: lot.id }, { lot: { parentLotId: lot.id, pdiStatus: { in: ["PENDING", "HOLD"] } } }] },
    orderBy: { boxCode: "asc" }, select: { boxCode: true, qty: true, location: { select: { code: true, type: true, rack: true, store: true } } },
  })).filter((b) => b.location.type === "STORAGE" && storeOfLocation(b.location) !== "WIP") : [];
  const held = tab === "finalqc" && lot.pdiStatus === "HOLD", boxed = boxes.reduce((a, b) => a + b.qty, 0);
  return (
    <DetailView accent back={back} backLabel={labelOf(back, t.back)} title={<>{t.title} <Mono>{lot.lotNumber}</Mono></>} subtitle={`${row.code} ${row.name}`} right={<Badge tone={row.tone}>{row.status}</Badge>}>
      <Facts items={[
        ["Quantity", `${n(row.qty)} ${row.uom}`], ["Booking", booking?.bookingNumber ?? lot.supplierLotNo], ["Machine and shift", booking ? `${booking.machine.code}, shift ${booking.shift}` : null],
        ["Moulded", day(booking?.producedAt ?? lot.receivedAt)], ["Made for", lot.demandLine ? `${lot.demandLine.customer.name}, due ${day(lot.demandLine.dueDate)}` : "No customer order"],
        ...(tab === "pdi" ? [["Bin", row.from], ["In boxes", boxes.length ? <>{n(boxed)} parts <span className="block text-xs font-normal text-ink-3">{boxSizes(boxes)}</span></> : "None yet"], ["Loose", `${n(Math.max(0, row.qty - boxed))} parts`]] as [string, React.ReactNode][] : booking ? [["Rejected at the press", `${n(booking.rejectParts)} parts`]] as [string, React.ReactNode][] : []),
        ...(tab === "pdi" && boxes.length === 0 ? [["Box size", boxFact(size, row.qty)]] as [string, React.ReactNode][] : []),
        ...(lot.pdiNote ? [["Note", lot.pdiNote]] as [string, React.ReactNode][] : []),
      ]} />
      {was && <Editing was={was} />}
      {held ? <p className="text-sm text-danger-ink">This lot is on hold, so it can&apos;t be checked here.</p>
        : !mayCheck ? <WithQa />
        : tab === "pdi" ? <PdiSample key={lot.id} action={t.action} hold={holdAtPdi} lotNumber={lot.lotNumber} qty={row.qty} noRegrind={regrind.ok ? undefined : regrind.why}
          boxes={boxes.map((b) => ({ code: b.boxCode, qty: b.qty, bin: b.location.code }))} />
        : <PartsCheck key={lot.id} from={returnTo(back)} action={t.action} lotNumber={lot.lotNumber} qty={row.qty} partial={tab === "finalqc"} noRegrind={regrind.ok ? undefined : regrind.why} passTo={t.passTo} size={size} />}
    </DetailView>
  );
}
