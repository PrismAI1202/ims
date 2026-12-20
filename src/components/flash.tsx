import { FlashBox } from "./flash-box";
import { buttonClass } from "./ui/button";
import { cn } from "./ui/cn";
import { inputClass } from "./ui/input-class";

/** A page's message after an action or a refusal; the ✕ closes it (FlashBox). */
export function Flash({ error, ok }: { error?: string; ok?: string }) {
  if (!error && !ok) return null;
  return <FlashBox tone={error ? "error" : "ok"} text={(error ?? ok)!} />;
}

// Old helper names, new look (docs/superpowers/specs/2026-12-13-ui-foundation-design.md): every screen updates at once.
// h-auto + min-h: old callers put inputCls on textareas and file inputs, which must grow with their content.
export const inputCls = cn("mt-1", inputClass, "h-auto min-h-12 md:h-auto md:min-h-10");
export const btnCls = buttonClass({ variant: "primary" });
export const btnSecondaryCls = buttonClass({ variant: "secondary" });
export const btnOkCls = cn(buttonClass({ variant: "primary" }), "bg-ok-ink text-surface hover:bg-ok-ink");
export const btnWarnCls = cn(buttonClass({ variant: "secondary" }), "border-warn-ink bg-warn-bg text-warn-ink hover:bg-warn-bg");
export const btnDangerCls = buttonClass({ variant: "danger" });
