"use client";

import { useMemo, useState } from "react";
import type { Column } from "@/components/ui/data-table";
import { nextSort, sortRows, type SortBy, type SortState } from "@/lib/sort";

/**
 * Click-to-sort for a <DataTable> whose rows are all in the browser. Give `sort` and `columns` to the table and show `picker` above it:
 * a phone has cards, so it picks the column from a list. Without `initial` the rows keep the order they came in until a click.
 */
export function useSort<T>(rows: T[], cols: Column<T>[], by: SortBy<T>, initial?: string) {
  const [state, setState] = useState<SortState | null>(initial ? { key: initial, dir: by[initial].first } : null);
  const on = state && cols.some((c) => c.key === state.key) && by[state.key] ? state : null;
  // `by` is rebuilt on each render by most callers; the rows, the column and the direction are what decide the order.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => (on ? sortRows(rows, by[on.key].of, on.dir) : rows), [rows, on?.key, on?.dir]);
  const columns = cols.map((c) => ({ ...c, sortable: c.key in by }));
  const picker = (
    <label className="mb-2 flex items-center gap-2 text-sm text-ink-3 md:hidden">Sort by
      <select value={on?.key ?? ""} onChange={(e) => setState(e.target.value ? { key: e.target.value, dir: by[e.target.value].first } : null)} className="min-h-11 flex-1 rounded-lg border border-border-strong bg-surface px-2 text-base text-ink">
        {!initial && <option value="">Most urgent first</option>}
        {columns.filter((c) => c.sortable).map((c) => <option key={c.key} value={c.key}>{c.header}</option>)}
      </select>
    </label>
  );
  return { sorted, columns, picker, sort: { key: on?.key ?? "", dir: on?.dir ?? "asc" as const, onSort: (key: string) => setState(nextSort(on, key, by)) } };
}
