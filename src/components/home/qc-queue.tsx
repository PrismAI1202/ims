import Link from "next/link";
import { can } from "@/server/auth/permissions";
import { pdirWaiting } from "@/server/services/pdir";
import { pendingCounts } from "@/server/services/quality";
import { qualityHref, qualityTabs, QUALITY_TAB_LABEL, TAB_STAGE } from "@/lib/quality-tabs";
import { Card, SectionTitle } from "@/components/ui";
import type { HomeProps } from "./types";

/** What waits at each check this user's role does (each Quality tab has its own permission). */
export async function QcQueue({ user }: HomeProps) {
  const tabs = qualityTabs(user.permissions).filter((t) => t !== "inward" || can(user, "qc.inspect"));
  if (tabs.length === 0) return null;
  const [pending, toLoad] = await Promise.all([pendingCounts(), pdirWaiting()]);
  return (
    <Card className="space-y-3">
      <SectionTitle>QC queue</SectionTitle>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {tabs.map((t) => {
          const n = t === "pdir" ? toLoad : pending[TAB_STAGE[t]];
          return (
            <Link key={t} href={qualityHref(t)} className={`flex min-h-20 flex-col justify-between rounded-xl px-3.5 py-3 ${n ? "bg-accent text-white" : "bg-canvas text-ink"}`}>
              <span className="text-xs font-semibold opacity-85">{QUALITY_TAB_LABEL[t]}</span>
              <span className="font-display text-2xl font-extrabold">{n.toLocaleString()}</span>
            </Link>
          );
        })}
      </div>
    </Card>
  );
}
