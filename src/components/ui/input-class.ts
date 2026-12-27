import { cn } from "./cn";

/** Shared look of every text control. Plain module (no "use client") so server files can import the string. */
export const inputClass = cn(
  "h-12 w-full min-w-0 rounded-[10px] border border-border-strong bg-surface px-3.5 text-base text-ink md:h-10",
  "placeholder:text-ink-3 focus:border-primary focus:shadow-[0_0_0_3px_var(--primary-soft)] focus:outline-none",
  "read-only:border-line read-only:bg-surface-sunken",
  "aria-[invalid=true]:border-danger-ink aria-[invalid=true]:bg-danger-bg",
);
