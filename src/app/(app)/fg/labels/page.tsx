import { PrintButton } from "@/components/print-button";
import { Form } from "@/components/form";
import { notFound, redirect } from "next/navigation";
import { requireView, requirePermission, runAction } from "@/server/auth/guard";
import { boxLabel } from "@/server/services/fg";
import { DomainError } from "@/server/services/inventory";
import { printerFromEnv, sendZpl, zplBoxLabel } from "@/server/services/zpl";
import { LabelCard } from "@/components/label-card";
import { DownloadLink } from "@/components/download-link";
import { btnCls, Flash } from "@/components/flash";

export const instant = false;

async function printToPrinter(formData: FormData) {
  "use server";
  await requirePermission("fg.pack");
  const boxes = String(formData.get("boxes") || "");
  const target = printerFromEnv();
  return runAction(`/fg/labels?boxes=${encodeURIComponent(boxes)}`, "Sent to the label printer.", async () => {
    if (!target) throw new DomainError("No label printer is configured. Set PRINTER_HOST.");
    const labels = (await Promise.all(boxes.split(",").map((c) => c.trim()).filter(Boolean).slice(0, 200).map((c) => boxLabel(c)))).filter((l) => l !== null);
    if (labels.length === 0) throw new DomainError("No labels to print.");
    try {
      await sendZpl(target, labels.map((l) => zplBoxLabel(l, l.boxCode)).join(""));
    } catch (e) {
      throw new DomainError(e instanceof Error ? e.message : "Printing failed.");
    }
  });
}

export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ boxes?: string; error?: string; ok?: string }> }) {
  await requireView("fg");
  const { boxes, error, ok } = await searchParams;
  const codes = (boxes ?? "").split(",").map((c) => c.trim()).filter(Boolean).slice(0, 200);
  // Opened from a menu or bookmark rather than after packing: send them where labels are made.
  if (codes.length === 0) redirect("/fg?error=" + encodeURIComponent("Pack or pick boxes first, then print their labels from here."));

  const labels = (await Promise.all(codes.map((c) => boxLabel(c)))).filter((l) => l !== null);
  if (labels.length === 0) notFound();

  return (
    <div className="space-y-4">
      <Flash error={error} ok={ok} />
      <div className="flex flex-wrap items-center gap-4 text-sm text-ink-2 print:hidden">
        <span>{labels.length} label{labels.length > 1 ? "s" : ""}</span>
        <PrintButton>Print labels</PrintButton>
        <DownloadLink href={`/api/v1/zpl?boxes=${encodeURIComponent(codes.join(","))}`}>Download ZPL for a thermal printer</DownloadLink>
        {printerFromEnv() && (
          <Form action={printToPrinter}><input type="hidden" name="boxes" value={codes.join(",")} /><button className={btnCls}>Send to label printer</button></Form>
        )}
      </div>
      <div className="flex flex-wrap gap-4 print:block">
        {labels.map((l) => <LabelCard key={l.boxCode} label={l} boxCode={l.boxCode} />)}
      </div>
    </div>
  );
}
