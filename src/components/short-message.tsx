"use client";

import { useEffect, useState } from "react";

const EVENT = "short-message";
/** Shows a short message at the top of the page for two seconds, or longer when it has to be read: "Copied", "Koylene ADL approved for all parts." */
export const say = (text: string, ms = 2000) => { window.dispatchEvent(new CustomEvent(EVENT, { detail: { text, ms } })); };

/** Where `say` shows. The app frame carries it, so every screen has exactly one. At the top, so it never covers Next. */
export function ShortMessage() {
  const [text, setText] = useState("");
  useEffect(() => {
    let timer = 0;
    const show = (e: Event) => { window.clearTimeout(timer); const { text, ms } = (e as CustomEvent<{ text: string; ms: number }>).detail; setText(text); timer = window.setTimeout(() => setText(""), ms); };
    window.addEventListener(EVENT, show);
    return () => { window.removeEventListener(EVENT, show); window.clearTimeout(timer); };
  }, []);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 top-3 z-50 flex justify-center print:hidden">
      {text && <span className="rounded-[10px] bg-ink px-4 py-2.5 text-[15px] font-semibold text-surface shadow-md">{text}</span>}
    </div>
  );
}
