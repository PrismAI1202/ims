import { cookies } from "next/headers";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { RailLayout, type RailItem } from "@/components/side-rail";

export const railFolded = async () => (await cookies()).get("side-panel")?.value === "folded";

/** A screen made of several lists: which list on the left (it folds), the open one on the right. Filters of one list stay above that list. */
export async function RailFrame(p: { name: string; items: RailItem[]; open: string | null; children: React.ReactNode }) {
  return <RailLayout {...p} folded={await railFolded()} />;
}

/** The headings inside the open part, one underlined row; it scrolls sideways on a phone. `n` is what waits there. */
export function RailTabs({ label, tabs }: { label: string; tabs: { key: string; label: string; href: string; active: boolean; n?: number }[] }) {
  return (
    <nav aria-label={label} className="flex gap-x-6 overflow-x-auto border-b border-line print:hidden">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} scroll={false} aria-current={t.active ? "page" : undefined}
          className={cn("flex min-h-11 flex-none items-center gap-1.5 whitespace-nowrap border-b-[3px] text-[15px]", t.active ? "border-primary font-semibold text-ink" : "border-transparent font-medium text-ink-2 hover:text-ink")}>
          {t.label}{!!t.n && <span className="rounded-md bg-warn-bg px-1.5 text-[13px] font-semibold text-warn-ink"><span className="sr-only">waiting: </span>{t.n}</span>}
        </Link>
      ))}
    </nav>
  );
}
