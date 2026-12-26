import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui";
import { buttonClass } from "@/components/ui/button";

/**
 * Placeholder body for a screen that has a Home button but is not built yet: what it will do, and a way back.
 * Same look as EmptyState (ui/status.tsx), written out here because that one is a client component and a server page
 * cannot hand it an icon component.
 */
export function ComingSoon({ icon: Icon, title, points }: { icon: LucideIcon; title: string; points: string[] }) {
  return (
    <Card>
      <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
        <span className="flex size-14 items-center justify-center rounded-[10px] bg-primary-soft text-primary-ink"><Icon size={24} aria-hidden /></span>
        <b>{title}</b>
        <p className="max-w-sm text-sm text-ink-3">This screen is being built. It will:</p>
        <ul className="max-w-md list-disc space-y-1 pl-5 text-left text-sm text-ink-2">
          {points.map((p) => <li key={p}>{p}</li>)}
        </ul>
        <Link href="/dashboard" className={`mt-2 ${buttonClass({ variant: "secondary", size: "sm" })}`}>Back to Home</Link>
      </div>
    </Card>
  );
}
