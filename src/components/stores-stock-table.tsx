"use client";

import Link from "next/link";
import type { FormAction } from "@/lib/action-result";
import { Form } from "@/components/form";
import { Badge } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { TypeTag } from "@/components/mrp-table";
import { cn } from "@/components/ui/cn";

// A store's stock in the planner's table. Bought stores: each item against Min / ROP / Max with what today's plan leaves. WIP and FG:
// each part against what customer POs need in the next 7 days.

const n = (x: number) => (Math.round(x * 1000) / 1000).toLocaleString("en-IN");
const LABELS = { selected: (k: number) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const STATUS = {
  RED: { label: "Below min", tone: "danger", color: "var(--color-danger)" },
  YELLOW: { label: "Near ROP", tone: "warn", color: "#E0A526" },
  GREEN: { label: "Optimal", tone: "ok", color: "var(--color-ok)" },
} as const;

export interface LevelRow {
  itemId: string; code: string; name: string; category: string; uom: string; onHand: number; pendingQc: number;
  min: number; rop: number; max: number; status: "RED" | "YELLOW" | "GREEN"; afterToday: number | null; bins: string[];
}

/** On hand against min..max, with a tick at ROP and one at Min. */
function LevelBar({ r }: { r: LevelRow }) {
  const top = Math.max(r.max, r.onHand, 1);
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  return (
    <span className="block w-40" aria-label={`${n(r.onHand)} of max ${n(r.max)}; min ${n(r.min)}, ROP ${n(r.rop)}`}>
      <span className="relative block h-2.5 rounded-[5px] bg-surface-sunken">
        <span className="absolute inset-y-0 left-0 rounded-[5px]" style={{ width: pct(r.onHand), background: STATUS[r.status].color }} />
        <span className="absolute -inset-y-[3px] w-0.5 bg-ink" style={{ left: pct(r.min) }} />
        <span className="absolute -inset-y-[3px] w-0.5 bg-ink-3" style={{ left: pct(r.rop) }} />
      </span>
      <span className="mt-0.5 block font-mono text-[10px] text-ink-3">min {n(r.min)} · ROP {n(r.rop)} · max {n(r.max)}</span>
    </span>
  );
}

const pill = "inline-flex min-h-9 items-center rounded-[10px] px-3 text-[13px] font-semibold";

export function LevelTable({ rows, binHref, canBuy, regrind }: { rows: LevelRow[]; binHref: string; canBuy: boolean; regrind: boolean }) {
  const columns: Column<LevelRow>[] = [
    {
      key: "item", header: "Item", card: "title",
      cell: (r) => <span className="flex items-center gap-2.5 py-1.5"><TypeTag category={r.category} /><span className="flex flex-col"><span className="font-semibold">{r.code}</span><span className="max-w-64 truncate text-xs font-normal text-ink-3">{r.name}</span></span></span>,
    },
    {
      key: "have", header: "On hand", align: "right", card: "meta",
      cell: (r) => <><span className="text-ink-3 md:hidden">On hand </span><b className="font-mono">{n(r.onHand)}</b> <span className="text-xs text-ink-3">{r.uom}</span>{r.pendingQc > 0 && <span className="block text-xs text-ink-3">+{n(r.pendingQc)} at QC</span>}</>,
    },
    { key: "level", header: "Level", card: "meta", cell: (r) => <LevelBar r={r} /> },
    {
      key: "after", header: "After today", align: "right", card: "meta",
      cell: (r) => r.afterToday === null ? <span className="text-ink-3">—</span>
        : <><span className="text-ink-3 md:hidden">After today </span><span className={cn("font-mono", r.afterToday < r.min ? "font-semibold text-danger-ink" : r.afterToday <= r.rop ? "text-warn-ink" : "")}>{n(Math.round(r.afterToday))}</span></>,
    },
    { key: "status", header: "Status", card: "badge", cell: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
    {
      key: "bin", header: "Bin", card: "meta",
      cell: (r) => r.bins.length ? <Link href={`${binHref}&item=${encodeURIComponent(r.code)}`} className="font-mono text-[13px] font-semibold text-accent">{r.bins.slice(0, 2).join(", ")}{r.bins.length > 2 ? ` +${r.bins.length - 2}` : ""}</Link> : <span className="text-ink-3">—</span>,
    },
    {
      key: "act", header: "", align: "right",
      cell: (r) => r.status !== "GREEN" && canBuy && !regrind
        ? <Link href={`/orders/po/new?item=${encodeURIComponent(r.code)}`} className={cn(pill, r.status === "RED" ? "bg-danger-bg text-danger-ink" : "bg-warn-bg text-warn-ink")}>{r.status === "RED" ? "Raise PO" : "Reorder"}</Link>
        : null,
    },
  ];
  return <DataTable rows={rows} rowId={(r) => r.itemId} columns={columns} caption="Stock" labels={LABELS} empty={<p className="p-6 text-center text-sm text-ink-3">No items match this filter.</p>} />;
}

export interface PartRow {
  itemId: string; code: string; name: string; po: string | null; customer: string | null; onHand: number; need: number;
  pending: number; bins: string[];
}

export function PartsTable({ rows, store, binHref, can, flag, back }: {
  rows: PartRow[]; store: "WIP" | "FG"; binHref: string; back: string; flag: FormAction;
  can: { release: boolean; dispatch: boolean };
}) {
  const columns: Column<PartRow>[] = [
    { key: "part", header: "Part", card: "title", cell: (r) => <span className="flex flex-col py-1.5"><span className="font-semibold">{r.code}</span><span className="max-w-56 truncate text-xs font-normal text-ink-3">{r.name}</span></span> },
    { key: "po", header: "PO", card: "meta", cell: (r) => (r.po ? <span className="flex flex-col"><span className="font-mono text-[13px]">{r.po}</span><span className="text-xs text-ink-3">{r.customer}</span></span> : <span className="text-ink-3">—</span>) },
    { key: "have", header: "On hand", align: "right", card: "meta", cell: (r) => <><b className="font-mono">{n(r.onHand)}</b>{r.pending > 0 && <span className="block text-xs text-warn-ink">{n(r.pending)} waiting PDI</span>}</> },
    { key: "need", header: "Need · 7 days", align: "right", card: "meta", cell: (r) => <span className="font-mono">{r.need > 0 ? n(r.need) : "—"}</span> },
    {
      key: "cover", header: "Coverage", card: "meta",
      cell: (r) => {
        if (r.need <= 0) return <span className="text-ink-3">No orders due</span>;
        const pct = Math.min(100, Math.round((r.onHand / r.need) * 100));
        return <span className="flex w-32 items-center gap-2"><span className="h-2 flex-1 rounded bg-surface-sunken"><span className={cn("block h-2 rounded", pct >= 100 ? "bg-ok" : "bg-danger")} style={{ width: `${pct}%` }} /></span><span className="font-mono text-xs">{pct}%</span></span>;
      },
    },
    { key: "status", header: "Status", card: "badge", cell: (r) => (r.need <= 0 ? <Badge tone="neutral">Stock</Badge> : r.onHand >= r.need ? <Badge tone="ok">Covered</Badge> : <Badge tone="danger">Short {n(r.need - r.onHand)}</Badge>) },
    { key: "bin", header: "Bin", card: "meta", cell: (r) => (r.bins.length ? <Link href={`${binHref}&item=${encodeURIComponent(r.code)}`} className="font-mono text-[13px] font-semibold text-accent">{r.bins.slice(0, 2).join(", ")}{r.bins.length > 2 ? ` +${r.bins.length - 2}` : ""}</Link> : "—") },
    {
      key: "act", header: "", align: "right",
      cell: (r) => {
        if (r.need > 0 && r.onHand < r.need) {
          return (
            <Form action={flag} className="inline">
              <input type="hidden" name="code" value={r.code} /><input type="hidden" name="back" value={back} />
              <input type="hidden" name="what" value={`${r.code} is short ${n(r.need - r.onHand)} for ${r.po ?? "orders due"} in the next 7 days (${n(r.onHand)} in ${store}).`} />
              <button className={cn(pill, "bg-danger-bg text-danger-ink")}>Flag to planner</button>
            </Form>
          );
        }
        if (store === "WIP" && r.need > 0 && can.release) return <Link href={`${back.split("&view=")[0]}&view=send`} className={cn(pill, "bg-primary-soft text-ink")}>Release</Link>;
        if (store === "FG" && r.need > 0 && can.dispatch) return <Link href="/orders?new=dispatch" className={cn(pill, "bg-ok-bg text-ok-ink")}>Ready for dispatch</Link>;
        return null;
      },
    },
  ];
  return <DataTable rows={rows} rowId={(r) => r.itemId} columns={columns} caption="Parts in store" labels={LABELS} empty={<p className="p-6 text-center text-sm text-ink-3">Nothing in this store.</p>} />;
}
