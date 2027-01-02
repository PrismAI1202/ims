import { binChoices } from "@/lib/bin-order";
import { checkHref, qualityTabs } from "@/lib/quality-tabs";
import { latestReports, qcReports, STAGE_LABEL, type QcStageKey } from "@/server/services/quality";
import Link from "next/link";
import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { returnSourceLabel, storeOfLocation, type StoreDef } from "@/lib/stores";
import { defaultPackSize, stageOf, waitingOf } from "@/lib/staging";
import { assemblyPartsOf, passedAfterAssembly } from "@/server/services/assembly-parts";
import { stagingFor } from "@/server/services/stores";
import { btnCls, Flash } from "@/components/flash";
import { Badge, Mono } from "@/components/ui";
import { Facts } from "../quality/check";
import { onDeviation, takenOut } from "../quality/report";
import { headerBtnCls, ScrollArea } from "@/components/ui";
import { DetailView } from "@/components/detail-view";
import { CountLabelForm, StagingTable, type LabelLot, type StagingItem } from "@/components/stores-staging";
import type { HomeUser } from "@/components/home/types";
import { countAndLabelAction } from "./actions";
import { ReceiveReturnForm } from "./returns-section";

/**
 * Staging is the store's backlog: everything coming in (from suppliers after GRN, or back from the shop floor) waits here until QA
 * has decided and the store has counted it, labelled it (one label per pack) and put it in a bin of this store.
 */
