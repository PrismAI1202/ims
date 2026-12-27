"use client";

import { useEffect, useState } from "react";

const EVENT = "trace-message";
/** Shows a short message at the top of the page for two seconds: "Copied", "Type or scan a code first". */
export const say = (text: string) => { window.dispatchEvent(new CustomEvent(EVENT, { detail: text })); };

/** Where `say` shows. The search box carries it, so every page with one has exactly one. At the top, so it never covers Next. */
export function TraceMessage() {
  const [text, setText] = useState("");
  useEffect(() => {
    let timer = 0;
    const show = (e: Event) => { window.clearTimeout(timer); setText((e as CustomEvent<string>).detail); timer = window.setTimeout(() => setText(""), 2000); };
    window.addEventListener(EVENT, show);
    return () => { window.removeEventListener(EVENT, show); window.clearTimeout(timer); };
  }, []);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 top-3 z-50 flex justify-center print:hidden">
      {text && <span className="rounded-[10px] bg-ink px-4 py-2.5 text-[15px] font-semibold text-surface shadow-md">{text}</span>}
    </div>
  );
}
