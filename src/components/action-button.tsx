import { cn } from "@/components/ui/cn";

export type ActionLevel = "main" | "soft" | "text" | "risk";

const LEVEL: Record<ActionLevel, string> = {
  main: "bg-primary text-on-primary hover:bg-primary-hover hover:shadow-md",
  soft: "bg-primary-soft text-primary-ink hover:bg-primary/20",
  text: "bg-transparent px-3 text-primary-ink hover:bg-primary-soft",
  risk: "border border-danger-ink bg-surface text-danger-ink hover:bg-danger-bg",
};

/** The four button levels of Traceability and Equivalent groups. One `main` per view. Links that look like buttons use this too. */
export const actionButton = (level: ActionLevel, className?: string) => cn(
  "inline-flex min-h-12 max-w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-4.5 text-[15px] font-semibold md:min-h-11",
  "transition-[background-color,box-shadow,scale] duration-150 active:scale-[0.97] active:duration-100 motion-reduce:transition-none motion-reduce:active:scale-100",
  "disabled:pointer-events-none disabled:opacity-50 aria-busy:opacity-100",
  LEVEL[level], className,
);

/** The same levels at the size for a list row: every button in the row is one height. */
export const rowAction = (level: ActionLevel, className?: string) => actionButton(level, cn("min-h-11 px-3 text-sm md:min-h-10", className));

export function ActionButton({ level, busy = false, busyLabel, className, children, type = "button", disabled, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { level: ActionLevel; busy?: boolean; busyLabel?: string }) {
  return (
    <button type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={actionButton(level, className)} {...rest}>
      {busy && <Spinner />}{busy && busyLabel ? busyLabel : children}
    </button>
  );
}

export const Spinner = () => <span aria-hidden className="size-4 flex-none animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />;
