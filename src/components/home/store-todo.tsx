"use client";

import Link from "next/link";
import { useState } from "react";
import { Clock, CircleAlert, CircleDot } from "lucide-react";
import type { Todo, TodoWhen } from "@/lib/store-todo";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";

const SHOWN = 8;
const MARK: Record<TodoWhen, { icon: typeof Clock; cls: string; label: string }> = {
  now: { icon: CircleDot, cls: "text-primary-ink", label: "To do now" },
  blocked: { icon: CircleAlert, cls: "text-danger-ink", label: "Can't be done yet" },
  next: { icon: Clock, cls: "text-ink-3", label: "Coming up" },
};

/** The to-do list on the store incharge's Home. The first ones show; the rest open on request. */
export function StoreTodoList({ todos }: { todos: Todo[] }) {
  const [all, setAll] = useState(false);
  const now = todos.filter((t) => t.when === "now").length, stuck = todos.filter((t) => t.when === "blocked").length, shown = all ? todos : todos.slice(0, SHOWN);
  return (
    <section aria-label="To do" className="overflow-hidden rounded-[10px] border border-line bg-surface">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3">
        <h2 className="text-[17px] font-semibold">To do</h2>
        <p className="text-sm text-ink-2">{todos.length === 0 ? "All done" : <><b className="font-semibold text-ink">{now}</b> to do now{stuck > 0 && <>, <b className="font-semibold text-danger-ink">{stuck}</b> waiting for something</>}</>}</p>
      </header>
      {todos.length === 0 ? <p className="px-4 py-5 text-sm text-ink-3">Nothing waits for you. New requests, deliveries and lots passed by QA show here.</p> : (
        <ul className="divide-y divide-line">
          {shown.map((t) => {
            const m = MARK[t.when];
            return (
              <li key={t.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex-nowrap">
                <m.icon size={18} aria-label={m.label} role="img" className={cn("flex-none", m.cls)} />
                <span className="min-w-0 flex-1 basis-[70%] sm:basis-0"><span className="block font-semibold">{t.title}</span><span className="block text-[13px] text-ink-3">{t.sub}</span></span>
                <Link href={t.href} aria-label={`${t.action}: ${t.title}`} className={cn(buttonClass({ size: "sm", variant: t.when === "now" ? "primary" : "secondary" }), "ml-8 flex-none sm:ml-0 sm:min-w-32")}>{t.action}</Link>
              </li>
            );
          })}
        </ul>
      )}
      {todos.length > SHOWN && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="min-h-11 w-full cursor-pointer border-t border-line text-sm font-semibold text-accent hover:bg-surface-sunken">{all ? "Show fewer" : `Show all ${todos.length}`}</button>}
    </section>
  );
}
