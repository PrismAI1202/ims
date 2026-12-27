"use client";

import { useEffect, useRef, useState } from "react";
import { ExplainHeads } from "@/components/info-tip";
import { sortRows, textValues, type SortState } from "@/lib/sort";

const heads = (table: HTMLTableElement) => [...table.querySelectorAll<HTMLTableCellElement>("thead tr:last-child th")];
/** The body rows that hold records: not the "Nothing yet" line, which spans the table. */
const records = (body: HTMLTableSectionElement) => [...body.rows].filter((tr) => ![...tr.cells].some((td) => td.colSpan > 1));
const textOf = (tr: HTMLTableRowElement, col: number) => tr.cells[col]?.dataset.sort ?? tr.cells[col]?.textContent ?? "";

/**
 * Tables written as plain <thead>/<tbody> on the server, sorted by a click on a column title. The rows are moved where they are, by the
 * text in that column (a cell may carry `data-sort` when its text doesn't sort well), so no page needs sorting code of its own.
 * A column with no title, or with the same thing in every row ("Print"), has nothing to sort by and is left alone.
 * With `stack`, rows become labelled cards on a phone (see `.stack-table` in globals.css) and the column is picked from a list.
 * A title with `data-sort-default="asc"` or `"desc"` shows the arrow for the order the server already sent; rows move only on a click.
 */
function ColumnSortTable({ children, className, stack }: { children: React.ReactNode; className: string; stack: boolean }) {
  const ref = useRef<HTMLTableElement>(null);
  // key = the column's title; `asis` = the server's own order, marked on its column but not re-sorted
  const [sort, setSort] = useState<(SortState & { asis?: boolean }) | null>(null);
  const marked = useRef(false);
  const [titles, setTitles] = useState("");

  // Runs after every render: the server may have sent new rows.
  useEffect(() => {
    const table = ref.current;
    if (!table) return;
    const ths = heads(table), names = ths.map((th) => th.textContent?.trim() ?? ""), can: string[] = [];
    ths.forEach((th, i) => {
      const cells = new Set([...table.tBodies].flatMap((b) => records(b).map((tr) => textOf(tr, i).trim())));
      const ok = names[i] !== "" && cells.size > 1;
      if (ok) { can.push(names[i]); th.dataset.sortable = ""; th.tabIndex = 0; } else { delete th.dataset.sortable; th.removeAttribute("tabindex"); }
      if (ok && sort?.key === names[i]) th.setAttribute("aria-sort", sort.dir === "asc" ? "ascending" : "descending"); else th.removeAttribute("aria-sort");
    });
    setTitles(can.join("\n"));
    if (!marked.current) {
      marked.current = true;
      const th = ths.find((h) => h.dataset.sortDefault === "asc" || h.dataset.sortDefault === "desc");
      if (th && !sort) setSort({ key: th.textContent?.trim() ?? "", dir: th.dataset.sortDefault as SortState["dir"], asis: true });
    }

    const col = sort ? names.indexOf(sort.key) : -1;
    if (sort && !sort.asis && col >= 0) for (const body of table.tBodies) {
      const rows = records(body), values = textValues(rows.map((tr) => textOf(tr, col)));
      const want = sortRows(rows.map((tr, i) => ({ tr, v: values[i] })), (r) => r.v, sort.dir);
      if (want.some((r, i) => r.tr !== rows[i])) body.append(...want.map((r) => r.tr));
    }

    if (!stack) return;
    // Each cell gets its column's title for the phone card; the first titled column is the card's own title.
    const primary = names.findIndex((h) => h !== "");
    table.querySelectorAll("tbody tr").forEach((tr) => {
      let at = 0;
      for (const td of tr.children) {
        if (!(td instanceof HTMLTableCellElement)) continue;
        if (td.colSpan > 1) {
          td.dataset.label = "";
        } else {
          td.dataset.label = names[at] ?? "";
          if (at === primary) td.dataset.primary = "";
          else delete td.dataset.primary;
        }
        at += td.colSpan;
      }
    });
  });

  const click = (target: EventTarget) => {
    const th = (target as HTMLElement).closest<HTMLTableCellElement>("th[data-sortable]");
    if (!th || !ref.current?.contains(th)) return false;
    const key = th.textContent?.trim() ?? "";
    marked.current = true;
    setSort((s) => ({ key, dir: s?.key === key && s.dir === "asc" ? "desc" : "asc" }));
    return true;
  };

  return (
    <>
      {stack && titles !== "" && (
        <label className="flex items-center gap-2 border-b border-line px-3.5 py-2 text-sm text-ink-3 md:hidden">Sort by
          <select value={sort?.key ?? ""} onChange={(e) => setSort(e.target.value ? { key: e.target.value, dir: "asc" } : null)} className="min-h-11 flex-1 rounded-lg border border-border-strong bg-surface px-2 text-base text-ink">
            {!sort && <option value="">Choose a column</option>}
            {titles.split("\n").map((t) => <option key={t}>{t}</option>)}
          </select>
          {sort && <button type="button" onClick={() => setSort({ ...sort, dir: sort.dir === "asc" ? "desc" : "asc" })} className="min-h-11 rounded-lg border border-border-strong bg-surface px-3 font-semibold text-ink">{sort.dir === "asc" ? "Lowest first" : "Highest first"}</button>}
        </label>
      )}
      {/* The titles are the controls; the table only listens for them. */}
      <table ref={ref} className={className} onClick={(e) => click(e.target)} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target instanceof HTMLTableCellElement && click(e.target)) e.preventDefault(); }}>
        {children}
      </table>
      <ExplainHeads heads={() => (ref.current ? heads(ref.current) : [])} />
    </>
  );
}

/** Table that turns into labelled cards on phones. */
export const StackTable = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <ColumnSortTable stack className={`stack-table w-full text-sm md:[&_td]:border-t md:[&_td]:border-line md:[&_td]:p-3 [&_th]:bg-canvas [&_th]:p-3 [&_th:not(.text-right)]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-ink-3 ${className}`}>{children}</ColumnSortTable>
);

/** A plain table with its own styling whose column titles sort it. */
export const SortTable = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => <ColumnSortTable stack={false} className={className}>{children}</ColumnSortTable>;
