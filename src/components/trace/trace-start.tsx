"use client";

import { useRef, useState } from "react";
import { ClipboardList, Layers, Package } from "lucide-react";
import { TraceSearch } from "@/components/trace-search";
import { cn } from "@/components/ui/cn";
import type { SearchFor } from "@/lib/trace";

const CARDS: { key: SearchFor; title: string; text: string; hint: string; Icon: typeof Package }[] = [
  { key: "finished", title: "A box or finished lot", text: "See how it was made and where it is", hint: "Type or scan a box, lot or run", Icon: Package },
  { key: "material", title: "A material lot", text: "See its supplier, checks and use", hint: "Type or scan a lot, heat number or GRN", Icon: Layers },
  { key: "order", title: "A customer order", text: "See how far it has got", hint: "Type or scan the customer's PO number", Icon: ClipboardList },
];

/**
 * The search with three cards under it. A card narrows what the box offers while typing; Enter still searches any code.
 * `missed`: the code that was searched and found nothing, in place of the question.
 */
export function TraceStart({ missed }: { missed?: string }) {
  const [only, setOnly] = useState<SearchFor | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const card = CARDS.find((c) => c.key === only);
  return (
    <div data-missed={missed ? "" : undefined} className="mx-auto flex w-full max-w-[760px] flex-col gap-6 py-4 lg:py-16">
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-[25px] font-semibold leading-tight [overflow-wrap:anywhere] lg:text-[34px]">{missed ? <>Nothing found for <span className="font-mono">{missed}</span></> : "What do you want to trace?"}</h1>
        {missed && <p className="text-[15px] text-ink-2">Check the code, or type part of it and pick from the list.</p>}
      </div>
      <TraceSearch large initial={missed} inputRef={input} only={only ?? undefined} onAll={() => { setOnly(null); input.current?.focus(); }} hint={card?.hint} label="Code to trace"
        scanTitle="Scan a label" scanHint="A box label, a lot tag, a GRN or a supplier's heat number." scanLabel="Scan a label" />
      <div role="group" aria-label="What the search offers" className="grid gap-3 md:grid-cols-3">
        {CARDS.map(({ key, title, text, Icon }) => {
          const on = key === only;
          return (
            <button key={key} type="button" aria-pressed={on} onClick={() => { setOnly(on ? null : key); input.current?.focus(); }}
              className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] p-4 text-left transition-[background-color,box-shadow,translate] duration-150 hover:-translate-y-[3px] hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0 md:flex-col md:items-start",
                on ? "bg-primary text-on-primary" : "bg-surface text-ink")}>
              <Icon size={22} aria-hidden className={cn("flex-none", !on && "text-primary-ink")} />
              <span className="flex flex-col gap-0.5"><span className="text-[15px] font-semibold">{title}</span><span className={cn("text-sm", !on && "text-ink-2")}>{text}</span></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
