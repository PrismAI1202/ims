"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { nf } from "./pieces";

export interface QueueItem { key: string; href: string; code: string; name: string; qty: number; waiting: string; late: boolean; press: boolean; hold: boolean }

/** What waits at First QC or Final QC, longest waiting first: a list beside the open check, like Planning's To plan (one row to swipe on a phone or tablet). `children` is the search box. */
export function QueueList({ items, total, open, children }: { items: QueueItem[]; /** Waiting before the search. */ total: number; open: string | null; children?: React.ReactNode }) {
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = box.current, on = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !on) return;
    list.scrollLeft = on.offsetLeft - (list.clientWidth - on.offsetWidth) / 2;
    if (on.offsetTop < list.scrollTop || on.offsetTop + on.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = on.offsetTop - (list.clientHeight - on.offsetHeight) / 2;
  }, [open]);
  return (
    <nav aria-label="Waiting for this check" className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-[9.25rem] lg:max-h-[calc(100dvh-10.25rem)] lg:rounded-xl lg:border lg:border-line lg:bg-surface lg:p-4 lg:shadow-sm xl:top-[7.25rem] xl:max-h-[calc(100dvh-8.25rem)]">
      <div className="max-lg:hidden">
        <h2 className="text-[17px] font-semibold">Waiting <span className="font-normal text-ink-3">{items.length === total ? total : `${items.length} of ${total}`}</span></h2>
        <p className="text-[13px] text-ink-3">Longest waiting first.</p>
      </div>
      {children}
      {items.length > 0 && (
        <ul ref={box} className="relative -mx-1 flex min-h-0 gap-2 overflow-auto p-1 lg:flex-col">
          {items.map((c) => (
            <li key={c.key} className="flex-none max-lg:w-60">
              <Link href={c.href} scroll={false} aria-current={c.key === open ? "true" : undefined} title={`${c.code} ${c.name}`}
                className={cn("block rounded-[10px] border p-3", c.key === open ? "border-primary bg-primary-soft/40" : "border-line bg-surface hover:border-border-strong")}>
                <span className="flex items-center justify-between gap-2"><span className="truncate font-semibold">{c.name}</span><Badge tone={c.late ? "danger" : "neutral"}><span className="whitespace-nowrap"><span className="sr-only">waiting </span>{c.waiting}</span></Badge></span>
                <span className="mt-0.5 block truncate text-[13px] text-ink-2">{c.press ? `${nf(c.qty)} press rejects` : `${nf(c.qty)} pcs`}{c.hold && <span className="font-semibold text-danger-ink"> · On hold</span>}</span>
                {c.code !== c.name && <span className="block truncate text-[13px] text-ink-3">{c.code}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
