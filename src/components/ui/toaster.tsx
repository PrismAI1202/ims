"use client";

import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, X } from "lucide-react";
import { currentToasts, dismissToast, noToasts, subscribeToasts, toast, type ToastItem } from "@/lib/toast";

const SHOW_MS = 3000;

/**
 * Every "done" message of the app: bottom right on a laptop, above the tab bar on a phone, gone after 3 seconds. Rendered once per
 * frame (app shell, scanner). Errors are not shown here: they stay on the page, by what has to be fixed.
 */
export function Toaster() {
  const items = useSyncExternalStore(subscribeToasts, currentToasts, noToasts);
  return (
    <>
      <Suspense fallback={null}><FromAddress /></Suspense>
      {/* Always in the page, so a screen reader hears what is added to it. Above side panels and dialogs. */}
      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-24 z-[95] flex flex-col gap-2 md:inset-x-auto md:bottom-6 md:right-6 md:w-96 print:hidden">
        {items.map((t) => <ToastCard key={t.id} item={t} />)}
      </div>
    </>
  );
}

/** A server action's message comes back in the address (`?ok=…`). It is shown once and taken out, so a reload doesn't repeat it. */
function FromAddress() {
  const params = useSearchParams();
  useEffect(() => {
    if (!params.get("ok")) return;
    const url = new URL(window.location.href), text = url.searchParams.get("ok");
    if (!text) return; // already shown
    url.searchParams.delete("ok");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    toast(text);
  }, [params]);
  return null;
}

/** It waits while the pointer or the keyboard is on it, for a message that takes longer to read. */
function ToastCard({ item }: { item: ToastItem }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const t = setTimeout(() => dismissToast(item.id), SHOW_MS);
    return () => clearTimeout(t);
  }, [held, item.id]);
  return (
    <div onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
      className="pointer-events-auto flex items-start gap-2.5 rounded-[10px] border border-line border-l-4 border-l-ok-ink bg-surface py-2 pl-3 pr-1.5 text-[15px] text-ink shadow-lg transition duration-200 starting:translate-y-3 starting:opacity-0 motion-reduce:transition-none">
      <CheckCircle2 size={20} aria-hidden className="mt-1.5 flex-none text-ok-ink" />
      <p className="min-w-0 flex-1 break-words py-1">{item.text}</p>
      <button type="button" onClick={() => dismissToast(item.id)} aria-label="Close message"
        className="flex size-8 flex-none cursor-pointer items-center justify-center rounded-md text-ink-3 hover:bg-surface-sunken"><X size={16} aria-hidden /></button>
    </div>
  );
}
