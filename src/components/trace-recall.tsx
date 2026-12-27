"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { FlowBar } from "@/components/trace/flow-bar";
import { traceButton } from "@/components/trace/trace-button";
import { Badge } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { DataTable, type Column } from "@/components/ui/data-table";
import { usePrinting } from "@/components/use-printing";
import { useSort } from "@/components/use-sort";
import type { SortBy } from "@/lib/sort";
import { traceHref } from "@/lib/trace";
import { pageOf, recallFigures, recallGroups, type RecallLot, type RecallProduct, type RecallSource, type Show } from "@/lib/trace-recall";

const n = (x: number) => x.toLocaleString("en-IN");
const many = (k: number, one: string) => `${n(k)} ${one}${k === 1 ? "" : "s"}`;
const LABELS = { selected: (k: number) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const SHOW: [Show, string][] = [["all", "All lots"], ["open", "Not shipped"], ["shipped", "Shipped"]];
const CHIPS = 4; // more material lots than this are picked from a list
const linkCls = "font-mono font-semibold text-primary-ink hover:underline";

const LOT_SORT: SortBy<RecallLot> = {
  lot: { of: (r) => r.lot, first: "asc" }, run: { of: (r) => r.run, first: "desc" }, qty: { of: (r) => r.qty, first: "desc" }, status: { of: (r) => r.chip, first: "asc" }, where: { of: (r) => r.where, first: "asc" },
};

/** The lots of one product, a page at a time; all of them on paper. */
function Lots({ lots, part, src, printing }: { lots: RecallLot[]; part: string; src: number | null; printing: boolean }) {
  const [page, setPage] = useState(0), router = useRouter();
  // Through regrind only, for the material lot that was picked (or for every one it came from).
  const viaRegrind = (r: RecallLot) => (src === null ? r.regrind.length === r.src.length : r.regrind.includes(src));
  const columns: Column<RecallLot>[] = [
    { key: "lot", header: "FG lot", mono: true, card: "code", cell: (r) => <Link href={traceHref(r.lot)} onClick={(e) => e.stopPropagation()} className={linkCls}>{r.lot}</Link> },
    { key: "run", header: "Run", mono: true, card: "meta", cell: (r) => <>{r.run}{viaRegrind(r) && <span className="block font-sans text-sm font-normal text-ink-3">through regrind</span>}</> },
    { key: "qty", header: "Qty", align: "right", card: "meta", cell: (r) => <>{n(r.qty)}<span className="md:hidden"> parts</span></> },
    { key: "status", header: "Status", card: "badge", cell: (r) => <Badge tone={r.tone}>{r.chip}</Badge> },
    { key: "where", header: "Where now", card: "title", cell: (r) => <span className="block py-1.5 text-sm font-normal whitespace-normal text-ink-2">{r.where}{r.customers.length > 0 && <span className="block text-sm text-ink-3">{r.customers.join(", ")}</span>}</span> },
  ];
  const t = useSort(lots, columns, LOT_SORT), p = pageOf(t.sorted, page, printing ? Math.max(lots.length, 1) : undefined);
  return (
    <div className="px-3 pb-3">
      <DataTable rows={p.rows} rowId={(r) => r.lot} columns={t.columns} sort={t.sort} caption={`Lots of ${part}`} labels={LABELS} onOpen={(r) => router.push(traceHref(r.lot))}
        footer={
          <div className="flex items-center gap-2 border-t border-line px-3 py-2 text-sm text-ink-3 print:hidden">
            <span className="mr-auto">Showing {n(p.from)}–{n(p.to)} of {n(lots.length)}</span>
            {p.last > 0 && <>
              <Button variant="secondary" size="icon" aria-label="Previous page" disabled={p.at === 0} onClick={() => setPage(p.at - 1)}><ChevronLeft size={18} aria-hidden /></Button>
              <Button variant="secondary" size="icon" aria-label="Next page" disabled={p.at === p.last} onClick={() => setPage(p.at + 1)}><ChevronRight size={18} aria-hidden /></Button>
            </>}
          </div>
        } />
    </div>
  );
}

/**
 * What a recall reached, short enough for one screen: the products, each opening to its lots five at a time. It can be narrowed to one
 * material lot, to what has or hasn't shipped, or by typing. The printed report ignores all of that and lists every lot.
 */
export function RecallList({ sources, products, lots, children }: { sources: RecallSource[]; products: RecallProduct[]; lots: RecallLot[]; children?: React.ReactNode }) {
  const printing = usePrinting();
  const [srcPick, setSrc] = useState<number | null>(null), [showPick, setShow] = useState<Show>("all"), [qTyped, setQ] = useState("");
  const [openPick, setOpen] = useState<string | null | undefined>(undefined); // undefined: nothing clicked yet
  const src = printing ? null : srcPick, show = printing ? "all" : showPick, q = printing ? "" : qTyped;
  const k = useMemo(() => recallFigures(lots, src), [lots, src]);
  const { count, groups } = useMemo(() => recallGroups(products, lots, { src, show, q }), [products, lots, src, show, q]);
  const open = openPick === undefined && groups.length === 1 ? groups[0].code : openPick;
  const one = sources.length === 1 ? sources[0] : src !== null ? sources[src] : null;
  const pill = (on: boolean) => cn("inline-flex min-h-11 cursor-pointer items-center gap-1.5 px-3.5 text-sm font-medium transition-colors duration-150 motion-reduce:transition-none", on ? "bg-primary text-on-primary" : "bg-surface hover:bg-primary-soft");

  return (
    <>
      {/* Nothing was made from it: the message below says so, and a row of zeros would only look broken. */}
      {lots.length > 0 && (
        <div className="flex flex-col gap-2">
          <FlowBar label="Parts made from it" parts={[{ key: "shipped" as const, label: k.shipped ? `shipped to ${many(k.customers, "customer")}` : "shipped", qty: k.shipped }, { key: "store" as const, label: "not shipped", qty: k.here }].filter((x) => x.qty > 0)} />
          <p className="text-[15px] text-ink-2">{many(k.products, "product")} · {many(k.lots, "lot")} · {many(k.runs, "run")} · {n(k.holdable)} can still be held</p>
        </div>
      )}
      {children}

      {sources.length > 0 && (
        <div className="flex flex-col gap-2 text-sm">
          <div className={cn("flex flex-wrap items-center gap-2 print:hidden", sources.length === 1 && "hidden")}>
            <span className="text-ink-2">Material lot:</span>
            {sources.length > CHIPS ? (
              <select aria-label="Material lot" value={srcPick ?? ""} onChange={(e) => setSrc(e.target.value === "" ? null : Number(e.target.value))} className="min-h-11 max-w-full rounded-[10px] border border-border-strong bg-surface px-2 text-base text-ink">
                <option value="">All {sources.length} lots</option>
                {sources.map((s, i) => <option key={s.lot} value={i}>{s.lot} · {s.item} · {s.left} left</option>)}
              </select>
            ) : (
              <>
                {sources.length > 1 && <button type="button" aria-pressed={src === null} onClick={() => setSrc(null)} className={cn(pill(src === null), "rounded-md")}>All {sources.length} lots</button>}
                {sources.length > 1 && sources.map((s, i) => <button key={s.lot} type="button" aria-pressed={src === i} onClick={() => setSrc(i)} className={cn(pill(src === i), "rounded-md")}><span className="font-mono">{s.lot}</span> · {s.left} left</button>)}
              </>
            )}
          </div>
          {(printing ? sources : one ? [one] : []).map((s) => (
            <div key={s.lot} className="flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-[10px] bg-surface px-3.5 py-3 text-ink-2">
              <b className="font-mono font-semibold">{s.lot}</b><Badge tone={s.tone}>{s.chip}</Badge><span>{s.item}</span><span>Heat <Link href={traceHref(s.heat)} className={linkCls}>{s.heat}</Link></span>
              {s.grn && <Link href={traceHref(s.grn)} className={linkCls}>{s.grn}</Link>}<span>{s.left} left{s.bins && ` in ${s.bins}`}</span>
            </div>
          ))}
        </div>
      )}

      {lots.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {SHOW.map(([key, label]) => <button key={key} type="button" aria-pressed={show === key} onClick={() => setShow(key)} className={cn(pill(show === key), "rounded-full")}>{label} <span className="font-mono">{n(count[key])}</span></button>)}
            <label className="flex min-h-11 w-full items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-3 focus-within:outline-2 focus-within:outline-focus sm:ml-auto sm:w-72">
              <Search size={16} aria-hidden className="flex-none text-ink-3" />
              <input type="search" aria-label="Filter part, lot or customer" placeholder="Filter part, lot or customer" value={qTyped} onChange={(e) => setQ(e.target.value)} className="h-10 w-full min-w-0 bg-transparent text-base placeholder:text-ink-3 outline-none!" />
            </label>
          </div>
          <div role="region" aria-label="Products" className={cn("flex flex-col gap-2 lg:relative lg:min-h-64 lg:flex-[1_0_0px] lg:overflow-y-auto lg:overscroll-contain print:flex-none print:overflow-visible", groups.length > 8 && "max-lg:max-h-[min(70dvh,44rem)] overflow-y-auto overscroll-contain pr-1 print:max-h-none")}>
            {groups.map((g) => {
              const on = printing || open === g.code;
              return (
                <div key={g.code} className={"flex-none rounded-[10px] bg-surface"}>
                  <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : g.code)} className="flex min-h-14 w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 rounded-[10px] px-3.5 py-3 text-left transition-colors duration-150 hover:bg-primary-soft motion-reduce:transition-none">
                    <ChevronRight size={16} strokeWidth={2.5} aria-hidden className={cn("flex-none print:hidden", on && "rotate-90")} />
                    <span className="flex min-w-0 flex-[1_1_200px] flex-col">
                      <span className="text-[15px] font-semibold [overflow-wrap:anywhere]"><span className="font-mono">{g.code}</span>{g.name !== g.code && ` · ${g.name}`}</span>
                      <span className="text-sm text-ink-2">{g.customers.length ? `${g.customers.slice(0, 3).join(", ")}${g.customers.length > 3 ? ` +${g.customers.length - 3} more` : ""}` : "Not packed for a customer yet"}</span>
                    </span>
                    <span className="min-w-16 text-sm text-ink-2">{many(g.lots.length, "lot")}</span>
                    {g.shipped > 0 && <Badge tone="ok">{n(g.shipped)} shipped</Badge>}
                    {g.here > 0 && <Badge tone="warn">{n(g.here)} not shipped</Badge>}
                  </button>
                  {on && <Lots key={`${src}|${show}`} lots={g.lots} part={g.code} src={src} printing={printing} />}
                </div>
              );
            })}
            {groups.length === 0 && (
              <div className="flex flex-wrap items-center gap-x-2 rounded-[10px] bg-surface px-3.5 py-2">
                <p className="text-[15px]">{q.trim() ? "No lots match what you typed." : show === "shipped" ? "No shipped lots." : show === "open" ? "No lots that haven't shipped." : "No lots made from this material lot."}</p>
                <button type="button" onClick={() => { setShow("all"); setQ(""); setSrc(null); }} className={traceButton("text")}>Show all lots</button>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
