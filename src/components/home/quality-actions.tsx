import Link from "next/link";
import { Boxes, ClipboardCheck, Factory, PackageCheck, Truck, type LucideIcon } from "lucide-react";
import { can, canView } from "@/server/auth/permissions";
import { Eyebrow } from "@/components/ui";
import type { HomeProps } from "./types";

// QA's key actions, as the Planner's and the store's (same card): do the checks, or look into what fails.
const ACTIONS: { href: string; label: string; sub: string; icon: LucideIcon; dive: boolean }[] = [
  { href: "/receive", label: "Check goods received", sub: "IQC at the dock, before the GRN", icon: PackageCheck, dive: false },
  { href: "/quality", label: "Perform QC", sub: "First QC, Final QC and PDI", icon: ClipboardCheck, dive: false },
  { href: "/dashboard?dive=supplier#deep-dive", label: "Check supplier defects", sub: "Lots that failed IQC, by supplier", icon: Truck, dive: true },
  { href: "/dashboard?dive=moulding#deep-dive", label: "Check moulding failures", sub: "Press rejects and First QC, by product", icon: Factory, dive: true },
  { href: "/dashboard?dive=assembly#deep-dive", label: "Check assembly failures", sub: "Final QC, by product", icon: Boxes, dive: true },
];

export function QualityActions({ user }: HomeProps) {
  const actions = ACTIONS.filter((a) => a.href !== "/receive" || (canView(user, "grn") && can(user, "qc.inspect"))).filter((a) => !a.dive || (can(user, "qc.inspect") && user.home.includes("quality-deepdive")));
  return (
    <section className="space-y-2">
      <Eyebrow>Quick actions</Eyebrow>
      <nav aria-label="Quick actions">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
          {actions.map((a) => (
            <li key={a.label}>
              <Link href={a.href} className="flex h-full min-h-28 flex-col justify-between gap-2 rounded-xl border border-border bg-surface p-3 text-left transition-colors hover:border-border-strong hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2">
                <span className="grid size-9 place-items-center rounded-lg bg-[#1D4ED8] text-white"><a.icon className="size-5" aria-hidden /></span>
                <span className="space-y-0.5">
                  <span className="block text-sm font-semibold leading-tight text-ink">{a.label}</span>
                  <span className="block text-xs text-ink-3">{a.sub}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </section>
  );
}
