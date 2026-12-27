"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronRight } from "lucide-react";
import { buttonClass } from "./button";
import { cn } from "./cn";
import { Explain } from "@/components/info-tip";

export type Column<T> = {
  key: string; header: string; cell: (row: T) => React.ReactNode; align?: "left" | "right"; mono?: boolean;
  card?: "code" | "title" | "badge" | "meta"; sortable?: boolean;
};
export type BulkAction = { label: string; icon?: React.ReactNode; onRun: (ids: string[]) => void; primary?: boolean };
type Labels = { selected: (n: number) => string; clear: string; selectAll: string; selectRow: (id: string) => string };

/** A row that opens on click is also reachable with Tab and opens with Enter or Space. */
function openKeys<T>(onOpen: ((row: T) => void) | undefined, row: T) {
  if (!onOpen) return {};
  return {
    tabIndex: 0,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault(); onOpen(row);
    },
  };
}

function Tick({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} onClick={(e) => { e.stopPropagation(); onToggle(); }}
      className="flex size-12 flex-none items-center justify-center md:size-10">
      <span className={cn("flex size-[22px] items-center justify-center rounded-md border-2", on ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface")}>
        {on && <Check size={16} strokeWidth={3} aria-hidden />}
      </span>
    </button>
  );
}

function BulkBar({ ids, bulk, labels, onClear }: { ids: string[]; bulk: BulkAction[]; labels: Labels; onClear: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 bg-ink px-3 py-2 text-surface">
      <b className="mr-auto">{labels.selected(ids.length)}</b>
      {bulk.map((a) => (
        <button key={a.label} type="button" onClick={() => a.onRun(ids)}
          className={cn(buttonClass({ variant: a.primary ? "primary" : "secondary", size: "sm" }), !a.primary && "border-ink-3 bg-transparent text-surface hover:bg-transparent")}>
          {a.icon}{a.label}
        </button>
      ))}
      <button type="button" onClick={onClear} className="min-h-10 px-2 underline">{labels.clear}</button>
    </div>
  );
}

export function DataTable<T>({ rows, rowId, columns, caption, onOpen, selectable = false, bulk = [], labels, sort, toolbar, footer, empty, detail, groupOf }: {
  rows: T[]; rowId: (row: T) => string; columns: Column<T>[]; caption: string; onOpen?: (row: T) => void;
  selectable?: boolean; bulk?: BulkAction[]; labels: Labels;
  sort?: { key: string; dir: "asc" | "desc"; onSort: (key: string) => void };
  toolbar?: React.ReactNode; footer?: React.ReactNode; empty?: React.ReactNode;
  detail?: (row: T) => React.ReactNode; // what an opened row shows under itself; nothing when it is closed
  groupOf?: (row: T) => string; // a heading above each run of rows with the same name; the rows come in already grouped
}) {
  const [sel, setSel] = useState<string[]>([]);
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const allOn = rows.length > 0 && sel.length === rows.length;
  const byCard = (k: Column<T>["card"]) => columns.filter((c) => c.card === k);
  const headings = new Map<string, { name: string; n: number }>();
  if (groupOf) {
    let at: { name: string; n: number } | undefined;
    for (const r of rows) { const name = groupOf(r); if (at?.name !== name) { at = { name, n: 0 }; headings.set(rowId(r), at); } at.n++; }
  }
  const heading = (g: { name: string; n: number }) => <>{g.name} <span className="font-normal text-ink-3">{g.n}</span></>;
  const bar = selectable && sel.length > 0 && bulk.length > 0 ? <BulkBar ids={sel} bulk={bulk} labels={labels} onClear={() => setSel([])} /> : null;

  return (
    <div className="min-w-0 overflow-clip rounded-[10px] border border-line bg-surface">
      {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">{toolbar}</div>}

      {/* Laptop */}
      <div className="hidden md:block">
        <div className="overflow-x-auto">
          <table aria-label={caption} className="w-full border-collapse text-sm">
            <thead>
              <tr>
                {selectable && <th className="w-12 bg-surface-sunken px-1"><Tick on={allOn} label={labels.selectAll} onToggle={() => setSel(allOn ? [] : rows.map(rowId))} /></th>}
                {columns.map((c) => {
                  const sorted = sort?.key === c.key;
                  return (
                    <th key={c.key} scope="col" aria-label={c.header || undefined} aria-sort={sorted ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                      className={cn("whitespace-nowrap border-b border-line bg-surface-sunken px-3 py-2.5 text-xs font-semibold uppercase tracking-[0.04em] text-ink-2",
                        c.align === "right" ? "text-right" : "text-left", sorted && "text-ink")}>
                      <span className="inline-flex items-center gap-1">
                      {c.sortable && sort ? (
                        <button type="button" onClick={() => sort.onSort(c.key)} className="inline-flex items-center gap-1 uppercase">
                          {c.header}{!sorted ? <ArrowUpDown size={13} aria-hidden className="opacity-40" /> : sort.dir === "asc" ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />}
                        </button>
                      ) : c.header}
                      <Explain word={c.header} />
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const id = rowId(r);
                const on = sel.includes(id);
                const more = detail?.(r), group = headings.get(id);
                return (
                  <Fragment key={id}>
                  {group && <tr className="border-b border-line"><th scope="rowgroup" colSpan={columns.length + (selectable ? 1 : 0)} className="px-3 pb-1.5 pt-3.5 text-left text-sm font-semibold">{heading(group)}</th></tr>}
                  <tr onClick={onOpen ? () => onOpen(r) : undefined} {...openKeys(onOpen, r)} className={cn("border-b border-line last:border-b-0", on && "bg-primary-soft", onOpen && "cursor-pointer hover:bg-surface-sunken")}>
                    {selectable && <td className="px-1"><Tick on={on} label={labels.selectRow(id)} onToggle={() => toggle(id)} /></td>}
                    {columns.map((c) => (
                      <td key={c.key} className={cn("h-10 whitespace-nowrap px-3", c.align === "right" && "text-right tabular-nums", c.mono && "font-mono font-medium")}>{c.cell(r)}</td>
                    ))}
                  </tr>
                  {more && <tr className="border-b border-line bg-surface-sunken last:border-b-0"><td colSpan={columns.length + (selectable ? 1 : 0)} className="p-3">{more}</td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Phone */}
      <ul aria-label={caption} className="md:hidden">
        {rows.map((r) => {
          const id = rowId(r);
          const on = sel.includes(id);
          const more = detail?.(r), group = headings.get(id);
          return (
            <Fragment key={id}>
            {group && <li className="border-b border-line px-3 pb-1.5 pt-3 text-sm font-semibold">{heading(group)}</li>}
            <li onClick={onOpen ? () => onOpen(r) : undefined} {...openKeys(onOpen, r)}
              className={cn("flex items-center gap-2 border-b border-line px-3 py-3", on && "bg-primary-soft", onOpen && "cursor-pointer")}>
              {selectable && <Tick on={on} label={labels.selectRow(id)} onToggle={() => toggle(id)} />}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-mono text-[15px] font-medium">{byCard("code").map((c) => <span key={c.key}>{c.cell(r)}</span>)}</span>
                  {byCard("badge").map((c) => <span key={c.key} className="flex-none">{c.cell(r)}</span>)}
                </div>
                {byCard("title").map((c) => <div key={c.key} className="mt-0.5 font-semibold [overflow-wrap:anywhere]">{c.cell(r)}</div>)}
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-3">
                  {byCard("meta").map((c) => <span key={c.key} className={cn(c.align === "right" && "font-medium text-ink-2 tabular-nums")}>{c.cell(r)}</span>)}
                </div>
              </div>
              {onOpen && <ChevronRight size={20} aria-hidden className={cn("flex-none text-ink-3", more && "rotate-90")} />}
            </li>
            {more && <li className="border-b border-line bg-surface-sunken p-2">{more}</li>}
            </Fragment>
          );
        })}
      </ul>
      {rows.length === 0 && empty}
      {footer}
      {/* At the bottom, and in view while scrolling: above the rows it would push them down under the pointer on the first tick. */}
      {bar && <div className="sticky bottom-[68px] z-10 md:bottom-0">{bar}</div>}
    </div>
  );
}

export function Pager({ from, to, total, prevHref, nextHref, labels }: { from: number; to: number; total: number; prevHref?: string; nextHref?: string; labels: { of: string; prev: string; next: string } }) {
  const link = (href: string | undefined, text: string) => href
    ? <Link href={href} scroll={false} className={buttonClass({ variant: "secondary", size: "sm" })}>{text}</Link>
    : <span aria-disabled className={cn(buttonClass({ variant: "secondary", size: "sm" }), "pointer-events-none opacity-50")}>{text}</span>;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-sm text-ink-3">
      <span>{from}–{to} {labels.of} {total}</span>
      <span className="flex gap-2">{link(prevHref, labels.prev)}{link(nextHref, labels.next)}</span>
    </div>
  );
}
