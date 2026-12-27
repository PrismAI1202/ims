import { db } from "@/server/db";
import { redirect } from "next/navigation";
import { requireUser } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { DownloadLink } from "@/components/download-link";

export const instant = false;

// Rack/shelf/bin labels: Code 128, so any handheld scanner reads them without a camera. `?bins=A-01-01,…` prints only those
// (the Stores bin map's "Print bin label").
export default async function BinLabelsPage({ searchParams }: { searchParams: Promise<{ bins?: string }> }) {
  // Materials used to own bins; whoever may edit the store layout needs the labels for the bins they add.
  const user = await requireUser();
  if (!canView(user, "masters") && !can(user, "bins.manage")) redirect("/dashboard?error=" + encodeURIComponent("Your role can't print bin labels: it needs Materials or \"Edit layout\" on Stores. Ask an admin to add it under Settings · Roles & access."));
  const only = ((await searchParams).bins ?? "").split(",").map((c) => c.trim()).filter(Boolean).slice(0, 500);
  const bins = await db.location.findMany({ where: { type: "STORAGE", active: true, ...(only.length ? { code: { in: only } } : {}) }, orderBy: { code: "asc" } });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4 text-sm text-ink-2 print:hidden">
        <span>{bins.length} bin label{bins.length === 1 ? "" : "s"}. Use your browser&apos;s Print.</span>
        <DownloadLink href={`/api/v1/zpl?bins=${encodeURIComponent(bins.map((b) => b.code).join(","))}`}>Download ZPL for a thermal printer</DownloadLink>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 print:grid-cols-3">
        {bins.map((b) => (
          <div key={b.id} className="break-inside-avoid rounded-md border-2 border-ink bg-white p-3 text-center text-black">
            <div className="font-mono text-2xl font-medium">{b.code}</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/v1/barcode?type=code128&text=${encodeURIComponent(b.code)}`} alt={`Barcode ${b.code}`} className="mx-auto mt-1 h-16" />
          </div>
        ))}
      </div>
    </div>
  );
}
