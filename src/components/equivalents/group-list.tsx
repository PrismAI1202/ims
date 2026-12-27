"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight, Search } from "lucide-react";
import { ActionButton } from "@/components/action-button";
import { ScanButton } from "@/components/scan-button";
import { cn } from "@/components/ui/cn";
import { filterOf, findGroups, GROUP_FILTERS, groupState } from "@/lib/grade-groups";
import { codeOf } from "@/lib/scan-parse";
import type { GroupView } from "@/server/services/equivalents";
import type { PickItem } from "./grade-items-field";
import { GroupPanel } from "./group-panel";
import { GroupStatus } from "./group-status";
import { NewGroupForm } from "./new-group-panel";
import { StockBar } from "./stock-bar";
import { usePanel } from "./use-panel";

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

  const shown = findGroups(groups, q, show), newGroup = () => { keep(); panel.open("new"); };
  return (
    <>
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-[25px] font-semibold leading-tight lg:text-[34px]">Equivalent groups</h1>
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
              {GROUP_FILTERS.map((f) => (
                <button key={f.key} type="button" aria-pressed={show === f.key} onClick={() => setShow(f.key)}
                  className={cn("inline-flex min-h-11 flex-none cursor-pointer items-center gap-1.5 rounded-full px-4 text-[15px] font-semibold transition-colors duration-150 motion-reduce:transition-none", show === f.key ? "bg-primary text-on-primary" : "bg-surface hover:bg-primary-soft")}>
                  {f.label} <span className="font-normal">{groups.filter(f.is).length}</span>
                </button>
              ))}
            </div>
          </div>
          <p aria-live="polite" className="sr-only">{shown.length} group{shown.length === 1 ? "" : "s"}</p>
          {shown.length === 0 ? (
            <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-surface p-5"><p className="text-[15px]">No groups match.</p><ActionButton level="soft" onClick={() => { setQ(""); setShow("all"); }}>Show all groups</ActionButton></div>
          ) : (
            <ul className="overflow-hidden rounded-[10px] bg-surface">
              {shown.map((g) => (
                <li key={g.id} className="border-t border-line first:border-t-0">
                  <Link href={`/bom/groups?id=${g.id}`} onClick={keep}
                    className="group relative grid gap-3 p-4 pr-12 -outline-offset-2 transition-colors duration-150 hover:bg-primary-soft motion-reduce:transition-none md:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] lg:items-center lg:gap-8 lg:p-5 lg:pr-14">
                    <span className="flex min-w-0 flex-col gap-0.5 md:max-lg:col-span-2">
                      <span className="text-base font-semibold [overflow-wrap:anywhere] lg:text-[19px]">{g.name}</span>
                      <span className="text-sm text-ink-2 [overflow-wrap:anywhere]"><span className="font-mono">{g.itemCode}</span> · {g.usedIn.length ? `used in ${g.usedIn.length} part${g.usedIn.length === 1 ? "" : "s"}` : "not used in a part yet"}</span>
                    </span>
                    <StockBar onHand={g.onHand} min={g.min} uom={g.uom} />
                    <GroupStatus state={groupState(g)} />
                    <ChevronRight size={20} aria-hidden className="absolute right-4 top-5 text-ink-3 transition-transform duration-150 group-hover:translate-x-1 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0 lg:top-1/2 lg:-translate-y-1/2" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {manage && <GroupPanel open={panel.panel === "new"} panel={panel} title="New group"><NewGroupForm free={free} items={items} masters={masters} /></GroupPanel>}
    </>
  );
}
