import { PrintButton } from "@/components/print-button";
import { CrumbTail } from "@/components/breadcrumbs";
import { notFound } from "next/navigation";
import { requireAnyPermission } from "@/server/auth/guard";
import { PdirSheet } from "@/components/dispatch/pdir-sheet";
import { pdirReport } from "@/server/services/pdir";

export const instant = false;

/** The printable pre-dispatch inspection report of a load. QA and dispatch can open it. */
export default async function PdirPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAnyPermission("dispatch.manage", "pdi.release");
  const r = await pdirReport((await params).id);
  if (!r) notFound();
  const d = r.dispatch;
  return (
    <div className="max-w-4xl space-y-5 rounded-lg border bg-white p-6 text-sm text-black print:border-0 print:p-0">
      <CrumbTail items={[{ label: "Dispatches", href: "/orders?kind=dispatch" }, { label: d.dcNumber, href: `/dispatch/${d.id}` }, { label: "Inspection report" }]} />
      <div className="flex justify-end print:hidden"><PrintButton>Print report</PrintButton></div>
      <PdirSheet report={r} />
    </div>
  );
}
