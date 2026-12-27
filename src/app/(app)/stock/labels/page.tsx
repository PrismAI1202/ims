import { PrintButton } from "@/components/print-button";
import { CrumbTail } from "@/components/breadcrumbs";
import { db } from "@/server/db";
import { requireView } from "@/server/auth/guard";
import { Flash } from "@/components/flash";
import { lotQty, lotQtySelect } from "@/lib/lot-qty";

export const instant = false;

// Lot tags for what the store counts and stores: lot number as Code 128 (any handheld scanner reads it), with the item, quantity,
// date and supplier, or where a returned lot came from.
export default async function LotLabelsPage({ searchParams }: { searchParams: Promise<{ lots?: string; back?: string; ok?: string }> }) {
  await requireView("stock");
  const sp = await searchParams;
  const numbers = (sp.lots ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 500);
  const lots = await db.lot.findMany({
    where: { lotNumber: { in: numbers } }, orderBy: { lotNumber: "asc" },
    include: { item: true, ...lotQtySelect, grnLine: { select: { grn: { select: { po: { select: { supplier: { select: { name: true } } } } } } } } },
  });
  const back = sp.back?.startsWith("/stock") ? sp.back : "/stock";
  return (
    <div className="space-y-4">
      <div className="print:hidden"><Flash ok={sp.ok} /></div>
      <div className="flex flex-wrap items-center gap-4 text-sm text-ink-2 print:hidden">
        <CrumbTail items={[{ label: "Stock", href: back }, { label: "Lot labels" }]} />
        <span>{lots.length} lot label{lots.length === 1 ? "" : "s"}</span>
        {lots.length > 0 && <PrintButton>Print labels</PrintButton>}
      </div>
      {lots.length === 0 && <p className="text-sm text-ink-3">No lots to print.</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 print:grid-cols-3">
        {lots.map((l) => (
          <div key={l.id} className="break-inside-avoid space-y-1 rounded-md border-2 border-ink bg-white p-3 text-center text-black">
            <div className="font-mono text-lg font-semibold">{l.lotNumber}</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/v1/barcode?type=code128&text=${encodeURIComponent(l.lotNumber)}`} alt={`Barcode ${l.lotNumber}`} className="mx-auto h-14" />
            <div className="text-sm font-semibold">{l.item.code}{l.packNo ? ` · pack ${l.packNo}` : ""}</div>
            <div className="truncate text-xs">{l.item.name}</div>
            <div className="text-xs">
              {lotQty(l).toLocaleString("en-IN")} {l.item.uom} · {l.receivedAt.toISOString().slice(0, 10)}
              {l.grnLine ? ` · ${l.grnLine.grn.po.supplier.name}` : l.returnSource ? ` · return (${l.returnSource.replace("_", " ").toLowerCase()})` : ""}
              {l.make ? ` · ${l.make}` : ""}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
