import Link from "next/link";
import { Search } from "lucide-react";
import { ScanSearch } from "@/components/scan-search";

/**
 * A search box for list pages. It is a plain GET form, so it works without JavaScript and the result is a
 * shareable URL. `keep` carries the other filters (tab, status…) through the search; `clearHref` resets it.
 * `scan` adds a camera button beside Search, for searches where a product is looked up (a lot tag, box label, bin label or part
 * code): see ScanSearch; `inside` puts it in the box, at the right end. Leave it off for searches of people, suppliers and the like.
 */
export function SearchBar({
  q, placeholder, keep = {}, clearHref, scan,
}: {
  q?: string; placeholder: string; keep?: Record<string, string | undefined>; clearHref: string;
  scan?: { mode?: "text" | "locate"; param?: string; title?: string; hint?: string; inside?: boolean };
}) {
  const { inside = false, ...camera } = scan ?? {};
  return (
    <form method="get" role="search" className="flex gap-2">
      {Object.entries(keep).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
      <div className="relative min-w-0 flex-1">
        <Search size={18} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" />
        <input
          type="search" name="q" aria-label="Search" defaultValue={q} placeholder={placeholder} enterKeyHint="search" autoComplete="off"
          className={`min-h-12 w-full rounded-xl border border-border bg-white pl-10 text-base ${inside ? "pr-13" : "pr-3"}`}
        />
        {scan && inside && <ScanSearch {...camera} keep={keep} className="absolute right-0.5 top-0.5 border-0! bg-transparent! hover:bg-canvas!" />}
      </div>
      {scan && !inside && <ScanSearch {...camera} keep={keep} />}
      <button className="min-h-12 cursor-pointer rounded-xl bg-ink px-4 text-sm font-semibold text-white">Search</button>
      {q && <Link href={clearHref} className="flex min-h-12 items-center rounded-xl px-2 text-sm font-semibold text-accent">Clear</Link>}
    </form>
  );
}
