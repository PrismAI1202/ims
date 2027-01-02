"use client";

import { useRouter } from "next/navigation";
import type { QcReport, QcRow } from "@/server/services/quality";
import type { SortBy } from "@/lib/sort";
import { waitingOf } from "@/lib/staging";
import { Badge } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useSort } from "@/components/use-sort";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const LABELS = { selected: (k: number) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const Item = ({ code, name }: { code: string; name: string }) => <span className="flex flex-col py-1.5"><span className="font-semibold">{code}</span><span className="text-xs font-normal text-ink-3 md:max-w-56 md:truncate" title={name}>{name}</span></span>;
const day = (d: Date) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

const QUEUE_SORT: SortBy<QcRow> = {
  lot: { of: (r) => r.lotNumber ?? r.ref, first: "asc" }, item: { of: (r) => r.code, first: "asc" }, from: { of: (r) => r.from, first: "asc" }, ref: { of: (r) => r.ref, first: "asc" },
  qty: { of: (r) => r.qty, first: "desc" }, waiting: { of: (r) => -new Date(r.since).getTime(), first: "desc" }, status: { of: (r) => r.status, first: "asc" },
};

/** What waits at one check, longest waiting first. A row opens the check. */
export function QcQueueTable({ rows, base, fromLabel, refLabel, now }: { rows: QcRow[]; base: string; fromLabel: string; refLabel: string; now: Date }) {
  const router = useRouter();
  const columns: Column<QcRow>[] = [
    { key: "lot", header: "Lot", mono: true, card: "code", cell: (r) => r.lotNumber ?? "—" },
    { key: "item", header: "Item", card: "title", cell: (r) => <Item code={r.code} name={r.name} /> },
    { key: "from", header: fromLabel, card: "meta", cell: (r) => <>{r.from}{r.automotive && <> <span className="lg:max-2xl:block"><Badge tone="info">Automotive</Badge></span></>}</> },
    { key: "ref", header: refLabel, mono: true, card: "meta", cell: (r) => r.ref ?? "—" },
    { key: "qty", header: "Quantity", align: "right", card: "meta", cell: (r) => <>{n(r.qty)} <span className="text-xs text-ink-3">{r.uom}</span></> },
    { key: "waiting", header: "Waiting", align: "right", card: "meta", cell: (r) => { const w = waitingOf(new Date(r.since), now); return <span className={w.late ? "font-semibold text-warn-ink" : ""}>{w.label}</span>; } },
    { key: "status", header: "Status", card: "badge", cell: (r) => <Badge tone={r.tone}>{r.status}</Badge> },
  ];
  const t = useSort(rows, columns, QUEUE_SORT, "waiting");
  return (
    <>
      {rows.length > 1 && t.picker}
      <DataTable rows={t.sorted} rowId={(r) => r.key} columns={t.columns} sort={t.sort} caption="Waiting for this check" labels={LABELS}
        onOpen={(r) => router.push(`${base}&lot=${encodeURIComponent(r.key)}`, { scroll: false })}
        empty={<p className="p-6 text-center text-sm text-ink-3">Nothing is waiting here.</p>} />
    </>
  );
}

const WENT: Record<string, string> = { RETURN: "Return to supplier", SCRAP: "Scrap", REGRIND: "Regrind" };
/** "30 regrind, 10 scrap" when the failed parts were split, else the one place they went. */
const wentTo = (r: Pick<QcReport, "regrind" | "scrap" | "action">) => (r.regrind > 0 && r.scrap > 0 ? `${n(r.regrind)} regrind, ${n(r.scrap)} scrap` : r.action ? WENT[r.action] : null);
const outcome = (r: QcReport) => r.edited ? "Edited" : r.decision === "DEVIATED" ? "Passed on deviation" : r.decision === "REJECTED" ? "Rejected" : r.fail ? "Part failed" : "Passed";

const REPORT_SORT: SortBy<QcReport> = {
  report: { of: (r) => r.reportNumber, first: "desc" }, when: { of: (r) => new Date(r.at).getTime(), first: "desc" }, lot: { of: (r) => r.lotNumber, first: "asc" }, item: { of: (r) => r.code, first: "asc" },
  pass: { of: (r) => r.pass, first: "desc" }, fail: { of: (r) => r.fail, first: "desc" }, went: { of: wentTo, first: "asc" }, result: { of: outcome, first: "asc" }, by: { of: (r) => r.inspector, first: "asc" },
};

/** The QC reports of one check, newest first. A row opens the report. */
export function QcReportTable({ rows, base }: { rows: QcReport[]; base: string }) {
  const router = useRouter();
  const columns: Column<QcReport>[] = [
    { key: "report", header: "Report", mono: true, card: "code", cell: (r) => r.reportNumber ?? "—" },
    { key: "when", header: "Date", card: "meta", cell: (r) => day(r.at) },
    { key: "lot", header: "Lot or booking", mono: true, card: "meta", cell: (r) => r.lotNumber },
    { key: "item", header: "Item", card: "title", cell: (r) => <Item code={r.code} name={r.name} /> },
    { key: "pass", header: "Passed", align: "right", card: "meta", cell: (r) => (r.pass === null ? "—" : <>{n(r.pass)}{r.deviated > 0 && <span className="block text-xs text-warn-ink">{n(r.deviated)} on deviation</span>}</>) },
    { key: "fail", header: "Failed", align: "right", card: "meta", cell: (r) => (r.fail === null ? "—" : <span className={r.fail ? "font-semibold text-danger-ink" : ""}>{n(r.fail)}</span>) },
    { key: "went", header: "Failed went to", card: "meta", cell: (r) => wentTo(r) ?? "—" },
    { key: "by", header: "Inspector", card: "meta", cell: (r) => r.inspector ?? "—" },
    { key: "result", header: "Result", card: "badge", cell: (r) => <Badge tone={r.edited ? "neutral" : r.decision === "REJECTED" ? "danger" : r.decision === "DEVIATED" || r.fail ? "warn" : "ok"}>{outcome(r)}</Badge> },
  ];
  const t = useSort(rows, columns, REPORT_SORT, "when");
  return (
    <>
      {rows.length > 1 && t.picker}
      <DataTable rows={t.sorted} rowId={(r) => r.id} columns={t.columns} sort={t.sort} caption="QC reports" labels={LABELS}
        onOpen={(r) => router.push(`${base}&report=${encodeURIComponent(r.id)}`, { scroll: false })}
        empty={<p className="p-6 text-center text-sm text-ink-3">No reports yet.</p>} />
    </>
  );
}
