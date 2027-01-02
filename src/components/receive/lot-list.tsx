"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";

/** What is on the truck, each lot with its result: a list beside the open check, one row to swipe on a phone or tablet. */
export function LotList({ items, open }: { items: { id: string; href: string; code: string; sub: string; text: string; tone: "ok" | "warn" | "danger" | "neutral" }[]; open: string }) {
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = box.current, on = list?.querySelector<HTMLElement>("[aria-current]");
    if (list && on) list.scrollLeft = on.offsetLeft - (list.clientWidth - on.offsetWidth) / 2;
  }, [open]);
  return (
    <nav aria-label="On this delivery" className="min-w-0 lg:sticky lg:top-[9.25rem] lg:rounded-[10px] lg:border lg:border-line lg:bg-surface lg:p-4 xl:top-[7.25rem]">
      <h2 className="mb-3 text-[17px] font-semibold max-lg:sr-only">On this delivery <span className="font-normal text-ink-2">{items.length}</span></h2>
      <ul ref={box} className="relative -mx-1 flex gap-2 overflow-auto p-1 lg:max-h-[calc(100dvh-16rem)] lg:flex-col">
        {items.map((c) => (
          <li key={c.id} className="flex-none max-lg:w-56">
            <Link href={c.href} scroll={false} aria-current={c.id === open ? "true" : undefined} className={cn("block rounded-[10px] border p-3", c.id === open ? "border-primary bg-primary-soft/40" : "border-line bg-surface hover:border-border-strong")}>
              <span className="flex items-center justify-between gap-2"><span className="truncate text-[15px] font-semibold">{c.code}</span><Badge tone={c.tone}><span className="whitespace-nowrap">{c.text}</span></Badge></span>
              <span className="mt-0.5 block truncate text-sm text-ink-2">{c.sub}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
