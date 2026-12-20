"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";

/**
 * The message box behind `<Flash>`, with an ✕ that closes it. Closing also takes `error`, `field` or `ok` out of the address, so a
 * reload doesn't bring the message back.
 */
export function FlashBox({ tone, text }: { tone: "error" | "ok"; text: string }) {
  const [open, setOpen] = useState(true);
  const router = useRouter();
  // A new message (another save, another refusal) opens the box again.
  const [shown, setShown] = useState(text);
  if (shown !== text) { setShown(text); setOpen(true); }
  if (!open) return null;
  const close = () => {
    setOpen(false);
    const url = new URL(window.location.href);
    for (const k of tone === "error" ? ["error", "field"] : ["ok"]) url.searchParams.delete(k);
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
  };
  return (
    <div role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-[10px] py-1.5 pl-3 pr-1.5 text-sm font-medium ${tone === "error" ? "bg-danger-bg text-danger-ink" : "bg-ok-bg text-ok-ink"}`}>
      <p className="flex-1 py-1">{text}</p>
      <button type="button" onClick={close} aria-label="Close message"
        className="flex size-8 flex-none items-center justify-center rounded-md hover:bg-black/5">
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}
