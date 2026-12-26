import { checkHref, qualityTabs, reportHref } from "@/lib/quality-tabs";
import { latestReports } from "@/server/services/quality";
import Link from "next/link";
import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { returnSourceLabel, storeOfLocation, type StoreDef } from "@/lib/stores";
import { defaultPackSize, stageOf, waitingOf } from "@/lib/staging";
import { stagingFor } from "@/server/services/stores";
import { Flash } from "@/components/flash";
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
  user: HomeUser; store: StoreDef; sp: { error?: string; ok?: string; label?: string; new?: string };
}) {
  const base = `/stock?store=${store.key}&view=staging`;
  const [rows, bins, held] = await Promise.all([
    stagingFor(store.kind),
    db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE" } }, select: { location: { select: { code: true } }, lot: { select: { item: { select: { code: true } } } } } }),
  ]);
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
      r.qc === "PENDING_QC" ? (mayCheck(r) ? { kind: "qc", label: "Do QC", href: checkHref(checkOf(r), r.lotNumber) } : { kind: "wait", label: "With QA" })
      : r.qc === "REJECTED" ? (canRtv ? { kind: "rtv", label: "Send back", href: checkHref("inward", r.lotNumber) } : { kind: "rtv", label: "Rejected" })
      : r.count === "SUBMITTED" ? (canApprove ? { kind: "approve", label: "Confirm count", href: `/stock?store=${store.key}&view=bins&bin=${encodeURIComponent(r.locationCode)}` } : { kind: "wait", label: "Count to confirm" })
      : { kind: "count", label: store.kind === "REGRIND" ? "Weigh & label" : "Count & label" };
    // Each step opens its record where the viewer may: the PO, the GRN, the lot in inward QC, then Count & label (or the older count to confirm).
    const step = (name: string): string | null => {
      const lot = encodeURIComponent(r.lotNumber);
      switch (name) {
        case "PO": return r.poId && canPo ? `/purchase/${r.poId}` : null;
        case "GRN": return r.grnNumber && canGrn ? `/grn?store=${store.key}&q=${encodeURIComponent(r.grnNumber)}` : null;
        case "IQC": case "QA": case "First QC": {
          if (r.qc === "PENDING_QC") return mayCheck(r) ? checkHref(checkOf(r), r.lotNumber) : null;
          // Regrind from a check carries that check's report; anything else has its own.
          const report = r.returnSource && r.reportRef?.startsWith("QR-") ? { id: r.reportRef, stage: r.returnSource } : reports.get(r.lotNumber);
          return report && canView(user, "quality") ? reportHref(report.stage, report.id) : null;
        }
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
  const binsWith = new Map<string, Set<string>>();
  const used = new Set<string>();
  for (const h of held) { (binsWith.get(h.lot.item.code) ?? binsWith.set(h.lot.item.code, new Set()).get(h.lot.item.code)!).add(h.location.code); used.add(h.location.code); }
  const wanted = (sp.label ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const toLabel: LabelLot[] = rows.filter((r) => wanted.includes(r.lotNumber) && (r.qc === "APPROVED" || r.qc === "DEVIATED") && r.count !== "SUBMITTED").map((r) => {
    const has = binsWith.get(r.itemCode) ?? new Set<string>();
    const order = (list: typeof bins) => [...list].sort((a, b) => Number(has.has(b.code)) - Number(has.has(a.code)) || Number(used.has(a.code)) - Number(used.has(b.code)) || a.code.localeCompare(b.code));
    const choices = (list: typeof bins) => order(list).map((b) => ({ code: b.code, label: `${b.code}${has.has(b.code) ? ` · holds ${r.itemCode}` : used.has(b.code) ? "" : " · empty"}` }));
    const ordered = order(storeBins);
    return {
      lotNumber: r.lotNumber, itemCode: r.itemCode, itemName: r.itemName, category: r.category, uom: r.uom, qty: r.qty,
      // Moulded parts reach WIP and FG staging loose; they are boxed later (Finished goods › Pack), so the lot stays one lot.
      ...(store.kind === "WIP" || store.kind === "FG" ? { pack: r.qty, whole: true } : { pack: defaultPackSize(r.uom, r.qty, { packSize: r.packSize, regrind: store.kind === "REGRIND" }) }),
      supplier: r.returnSource ? `Return · ${returnSourceLabel(r.returnSource)}` : r.supplier ?? "In-house", make: r.make, receivedAt: r.receivedAt.toISOString(),
      bins: ordered.map((b) => ({ code: b.code, label: `${b.code}${has.has(b.code) ? ` · holds ${r.itemCode}` : used.has(b.code) ? "" : " · empty"}` })),
      suggested: ordered[0]?.code ?? null,
      ...(store.kind === "WIP" && { release: choices(fgBins) }),
    };
  });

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
          subtitle="Enter the physical count, set the pack size per label, confirm the bin.">
          <CountLabelForm lots={toLabel} back={base} action={countAndLabelAction} />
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
