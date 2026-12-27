"use client";

import { Copy } from "lucide-react";
import { say } from "@/components/short-message";

/** Copies without navigator.clipboard, which plain http:// addresses (a phone on the plant's network) don't have. */
function copyOld(text: string): boolean {
  const el = document.createElement("textarea"), had = document.activeElement as HTMLElement | null;
  el.value = text; el.readOnly = true; el.style.cssText = "position:fixed;top:0;opacity:0";
  document.body.append(el); el.select(); el.setSelectionRange(0, text.length);
  try { return document.execCommand("copy"); } catch { return false; } finally { el.remove(); had?.focus({ preventScroll: true }); }
}

export function CopyCode({ code }: { code: string }) {
  async function copy() {
    let done = false;
    try { if (navigator.clipboard) { await navigator.clipboard.writeText(code); done = true; } } catch { /* refused: the old way may still work */ }
    say(done || copyOld(code) ? "Copied" : "Couldn't copy. Select the code and copy it.");
  }
  return (
    <button type="button" onClick={copy} aria-label="Copy the code" title="Copy the code"
      className="inline-flex size-11 flex-none cursor-pointer items-center justify-center rounded-[10px] text-ink-2 transition-[background-color,scale] duration-150 hover:bg-primary-soft hover:text-primary-ink active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 print:hidden">
      <Copy size={20} aria-hidden />
    </button>
  );
}
