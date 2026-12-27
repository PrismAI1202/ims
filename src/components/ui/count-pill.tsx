import { cn } from "./cn";

/** Work waiting: a red number. `quiet`: the words for screen readers are said elsewhere. */
export function CountPill({ n, className, quiet = false }: { n: number | undefined; className?: string; quiet?: boolean }) {
  if (!n) return null;
  return (
    <span aria-hidden={quiet || undefined} className={cn("min-w-5 flex-none rounded-full bg-danger px-1.5 text-center font-mono text-[11px] font-bold leading-5 text-white", className)}>
      {!quiet && <span className="sr-only">, waiting: </span>}{n > 99 ? "99+" : n}
    </span>
  );
}
