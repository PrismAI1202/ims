import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Explain } from "@/components/info-tip";
import { nextSort, sortParam, type SortBy, type SortState } from "@/lib/sort";

/** A column title that sorts a list the server pages through. `hrefFor` builds the address with the new sort in it. */
export function SortLink<T>({ label, col, now, by, hrefFor, className = "" }: {
  label: string; col: string; now: SortState | null; by: SortBy<T>; hrefFor: (sort: string | undefined) => string; className?: string;
}) {
  const on = now?.key === col, Icon = !on ? ArrowUpDown : now.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
    <Link href={hrefFor(sortParam(nextSort(now, col, by)))} scroll={false} className={`inline-flex min-h-7 items-center gap-1 hover:text-ink ${on ? "text-ink" : ""}`}>
      <span className="sr-only">Sort by </span>{label}<Icon size={13} aria-hidden className={on ? "" : "opacity-40"} />{on && <span className="sr-only">{now.dir === "asc" ? ", lowest first" : ", highest first"}</span>}
    </Link>
    <Explain word={label} />
    </span>
  );
}
