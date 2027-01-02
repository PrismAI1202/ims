"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { ActionButton } from "@/components/action-button";
import { IqcPill } from "@/components/bom/qc-strip";
import { ScanButton } from "@/components/scan-button";
import { cn } from "@/components/ui/cn";
import { Badge } from "@/components/ui";
import { allowedRange, filterOf, findGroups, GROUP_FILTERS, groupState } from "@/lib/grade-groups";
import { codeOf } from "@/lib/scan-parse";
import type { GroupView } from "@/server/services/equivalents";
import type { PickItem } from "./grade-items-field";
import { GroupPanel } from "./group-panel";
import { GroupStatus } from "./group-status";
import { NewGroupForm } from "./new-group-panel";
import { StockBar } from "./stock-bar";
import { usePanel } from "./use-panel";

const COLS = "px-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_minmax(0,1fr)_7rem_7.5rem_minmax(0,1fr)] xl:items-center";

/** Every group, as rows that open. Search and filters work at once and are kept in the address, so a reload and Back bring the same list. */
export function GroupList({ groups, manage, masters, free, items }: { groups: GroupView[]; manage: boolean; masters: boolean; free: PickItem[]; items: PickItem[] }) {
  const panel = usePanel(), path = usePathname(), params = useSearchParams();
  const address = `${filterOf(params.get("show"))}|${params.get("q") ?? ""}`;
  const [q, setQ] = useState(params.get("q") ?? ""), [show, setShow] = useState(filterOf(params.get("show"))), [seen, setSeen] = useState(address), [wrote, setWrote] = useState(address);
  if (seen !== address) {
    setSeen(address);
    if (address !== wrote) { setQ(params.get("q") ?? ""); setShow(filterOf(params.get("show"))); } // a link or Back changed it, not the box below
  }

  function keep() {
    if (`${show}|${q}` === address) return;
    const p = new URLSearchParams(window.location.search);
    if (q) p.set("q", q); else p.delete("q");
    if (show === "all") p.delete("show"); else p.set("show", show);
    setWrote(`${show}|${q}`);
    window.history.replaceState(null, "", p.size ? `${path}?${p}` : path);
  }
  useEffect(() => {
    const t = window.setTimeout(keep, 300);
    return () => window.clearTimeout(t);
  });

  const shown = findGroups(groups, q, show), now = params.get("item"), newGroup = () => { keep(); panel.open("new"); };
  return (
    <>
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-[22px] font-semibold leading-tight lg:text-[28px]">Equivalent groups</h1>
          <p className="text-[15px] text-ink-2">Materials that can stand in for each other, and who supplies them.</p>
        </div>
        {manage && groups.length > 0 && <ActionButton level="main" className="flex-none" onClick={newGroup}>New group</ActionButton>}
      </header>

      {groups.length === 0 ? (
        <section className="flex flex-col items-center gap-4 rounded-[10px] bg-surface px-5 py-12 text-center">
          <h2 className="text-base font-semibold lg:text-[19px]">No equivalent groups yet</h2>
          <p className="max-w-lg text-[15px] text-ink-2">A group lists the materials that can replace each other, so one supplier&apos;s problem doesn&apos;t stop a machine.</p>
          <ol className="flex list-inside list-decimal flex-col gap-1 text-left text-[15px]"><li>Choose the material your BOMs use.</li><li>Add grades that can stand in for it.</li><li>QA approves them.</li></ol>
          {manage ? <ActionButton level="main" onClick={newGroup}>New group</ActionButton> : <p className="text-[15px] font-semibold">Ask an admin to create the first one.</p>}
        </section>
      ) : (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-4">
            <div role="search" className="flex min-h-12 w-full items-center gap-2 rounded-[10px] border border-border-strong bg-surface pl-3.5 pr-1 focus-within:outline-2 focus-within:outline-focus lg:max-w-md">
              <Search size={18} aria-hidden className="flex-none text-ink-3" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search groups" placeholder="Material, grade or supplier" autoComplete="off" className="h-11 w-full min-w-0 bg-transparent text-base placeholder:text-ink-3 outline-none!" />
              <ScanButton onScan={(code) => setQ(codeOf(code))} title="Scan a material" label="Scan a material" variant="fab" className="flex size-11 flex-none items-center justify-center rounded-md text-ink-2 hover:bg-surface-sunken" />
            </div>
            <div role="group" aria-label="Show" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
              {GROUP_FILTERS.filter((f) => f.key === "all" || f.key === show || groups.some(f.is)).map((f) => (
                <button key={f.key} type="button" aria-pressed={show === f.key} onClick={() => setShow(f.key)}
                  className={cn("inline-flex min-h-11 flex-none cursor-pointer items-center gap-1.5 rounded-full px-4 text-[15px] font-semibold transition-colors duration-150 motion-reduce:transition-none", show === f.key ? "border border-primary bg-primary text-on-primary" : "border border-border-strong bg-surface hover:bg-primary-soft")}>
                  {f.label} <span className="font-normal">{groups.filter(f.is).length}</span>
                </button>
              ))}
            </div>
          </div>
          <p aria-live="polite" className="sr-only">{shown.length} group{shown.length === 1 ? "" : "s"}</p>
          {shown.length === 0 ? (
            <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-surface p-5"><p className="text-[15px]">No groups match.</p><ActionButton level="soft" onClick={() => { setQ(""); setShow("all"); }}>Show all groups</ActionButton></div>
          ) : (
            <div className="overflow-hidden rounded-[10px] border border-line bg-surface">
              <div aria-hidden className={cn("hidden border-b border-line bg-surface-sunken py-2 text-sm font-semibold text-ink-2 xl:grid", COLS)}><span>Group</span><span>Stand-ins</span><span>In stock</span><span>IQC preset</span><span>Used in</span><span>QA</span></div>
              <ul className="divide-y divide-line">
                {shown.map((g) => {
                  const state = groupState(g), live = g.grades.filter((x) => x.status !== "REJECTED"), range = allowedRange(g.uses);
                  return (
                    <li key={g.id}>
                      <Link href={`/bom/groups?id=${g.id}`} onClick={keep} className={cn("group relative grid gap-x-5 gap-y-3 py-4 -outline-offset-2 transition-colors duration-150 hover:bg-primary-soft/50 motion-reduce:transition-none sm:grid-cols-2", COLS)}>
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-base font-semibold [overflow-wrap:anywhere]">{g.name}</span>
                          <span className="text-sm text-ink-2 [overflow-wrap:anywhere]">Main: {g.itemCode}{g.supplier && ` · ${g.supplier}`}</span>
                        </span>
                        <span className="flex min-w-0 flex-col items-start gap-1 text-sm">
                          {live.slice(0, 3).map((x) => <span key={x.id} className="flex max-w-full flex-wrap items-center gap-x-2"><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{x.gradeName}</span><span className="text-ink-2">{x.supplierName}</span><Badge tone="neutral">{x.itemId ? "Other make" : "Other supplier"}</Badge></span>)}
                          {live.length > 3 && <span className="text-ink-2">and {live.length - 3} more</span>}
                          {live.length === 0 && <span className="text-ink-3">None yet</span>}
                        </span>
                        <StockBar onHand={g.onHand} min={g.min} uom={g.uom} />
                        <span className="min-w-0 text-sm"><span className="text-ink-2 xl:hidden">IQC preset: </span><IqcPill name={g.iqc} category={g.category} /></span>
                        <span className="min-w-0 text-sm"><span className="block font-medium">{g.uses.length ? `${g.uses.length} BOM${g.uses.length === 1 ? "" : "s"}` : "No BOM yet"}</span>{range && <span className="block text-ink-2">Allowed {range === "all of it" ? range : `up to ${range}`}</span>}</span>
                        <GroupStatus state={state} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      )}
      {manage && <GroupPanel open={panel.panel === "new"} panel={panel} title="New group"><NewGroupForm free={free} items={items} masters={masters} start={now} /></GroupPanel>}
    </>
  );
}
