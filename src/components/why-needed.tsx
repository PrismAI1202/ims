"use client";

import { Explain } from "@/components/info-tip";
import { fmtDate } from "@/lib/plant-time";
import { poCount, whyFor, type WhyUse } from "@/lib/mrp-why";
import { roundUp } from "@/server/services/mrp-engine";
import { cn } from "@/components/ui/cn";

const n = (x: number) => (Math.round(x * 10) / 10).toLocaleString("en-IN");
/** Counted goods in whole numbers, weights to 0.1. */
const amount = (q: number, uom: string) => (roundUp(0.5, uom) === 1 ? Math.round(q).toLocaleString("en-IN") : n(q));
const cell = "px-3 py-2 align-top", right = `${cell} text-right tabular-nums`;

/** Why, in two lines of a table: the first product and PO, then how many more, with "Read more" for the complete list. */
export function WhyCell({ uses, none, onMore, expanded, today }: { uses: readonly WhyUse[]; none: string; onMore?: () => void; expanded?: boolean; today: string }) {
  const u = uses[0], more = uses.length - 1;
  if (!u) return <span className="block max-w-64 whitespace-normal py-1.5 text-[13px] leading-snug text-ink-2">{none}</span>;
  return (
    <span className="block min-w-48 max-w-72 whitespace-normal py-1.5 text-[13px] font-normal leading-snug">
      <span className="block font-semibold text-ink">{u.code}</span>
      <span className="block text-ink-2">{whyFor(u)}{u.due && <span className={u.due < today ? "text-danger-ink" : ""}>, {u.kind === "job" ? "takes it" : "due"} {fmtDate(u.due)}</span>}</span>
      {onMore && <button type="button" aria-expanded={expanded} onClick={(e) => { e.stopPropagation(); onMore(); }}
        className="min-h-7 cursor-pointer text-[13px] font-semibold text-accent hover:underline">{expanded ? "Show less" : more > 0 ? `Read more (${more} more)` : "Read more"}</button>}
    </span>
  );
}

/** The complete list: every planned job, product and customer PO that needs this material. It adds up to Need. */
export function WhyList({ uses, uom, today }: { uses: readonly WhyUse[]; uom: string; today: string }) {
  const jobs = uses.filter((u) => u.kind === "job").length, pos = poCount(uses), total = roundUp(uses.reduce((a, u) => a + u.qty, 0), uom);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] text-[13px]">
        <caption className="sr-only">Every planned job, product and customer PO that needs this material</caption>
        <thead className="bg-surface-sunken text-left text-ink-3"><tr><th className={cn(cell, "font-medium")}>Product <Explain word="Product" /></th><th className={cn(cell, "font-medium")}>For <Explain word="For" /></th><th className={cn(cell, "font-medium")}>First needed <Explain word="First needed" /></th><th className={cn(right, "font-medium")}>Parts to make <Explain word="Parts to make" /></th><th className={cn(right, "font-medium")}>Needs <Explain word="Needs" /></th></tr></thead>
        <tbody className="divide-y divide-line">
          {uses.map((u, i) => (
            <tr key={i}>
              <th scope="row" className={cn(cell, "text-left font-semibold")}>{u.code}<span className="block max-w-44 truncate font-normal text-ink-3">{u.name}</span></th>
              <td className={cell}>{u.kind === "order" ? <>{u.po ?? "No PO number"}<span className="block text-ink-3">{u.customer}</span></> : <span className="text-ink-2">{whyFor(u)}</span>}</td>
              <td className={cn(cell, "whitespace-nowrap")}>{u.due ? <span className={u.due < today && u.kind === "order" ? "font-semibold text-danger-ink" : ""}>{fmtDate(u.due)}</span> : "—"}</td>
              <td className={right}>{n(Math.ceil(u.parts))}</td>
              <td className={cn(right, "whitespace-nowrap font-semibold")}>{amount(u.qty, uom)} {uom}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-line"><tr><td colSpan={4} className={cn(cell, "text-ink-2")}>{[jobs > 0 && `${jobs} planned job${jobs === 1 ? "" : "s"}`, (pos > 0 || jobs === 0) && (pos === 0 ? "No customer PO" : `${pos} customer PO${pos === 1 ? "" : "s"}`)].filter(Boolean).join(", ")}{uses.some((u) => u.kind === "stock") && ", and stock to refill"}</td><td className={cn(right, "whitespace-nowrap font-semibold")}>{n(total)} {uom}</td></tr></tfoot>
      </table>
    </div>
  );
}
