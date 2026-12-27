"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";

/**
 * The message box behind `<Flash>`, with an ✕ that closes it. Closing also takes `error` and `field` out of the address, so a
 * reload doesn't bring the message back.
 */
export function FlashBox({ text }: { text: string }) {
  const [open, setOpen] = useState(true);
  const router = useRouter();
  // A new message (another refusal) opens the box again.
  const [shown, setShown] = useState(text);
  if (shown !== text) { setShown(text); setOpen(true); }
  if (!open) return null;
  const close = () => {
    setOpen(false);
    const url = new URL(window.location.href);
    for (const k of ["error", "field"]) url.searchParams.delete(k);
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
  };
  return (
    <div role="alert" className="flex items-start gap-2 rounded-[10px] bg-danger-bg py-1.5 pl-3 pr-1.5 text-sm font-medium text-danger-ink">
      <p className="flex-1 py-1">{text}</p>
      <button type="button" onClick={close} aria-label="Close message"
        className="flex size-8 flex-none items-center justify-center rounded-md hover:bg-black/5">
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}