export async function StagingSection({ user, store, sp }: {
  user: HomeUser; store: StoreDef; sp: { error?: string; ok?: string; label?: string; new?: string; qa?: string };
}) {
  const base = `/stock?store=${store.key}&view=staging`;
  // Opening a check in Quality from here comes back here: its back link and its save.
  const inQuality = (tab: Parameters<typeof checkHref>[0], lot: string) => `${checkHref(tab, lot)}&from=${encodeURIComponent(base)}`;
  const [rows, bins, held] = await Promise.all([
    stagingFor(store.kind),
    db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE" } }, select: { location: { select: { code: true } }, lot: { select: { item: { select: { code: true } } } } } }),
  ]);
  // Moulded parts whose BOM adds something at assembly can't skip to FG.
  const [adds, assembled] = store.kind === "WIP" ? await Promise.all([assemblyPartsOf(rows.map((r) => r.itemId)), passedAfterAssembly(rows.map((r) => r.lotId))]) : [new Map<string, never>(), new Set<string>()];
  const canStore = can(user, "stock.transfer");
  // Moulded parts are checked under First QC, everything else under IQC; a done check opens its report.
  const tabs = canView(user, "quality") ? qualityTabs(user.permissions) : [];
  const checkOf = (r: { category: string }) => (r.category === "FG" ? "firstqc" as const : "inward" as const);
  const mayCheck = (r: { category: string }) => (r.category === "FG" ? tabs.includes("firstqc") : can(user, "qc.inspect") && tabs.includes("inward"));
  const reports = await latestReports(rows.map((r) => r.lotNumber));
  const canRtv = can(user, "rtv.manage") && canView(user, "quality");
  const canApprove = can(user, "stock.adjust");
  const canPo = canView(user, "orders"), canGrn = canView(user, "grn");
  const takesReturns = store.kind === "REGRIND" || store.kind === "RM";
  const now = new Date();

  const items: StagingItem[] = rows.map((r) => {
    const stage = stageOf(store.kind, { qc: r.qc, count: r.count, returned: !!r.returnSource });
    const next: StagingItem["next"] =
      r.qc === "PENDING_QC" ? (mayCheck(r) ? { kind: "qc", label: "Do QC", href: inQuality(checkOf(r), r.lotNumber) } : { kind: "wait", label: "Waiting for QC" })
      : r.qc === "REJECTED" ? (canRtv ? { kind: "rtv", label: "Send back", href: inQuality("inward", r.lotNumber) } : { kind: "rtv", label: "Rejected" })
      : r.count === "SUBMITTED" ? (canApprove ? { kind: "approve", label: "Confirm count", href: `/stock?store=${store.key}&view=bins&bin=${encodeURIComponent(r.locationCode)}` } : { kind: "wait", label: "Count to confirm" })
      : { kind: "count", label: store.kind === "REGRIND" ? "Weigh & label" : "Count & label" };
    // Each step opens its record where the viewer may: the PO, the GRN, QA's answer (a panel here, so the store stays on its staging), then Count & label (or the older count to confirm).
    const step = (name: string): string | null => {
      const lot = encodeURIComponent(r.lotNumber);
      switch (name) {
        case "PO": return r.poId && canPo ? `/purchase/${r.poId}` : null;
        case "GRN": return r.grnNumber && canGrn ? `/grn?store=${store.key}&q=${encodeURIComponent(r.grnNumber)}` : null;
        case "IQC": case "QA": case "First QC": return `${base}&qa=${lot}`;
        case "Count": case "Weigh": case "Label":
          return r.count === "SUBMITTED" ? (canApprove ? `/stock?store=${store.key}&view=bins&bin=${encodeURIComponent(r.locationCode)}` : null) : next.kind === "count" && canStore ? `${base}&label=${lot}` : null;
        default: return null;
      }
    };
    return {
      links: stage.steps.map(step),
      lotNumber: r.lotNumber, itemCode: r.itemCode, itemName: r.itemName, category: r.category, uom: r.uom, qty: r.qty, stage, next,
      from: r.returnSource ? `Return · ${returnSourceLabel(r.returnSource)}` : r.supplier ?? "In-house",
      fromSub: r.returnSource ? "" : [r.poNumber, r.grnNumber].filter(Boolean).join(" · "),
      waiting: waitingOf(r.receivedAt, now),
    };
  });

  // The Count & label panel: the lots ticked (only released ones), each with the bins of this store, those holding the item first.
  // The WIP store's lots are either put away in WIP or released to the FG store: two lists, never one mixed list.
  const storeBins = bins.filter((b) => storeOfLocation(b) === store.kind);
  const fgBins = store.kind === "WIP" ? bins.filter((b) => storeOfLocation(b) === "FG") : [];
  const inBins = held.map((h) => ({ bin: h.location.code, item: h.lot.item.code }));
  const wanted = (sp.label ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const toLabel: LabelLot[] = rows.filter((r) => wanted.includes(r.lotNumber) && (r.qc === "APPROVED" || r.qc === "DEVIATED") && r.count !== "SUBMITTED").map((r) => {
    const ordered = binChoices(storeBins, r.itemCode, inBins);
    return {
      lotNumber: r.lotNumber, itemCode: r.itemCode, itemName: r.itemName, category: r.category, uom: r.uom, qty: r.qty,
      // Moulded parts reach WIP and FG staging loose; they are boxed later (Finished goods › Pack), so the lot stays one lot.
      ...(store.kind === "WIP" || store.kind === "FG" ? { pack: r.qty, whole: true } : { pack: defaultPackSize(r.uom, r.qty, { packSize: r.packSize, regrind: store.kind === "REGRIND" }) }),
      supplier: r.returnSource ? `Return · ${returnSourceLabel(r.returnSource)}` : r.supplier ?? "In-house", make: r.make, receivedAt: r.receivedAt.toISOString(),
      bins: ordered,
      suggested: ordered[0]?.code ?? null,
      ...(store.kind === "WIP" && (adds.has(r.itemId) && !assembled.has(r.lotId) ? { adds: adds.get(r.itemId)!.map((a) => a.name).join(", ") } : { release: binChoices(fgBins, r.itemCode, inBins) })),
    };
  });

  // QA's answer for one lot, in a panel over staging: what waits, or the report of the check that decided it.
  const qaRow = sp.qa ? rows.find((r) => r.lotNumber === sp.qa) : undefined;
  const qaRef = qaRow && (qaRow.returnSource && qaRow.reportRef?.startsWith("QR-") ? { id: qaRow.reportRef, stage: qaRow.returnSource as QcStageKey } : reports.get(qaRow.lotNumber));
  const qaReport = qaRow && qaRow.qc !== "PENDING_QC" && qaRef ? (await qcReports(qaRef.stage, { id: qaRef.id }))[0] : undefined;
  const qaItem = qaRow && items.find((i) => i.lotNumber === qaRow.lotNumber);
  const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
  const WENT: Record<string, string> = { RETURN: "Return to supplier", SCRAP: "Scrap", REGRIND: "Regrind" };

  const released = items.filter((i) => i.next.kind === "count").length;
  const late = items.filter((i) => i.waiting.late).length;
  const receiving = sp.new === "return" && takesReturns && canStore;
  const labelling = toLabel.length > 0 && canStore;
  return (
    <div className="space-y-4">
      <Flash error={sp.error} ok={sp.ok} />
      {labelling ? (
        // Count & label and receiving take the list's place; "Back to staging list" returns to it.
        <DetailView back={base} backLabel="Back to staging list" accent
          title={`${store.kind === "REGRIND" ? "Weigh" : "Count"} & label · ${toLabel.length} lot${toLabel.length === 1 ? "" : "s"}`}
          subtitle="Count what is there and enter it, set the pack size per label, confirm the bin.">
          <CountLabelForm lots={toLabel} back={base} action={countAndLabelAction} />
        </DetailView>
      ) : qaRow && qaItem ? (
        // QA's answer takes the list's place, like Count & label; "Back to staging list" (or the browser's back) returns to it.
        <DetailView back={base} backLabel="Back to staging list" accent title={`QA · ${qaRow.lotNumber}`} subtitle={`${qaRow.itemCode} ${qaRow.itemName} · ${n(qaRow.qty)} ${qaRow.uom}`}>
          {qaRow.qc === "PENDING_QC" ? (
            <div className="space-y-3 rounded-[14px] bg-white p-4">
              <div className="flex items-center justify-between gap-2"><span className="font-semibold">Waiting for {checkOf(qaRow) === "firstqc" ? "First QC" : "IQC"}</span><Badge tone="warn">Waiting for QC</Badge></div>
              {/* The button sits bottom right, on a bar, as in Count & label. */}
              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
                <p className="mr-auto text-sm text-ink-2">QA hasn&apos;t decided on this lot yet. It has waited {qaItem.waiting.label}. Once QA passes it, it can be counted, labelled and put away here.</p>
                {mayCheck(qaRow) && <Link href={inQuality(checkOf(qaRow), qaRow.lotNumber)} className={btnCls}>Do the check in Quality →</Link>}
              </div>
            </div>
          ) : qaReport ? (
            <div className="space-y-3 rounded-[14px] bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{STAGE_LABEL[qaRef!.stage]} report <Mono>{qaReport.reportNumber ?? ""}</Mono></span>
                <Badge tone={qaReport.decision === "REJECTED" ? "danger" : qaReport.decision === "DEVIATED" || qaReport.fail ? "warn" : "ok"}>{qaReport.decision === "REJECTED" ? "Rejected" : qaReport.decision === "DEVIATED" ? "Passed on deviation" : qaReport.fail ? "Part failed" : "Passed"}</Badge>
              </div>
              <Facts items={[
                ["Checked on", qaReport.at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })], ["Inspector", qaReport.inspector],
                ["Passed", qaReport.pass === null ? "Not recorded" : `${n(qaReport.pass)} ${qaReport.uom}`], ["Failed", qaReport.fail === null ? "Not recorded" : `${n(qaReport.fail)} ${qaReport.uom}`],
                ...onDeviation(qaReport),
                ["Failed went to", qaReport.regrind > 0 && qaReport.scrap > 0 ? `${n(qaReport.regrind)} to regrind, ${n(qaReport.scrap)} to scrap` : qaReport.action ? WENT[qaReport.action] : null],
                ["Remarks", qaReport.remarks], ...takenOut(qaReport),
              ]} />
              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
              <p className="mr-auto text-sm text-ink-2">{qaRow.qc === "REJECTED" ? "Rejected: it goes back to the supplier or to scrap, not into a bin."
                : qaRow.returnSource && qaRow.category === "BOP" ? "These were taken out of parts that failed this check, before the plastic was reground. Count, label and put them away here."
                : qaRow.returnSource ? `This ${store.kind === "REGRIND" ? "regrind" : "lot"} came back from this check (what failed it). ${store.kind === "REGRIND" ? "Weigh" : "Count"}, label and put it away here.`
                : "Passed by QA: count, label and put it away here."}</p>
                {qaItem.next.kind === "count" && canStore && <Link href={`${base}&label=${encodeURIComponent(qaRow.lotNumber)}`} className={btnCls}>{store.kind === "REGRIND" ? "Weigh & label" : "Count & label"}</Link>}
                {qaItem.next.kind === "rtv" && qaItem.next.href && <Link href={qaItem.next.href} className={btnCls}>Send back</Link>}
              </div>
            </div>
          ) : (
            <p className="rounded-[14px] bg-white p-4 text-sm text-ink-2">{qaRow.returnSource && qaRow.reportRef?.startsWith("PB-") ? `This came back from press rejects of ${qaRow.reportRef}, which QA decided on.` : qaRow.qc === "APPROVED" || qaRow.qc === "DEVIATED" ? "Released without a QC report on file (made before reports were kept, or not checked at this stage)." : "No QC report on file for this lot."}</p>
          )}
        </DetailView>
      ) : receiving ? (
        <DetailView back={base} backLabel="Back to staging list" accent title={store.kind === "REGRIND" ? "Receive regrind" : "Receive returned BOPs"}
          subtitle="Into staging, with why it came back and the PO or forecast it was made for.">
          <ReceiveReturnForm store={store} back={base} />
        </DetailView>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="max-w-3xl text-sm text-ink-2">
              {items.length === 0 ? `Nothing is waiting in the ${store.name.toLowerCase()}'s staging.`
                : `${items.length} lot${items.length === 1 ? "" : "s"} in staging, ${released} ready to count and label${late ? `, ${late} waiting over a day` : ""}. Tick released lots to label them together.`}
            </p>
            {takesReturns && canStore && <Link href={`${base}&new=return`} scroll={false} className={headerBtnCls}>{store.kind === "REGRIND" ? "Receive regrind" : "Receive returned BOPs"}</Link>}
          </div>
          <ScrollArea label="Lots in staging"><StagingTable rows={items} base={base} canStore={canStore} /></ScrollArea>
        </>
      )}
    </div>
  );
}
