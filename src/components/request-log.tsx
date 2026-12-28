"use client";

import { Explain } from "@/components/info-tip";
import Link from "next/link";
import { useState } from "react";
import { askStage, num, shortDay, type AskedRow } from "@/components/mrp-table";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";

type Line = AskedRow["lines"][number];
const SHOW = { all: "All", WAITING: "Waiting", ORDERED: "Ordered", REJECTED: "Rejected" } as const;
const th = "px-3 py-2.5 font-medium", td = "px-3 py-2.5 align-top";

/** Every item the planner requested, newest first, and what became of it: waiting, on which supplier order, or rejected and why. */
export function RequestLog({ rows }: { rows: AskedRow[] }) {
  const [show, setShow] = useState<keyof typeof SHOW>("all");
  const lines = rows.flatMap((r) => r.lines.map((l) => ({ r, l }))).sort((a, b) => b.r.at.localeCompare(a.r.at) || a.l.code.localeCompare(b.l.code));
  const of = (k: keyof typeof SHOW) => lines.filter(({ l }) => k === "all" || l.status === k), list = of(show);
  const decided = (l: Line) => l.status !== "WAITING" && (l.by || l.decidedAt) ? [l.by, l.decidedAt && shortDay(l.decidedAt)].filter(Boolean).join(", ") : null;
  return (
    <section className="space-y-3" aria-label="Request log">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-[13px] text-ink-3">Every request still waiting, and those ordered or rejected in the last 30 days</p>
        <div className="flex flex-wrap gap-1 rounded-[10px] bg-surface-sunken p-1" role="group" aria-label="Show requests">
          {(Object.keys(SHOW) as (keyof typeof SHOW)[]).map((k) => (
            <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={cn("min-h-9 cursor-pointer rounded-md px-3 text-sm font-medium text-ink-2", show === k && "bg-surface font-semibold text-ink shadow-sm")}>{SHOW[k]} {of(k).length}</button>
          ))}
        </div>
      </div>
      {list.length === 0 ? <p className="rounded-[10px] border border-line bg-surface p-6 text-center text-sm text-ink-3">{lines.length === 0 ? "The planner hasn’t requested anything in the last 30 days." : "None of the requests."}</p> : (
        <div className="overflow-x-auto rounded-[10px] border border-line bg-surface">
          <table className="w-full min-w-[56rem] text-sm">
            <caption className="sr-only">Requests from the planner</caption>
            <thead className="bg-surface-sunken text-left text-[13px] text-ink-3"><tr><th className={th}>Requested <Explain word="Requested" /></th><th className={th}>Request <Explain word="Request" /></th><th className={th}>Item <Explain word="Item" /></th><th className={cn(th, "text-right")}>Quantity <Explain word="Quantity" /></th><th className={th}>Needed by <Explain word="Needed by" /></th><th className={th}>What happened <Explain word="What happened" /></th></tr></thead>
            <tbody className="divide-y divide-line">
              {list.map(({ r, l }) => {
                const [text, tone] = askStage(l), who = decided(l);
                return (
                  <tr key={l.id}>
                    <td className={cn(td, "whitespace-nowrap")}>{shortDay(r.at)}{r.by && <span className="block text-xs text-ink-3">{r.by}</span>}</td>
                    <td className={td}><span className="whitespace-nowrap font-mono font-semibold">{r.number}</span><span className="block text-xs text-ink-3">{r.part ? `For ${r.parts ? `${num(r.parts)} ` : ""}${r.part}` : "From Materials to buy"}</span></td>
                    <td className={cn(td, "font-semibold")}>{l.code}</td>
                    <td className={cn(td, "whitespace-nowrap text-right tabular-nums")}>{num(l.qty)} {l.uom}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{l.neededBy ? shortDay(l.neededBy) : "—"}</td>
                    <td className={td}>
                      <span className="flex flex-wrap items-center gap-2"><Badge tone={tone}>{text}</Badge>{l.po && <Link href={`/purchase/${l.po.id}`} className="font-mono font-semibold text-accent">{l.po.number}</Link>}</span>
                      {l.status === "REJECTED" && l.reason && <span className="block text-[13px] text-danger-ink [overflow-wrap:anywhere]">{l.reason}</span>}
                      {who && <span className="block text-xs text-ink-3">{l.status === "REJECTED" ? "Rejected" : "Ordered"} by {who}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
