"use client";

import { useRouter } from "next/navigation";
import type { CustomerDefect, ProductDefect, RejectEvent, SupplierDefect, SupplierLotIssue } from "@/server/services/quality-home";
import { reportHref } from "@/lib/quality-tabs";
import type { SortBy } from "@/lib/sort";
import { Badge } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useSort } from "@/components/use-sort";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 1 });
const day = (d: Date) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const time = (d: Date | null) => (d ? new Date(d).getTime() : null);
const LABELS = { selected: (k: number) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const None = ({ children }: { children: React.ReactNode }) => <p className="p-6 text-center text-sm text-ink-3">{children}</p>;
const Two = ({ a, b }: { a: string; b: string }) => <span className="flex flex-col py-1.5"><span className="font-semibold">{a}</span><span className="text-xs font-normal text-ink-3">{b}</span></span>;
const Long = ({ children }: { children: React.ReactNode }) => <span className="block max-w-72 truncate" title={typeof children === "string" ? children : undefined}>{children}</span>;
const Pct = ({ v }: { v: number | null }) => (v === null ? <>—</> : <span className={v >= 5 ? "font-semibold text-danger-ink" : ""}>{v}%</span>);
/** A figure, with its name beside it on a phone where the table has no headers. */
const Fig = ({ l, children }: { l: string; children: React.ReactNode }) => <><span className="text-ink-3 md:hidden">{l} </span>{children}</>;
const parts = (key: string, header: string): Pick<Column<never>, "key" | "header" | "align" | "card"> => ({ key, header, align: "right", card: "meta" });

const SUPPLIER_SORT: SortBy<SupplierDefect> = {
  supplier: { of: (r) => r.supplier, first: "asc" }, lots: { of: (r) => r.lots, first: "desc" }, rejected: { of: (r) => r.rejected, first: "desc" }, deviated: { of: (r) => r.deviated, first: "desc" },
  pct: { of: (r) => r.failPct, first: "desc" }, returns: { of: (r) => r.returns, first: "desc" }, last: { of: (r) => time(r.lastAt), first: "desc" },
};
export function SupplierTable({ rows }: { rows: SupplierDefect[] }) {
  const router = useRouter();
  const columns: Column<SupplierDefect>[] = [
    { key: "supplier", header: "Supplier", card: "title", cell: (r) => <span className="font-semibold">{r.supplier}</span> },
    { ...parts("lots", "Lots received"), cell: (r) => <Fig l="Lots">{n(r.lots)}</Fig> },
    { ...parts("rejected", "Rejected"), cell: (r) => <Fig l="Rejected">{n(r.rejected)}</Fig> },
    { ...parts("deviated", "Passed on deviation"), cell: (r) => <Fig l="Passed on deviation">{n(r.deviated)}</Fig> },
    { ...parts("pct", "Failed IQC"), card: "badge", cell: (r) => <Pct v={r.failPct} /> },
    { ...parts("returns", "Sent back"), cell: (r) => <Fig l="Sent back">{n(r.returns)}</Fig> },
    { key: "last", header: "Latest problem", card: "meta", cell: (r) => (r.lastAt ? <Long>{r.lastIssue ?? "No remarks"}</Long> : "None") },
  ];
  const t = useSort(rows, columns, SUPPLIER_SORT, "rejected");
  return <>{t.picker}<DataTable rows={t.sorted} rowId={(r) => r.supplierId} columns={t.columns} sort={t.sort} caption="Supplier defects" labels={LABELS}
    onOpen={(r) => router.push(`/dashboard?dive=supplier&row=${r.supplierId}`, { scroll: false })} empty={<None>No lots were received.</None>} /></>;
}

const LOT_SORT: SortBy<SupplierLotIssue> = {
  lot: { of: (r) => r.lotNumber, first: "asc" }, item: { of: (r) => r.code, first: "asc" }, at: { of: (r) => time(r.at), first: "desc" }, qty: { of: (r) => r.qty, first: "desc" },
  why: { of: (r) => r.remarks, first: "asc" }, status: { of: (r) => r.status, first: "asc" },
};
export function SupplierLotTable({ rows, canOpen }: { rows: SupplierLotIssue[]; canOpen: boolean }) {
  const router = useRouter();
  const columns: Column<SupplierLotIssue>[] = [
    { key: "lot", header: "Lot", mono: true, card: "code", cell: (r) => r.lotNumber },
    { key: "item", header: "Item", card: "title", cell: (r) => <Two a={r.code} b={r.name} /> },
    { key: "at", header: "Checked", card: "meta", cell: (r) => day(r.at) },
    { ...parts("qty", "Quantity"), cell: (r) => <>{n(r.qty)} <span className="text-xs text-ink-3">{r.uom}</span></> },
    { key: "why", header: "Problem", card: "meta", cell: (r) => <Long>{r.remarks ?? "No remarks"}</Long> },
    { key: "status", header: "Result", card: "badge", cell: (r) => <Badge tone={r.status === "Rejected" ? "danger" : "warn"}>{r.status}</Badge> },
  ];
  const t = useSort(rows, columns, LOT_SORT, "at");
  return <>{t.picker}<DataTable rows={t.sorted} rowId={(r) => r.lotNumber} columns={t.columns} sort={t.sort} caption="Lots with a problem" labels={LABELS}
    onOpen={canOpen && rows.some((r) => r.report) ? (r) => { if (r.report) router.push(reportHref("IQC", r.report)); } : undefined} empty={<None>No lots failed IQC in this period.</None>} /></>;
}

export type ProductFocus = "all" | "moulding" | "assembly";
const PRODUCT_SORT: SortBy<ProductDefect> = {
  product: { of: (r) => r.code, first: "asc" }, made: { of: (r) => r.made, first: "desc" }, press: { of: (r) => r.press, first: "desc" }, first: { of: (r) => r.firstQc, first: "desc" }, moulding: { of: (r) => r.press + r.firstQc, first: "desc" },
  final: { of: (r) => r.finalQc, first: "desc" }, pdi: { of: (r) => r.pdi, first: "desc" }, pct: { of: (r) => r.failPct, first: "desc" }, regrind: { of: (r) => r.regrindParts, first: "desc" }, scrap: { of: (r) => r.scrapParts, first: "desc" },
};
export function ProductTable({ rows, focus, dive }: { rows: ProductDefect[]; focus: ProductFocus; dive: string }) {
  const router = useRouter();
  const columns: Column<ProductDefect>[] = [
    { key: "product", header: "Product", card: "title", cell: (r) => <Two a={r.code} b={r.name} /> },
    { ...parts("made", "Moulded"), cell: (r) => <Fig l="Moulded">{n(r.made)}</Fig> },
    ...(focus === "assembly" ? [] : [
      { ...parts("press", "At the press"), cell: (r: ProductDefect) => <Fig l="Press">{n(r.press)}</Fig> },
      { ...parts("first", "First QC"), cell: (r: ProductDefect) => <Fig l="First QC">{n(r.firstQc)}</Fig> },
    ]),
    ...(focus === "moulding" ? [{ ...parts("moulding", "Moulding failures"), cell: (r: ProductDefect) => <Fig l="Failed">{n(r.press + r.firstQc)}</Fig> }] : [{ ...parts("final", "Final QC"), cell: (r: ProductDefect) => <Fig l="Final QC">{n(r.finalQc)}</Fig> }]),
    ...(focus === "all" ? [
      { ...parts("pdi", "PDI"), cell: (r: ProductDefect) => <Fig l="PDI">{n(r.pdi)}</Fig> },
      { ...parts("regrind", "To regrind"), cell: (r: ProductDefect) => <Fig l="Regrind">{n(r.regrindParts)}</Fig> },
      { ...parts("scrap", "To scrap"), cell: (r: ProductDefect) => <Fig l="Scrap">{n(r.scrapParts)}</Fig> },
    ] : []),
    { ...parts("pct", "Failed overall"), card: "badge", cell: (r) => <Pct v={r.failPct} /> },
  ];
  const t = useSort(rows, columns, PRODUCT_SORT, focus === "assembly" ? "final" : focus === "moulding" ? "moulding" : "pct");
  return <>{t.picker}<DataTable rows={t.sorted} rowId={(r) => r.itemId} columns={t.columns} sort={t.sort} caption="Product defects" labels={LABELS}
    onOpen={(r) => router.push(`/dashboard?dive=${dive}&row=${r.itemId}`, { scroll: false })} empty={<None>Nothing was moulded.</None>} /></>;
}

const CUSTOMER_SORT: SortBy<CustomerDefect> = {
  customer: { of: (r) => r.customer, first: "asc" }, regrind: { of: (r) => r.regrindParts, first: "desc" }, kg: { of: (r) => r.regrindKg, first: "desc" }, scrap: { of: (r) => r.scrapParts, first: "desc" },
  pending: { of: (r) => r.pendingParts, first: "desc" }, returns: { of: (r) => r.returns, first: "desc" },
};
export function CustomerTable({ rows }: { rows: CustomerDefect[] }) {
  const router = useRouter();
  const columns: Column<CustomerDefect>[] = [
    { key: "customer", header: "Customer", card: "title", cell: (r) => <span className="font-semibold">{r.customer}</span> },
    { ...parts("scrap", "Parts scrapped"), cell: (r) => <Fig l="Scrap">{n(r.scrapParts)}</Fig> },
    { ...parts("regrind", "Parts reground"), cell: (r) => <Fig l="Regrind">{n(r.regrindParts)}</Fig> },
    { ...parts("kg", "Regrind kg"), cell: (r) => <Fig l="Regrind kg">{n(r.regrindKg)}</Fig> },
    { ...parts("pending", "To decide"), cell: (r) => <Fig l="To decide">{r.pendingParts ? <span className="font-semibold text-warn-ink">{n(r.pendingParts)}</span> : "0"}</Fig> },
    { ...parts("returns", "Returns"), cell: (r) => <Fig l="Returns">{n(r.returns)}</Fig> },
  ];
  const t = useSort(rows, columns, CUSTOMER_SORT, "scrap");
  return <>{t.picker}<DataTable rows={t.sorted} rowId={(r) => r.customerId ?? "none"} columns={t.columns} sort={t.sort} caption="Customer defects" labels={LABELS}
    onOpen={(r) => router.push(`/dashboard?dive=customer&row=${r.customerId ?? "none"}`, { scroll: false })} empty={<None>Nothing was reground or scrapped.</None>} /></>;
}

const STAGE: Record<RejectEvent["stage"], string> = { MOULDING: "At the press", FIRST_QC: "First QC", FINAL_QC: "Final QC", PDI: "PDI", CUSTOMER: "Customer return" };
const WENT = { REGRIND: ["warn", "Regrind"], SCRAP: ["danger", "Scrap"], PENDING: ["info", "To decide"] } as const;
const EVENT_SORT: SortBy<RejectEvent & { id: number }> = {
  at: { of: (r) => time(r.at), first: "desc" }, stage: { of: (r) => STAGE[r.stage], first: "asc" }, who: { of: (r) => r.customer, first: "asc" }, product: { of: (r) => r.code, first: "asc" }, ref: { of: (r) => r.ref, first: "asc" },
  parts: { of: (r) => r.parts, first: "desc" }, kg: { of: (r) => r.kg, first: "desc" }, why: { of: (r) => r.reason, first: "asc" }, went: { of: (r) => WENT[r.action][1], first: "asc" },
};
/** The failures behind one product or customer, newest first. */
export function EventTable({ rows, show }: { rows: RejectEvent[]; show: "customer" | "product" }) {
  const columns: Column<RejectEvent & { id: number }>[] = [
    { key: "at", header: "Date", card: "code", cell: (r) => day(r.at) },
    { key: "stage", header: "Failed at", card: "title", cell: (r) => STAGE[r.stage] },
    show === "customer" ? { key: "who", header: "Customer", card: "meta", cell: (r) => r.customer ?? "No customer order" } : { key: "product", header: "Product", card: "meta", cell: (r) => r.code },
    { key: "ref", header: "Report or booking", mono: true, card: "meta", cell: (r) => r.ref ?? "—" },
    { ...parts("parts", "Parts"), cell: (r) => (r.parts === null ? "—" : n(r.parts)) },
    { ...parts("kg", "Weight kg"), cell: (r) => (r.kg === null ? "—" : n(r.kg)) },
    { key: "why", header: "Problem", card: "meta", cell: (r) => <Long>{r.reason ?? "Not recorded"}</Long> },
    { key: "went", header: "Went to", card: "badge", cell: (r) => <Badge tone={WENT[r.action][0]}>{WENT[r.action][1]}</Badge> },
  ];
  const t = useSort(rows.map((r, id) => ({ ...r, id })), columns, EVENT_SORT, "at");
  return <>{rows.length > 1 && t.picker}<DataTable rows={t.sorted} rowId={(r) => String(r.id)} columns={t.columns} sort={t.sort} caption="Failures" labels={LABELS} empty={<None>No failures in this period.</None>} /></>;
}
