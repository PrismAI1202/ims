"use client";

import { useState } from "react";
import { CircleHelp } from "lucide-react";
import { Drawer } from "@/components/ui/overlay";
import { cn } from "@/components/ui/cn";
import { forUser, helpFor, type Entry, type Help } from "@/lib/help";
import { WORDS } from "@/lib/help/words";
import { usePermissions } from "@/components/permissions";

const Heading = ({ children }: { children: React.ReactNode }) => <h3 className="mb-2 text-[13px] font-semibold text-ink-3">{children}</h3>;
const Entries = ({ rows }: { rows: Entry[] }) => (
  <dl className="divide-y divide-line">
    {rows.map(([name, what]) => <div key={name} className="py-2.5 first:pt-0"><dt className="font-semibold">{name}</dt><dd className="text-[15px] leading-snug text-ink-2">{what}</dd></div>)}
  </dl>
);

/** What this screen is for, what to do on it, and what its buttons and words mean. In the same place on every screen. */
export function HelpButton({ className }: { className?: string }) {
  const permissions = usePermissions();
  const [help, setHelp] = useState<Help | null>(null), [open, setOpen] = useState(false);
  // Read from the address when it is opened: some screens change their tab without telling the router.
  const show = () => { const h = helpFor(window.location.pathname, new URLSearchParams(window.location.search)); if (h) { setHelp(h); setOpen(true); } };
  const mine = help && forUser(help, permissions);
  return (
    <>
      <button type="button" onClick={show} aria-haspopup="dialog" title="What this page is for, and what its buttons do"
        className={cn("inline-flex h-8 flex-none cursor-pointer items-center gap-1.5 rounded-md px-2 text-sm font-semibold text-accent hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus print:hidden", className)}>
        <CircleHelp size={17} aria-hidden />Help
      </button>
      {help && mine && (
        <Drawer open={open} onOpenChange={setOpen} title={<span className="font-sans">Help: {help.title}</span>} closeLabel="Close help">
          <div className="space-y-6">
            <p className="text-[17px] leading-snug">{help.about}</p>
            {mine.steps.length > 0 && <section><Heading>What to do here</Heading><ol className="list-decimal space-y-1.5 pl-5 text-[15px] leading-snug marker:font-semibold marker:text-ink-3">{mine.steps.map((s) => <li key={s} className="pl-1">{s}</li>)}</ol></section>}
            {mine.buttons.length > 0 && <section><Heading>Buttons</Heading><Entries rows={mine.buttons} /></section>}
            {mine.words.length > 0 && <section><Heading>What the words and columns mean</Heading><Entries rows={mine.words} /></section>}
            <details className="rounded-[10px] border border-line">
              <summary className="cursor-pointer px-3 py-3 font-semibold">Words used across the app</summary>
              <div className="border-t border-line px-3 py-3"><Entries rows={WORDS} /></div>
            </details>
          </div>
        </Drawer>
      )}
    </>
  );
}
