"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { usePathname, useSearchParams } from "next/navigation";
import { Popover } from "radix-ui";
import { Info } from "lucide-react";
import { wordFor } from "@/lib/help";
import { cn } from "@/components/ui/cn";
import { useKeptLight } from "@/components/ui/overlay";

/** The small i. It opens on a click, a tap or Enter, and says in a line or two what the thing next to it means. */
export function InfoTip({ name, text, className }: { name: string; text: string; className?: string }) {
  const light = useKeptLight();
  return (
    <Popover.Root>
      {/* The spot to tap is larger than the icon, without pushing its neighbours away. Rows and headings listen for clicks of their own. */}
      <Popover.Trigger type="button" aria-label={`What does ${name} mean?`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
        className={cn("relative inline-flex size-4 flex-none cursor-help items-center justify-center rounded-full align-middle opacity-60 after:absolute after:-inset-2.5 after:content-[''] hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus data-[state=open]:opacity-100 print:hidden", className)}>
        <Info size={14} aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content {...light} side="bottom" sideOffset={6} collisionPadding={12} aria-label={name} onClick={(e) => e.stopPropagation()}
          className="z-[60] w-max max-w-[min(18rem,calc(100vw-1.5rem))] whitespace-normal rounded-[10px] border border-line bg-surface p-3 text-left text-sm font-normal normal-case leading-snug tracking-normal text-ink-2 shadow-lg outline-none">
          <b className="mb-0.5 block font-semibold text-ink">{name}</b>{text}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Looks words up for the screen that is open. */
export function useWords() {
  const path = usePathname(), params = useSearchParams();
  return (name: string) => (path ? wordFor(path, new URLSearchParams(params ?? undefined), name) : undefined);
}

/** The small i for a heading or figure, by its name in lib/help. Nothing when the name has no explanation. */
export function Explain({ word, className }: { word: string; className?: string }) {
  const text = useWords()(word);
  return text ? <InfoTip name={word} text={text} className={className} /> : null;
}

/** A form field with its small i in the corner: beside the label, not in it, so the field keeps its own name. */
export const ExplainField = ({ word, className, children }: { word: string; className?: string; children: React.ReactNode }) => (
  <div className={cn("relative min-w-0", className)}>{children}<span className="absolute right-0.5 top-0 leading-none"><Explain word={word} /></span></div>
);

/** A heading with its small i beside it: outside the heading, so its name stays what it says. Just the heading when there is nothing to explain. */
export function ExplainBeside({ word, children }: { word: string; children: React.ReactNode }) {
  const text = useWords()(word);
  return text ? <span className="inline-flex items-center gap-1.5">{children}<InfoTip name={word} text={text} /></span> : children;
}

/**
 * The small i on the titles of a table the server wrote. Each gets a spot of its own inside its title; when React rewrites a title and the
 * spot goes with it, it is put back.
 */
export function ExplainHeads({ heads }: { heads: () => HTMLTableCellElement[] }) {
  const words = useWords(), here = useSyncExternalStore(() => () => {}, () => true, () => false);
  const [spots, setSpots] = useState<{ el: HTMLSpanElement; name: string; text: string }[]>([]);
  useEffect(() => {
    if (!here) return;
    const next = heads().flatMap((th) => {
      const name = th.textContent?.trim() ?? "", text = name && words(name);
      let el = th.querySelector<HTMLSpanElement>(":scope > span[data-info]");
      if (!text) { el?.remove(); return []; }
      if (!el) { el = document.createElement("span"); el.dataset.info = ""; el.className = "ml-1 inline-flex align-middle"; th.append(el); }
      th.setAttribute("aria-label", name); // the column is called by its title alone
      return [{ el, name, text }];
    });
    // The titles are only known once the table is on the page. Nothing changes when they are the same.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSpots((was) => (was.length === next.length && was.every((s, i) => s.el === next[i].el && s.name === next[i].name && s.text === next[i].text) ? was : next));
  });
  return spots.map((s, i) => createPortal(<InfoTip name={s.name} text={s.text} />, s.el, `${i}-${s.name}`));
}
