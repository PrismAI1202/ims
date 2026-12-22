import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { canView } from "@/server/auth/permissions";
import { confirmPo, deleteDraftPo, draftPo, draftPos, poFormData, saveDraftAndAsk, saveDraftPo, type PoInput } from "@/server/services/customer-po";
import { tellBomMaker } from "@/server/part-request-push";
import type { PoGrid } from "@/lib/customer-po";
import { CustomerPoEditor, type EditorInitial } from "@/components/customer-po-editor";
import { CustomerPoDrafts } from "@/components/customer-po-drafts";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, Flash } from "@/components/flash";
import { PageHeader } from "@/components/ui";

export const instant = false;

function readInput(formData: FormData, userId: string): PoInput {
  let grid: PoGrid = { weeks: 4, rows: [] };
  try { grid = JSON.parse(String(formData.get("grid") ?? "")); } catch { /* an empty grid is refused by the checks */ }
  return {
    id: String(formData.get("id") ?? "") || undefined,
    customerId: String(formData.get("customerId") ?? ""), poNumber: String(formData.get("poNumber") ?? ""),
    poDate: String(formData.get("poDate") ?? ""), closeDate: String(formData.get("closeDate") ?? ""), notes: String(formData.get("notes") ?? ""),
    grid, userId,
  };
}

async function confirm(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  let msg = "";
  return runAction("/demand", () => msg, async () => {
    const r = await confirmPo(readInput(formData, user.id));
    msg = `PO ${r.poNumber} confirmed: ${r.lines} delivery line${r.lines === 1 ? "" : "s"}.`;
  }, "/demand/po/new");
}

async function saveDraft(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  let id = "";
  return runAction(() => `/demand/po/new?draft=${id}&saved=1`, "Draft saved. Nothing is planned or bought for it until you confirm it.", async () => {
    id = (await saveDraftPo(readInput(formData, user.id))).id;
  }, "/demand/po/new");
}

async function ask(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  let id = "", n = 0;
  return runAction(() => `/demand/po/new?draft=${id}&saved=1`, () => `Draft saved, and the admin was asked for ${n === 1 ? "the BOM" : `${n} BOMs`}. You can confirm the PO once ${n === 1 ? "it is" : "they are"} there.`, async () => {
    const r = await saveDraftAndAsk({ ...readInput(formData, user.id), userName: user.name });
    id = r.id; n = r.asked.length;
    tellBomMaker(r.asked, r.poNumber, user);
  }, "/demand/po/new");
}

async function removeDraft(formData: FormData) {
  "use server";
  await requirePermission("mrp.plan");
  return runAction("/demand", "Draft deleted.", async () => { await deleteDraftPo(String(formData.get("id"))); });
}

export default async function NewCustomerPoPage({ searchParams }: { searchParams: Promise<{ draft?: string; saved?: string; error?: string; ok?: string }> }) {
  const user = await requireView("demand");
  const sp = await searchParams;
  const [data, draft, drafts] = await Promise.all([poFormData(), sp.draft ? draftPo(sp.draft) : Promise.resolve(null), draftPos()]);
  const now = new Date();
  const initial: EditorInitial = draft ?? {
    customerId: "", poNumber: "", poDate: now.toISOString().slice(0, 10), closeDate: "", notes: "", grid: { weeks: 4, rows: [] },
  };
  const orders = canView(user, "orders") ? "/orders?dir=sell" : "/demand";

  return (
    <div className="space-y-4">
      <Link href={orders} className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-accent"><ChevronLeft size={16} aria-hidden /> Back to orders</Link>
      <PageHeader eyebrow="CUSTOMER DEMAND" title={draft ? `Customer PO ${draft.poNumber} (draft)` : "New Customer PO"}
        subtitle="Log the customer's PO: paste the table from their email, upload the Excel template, or type it in" />
      {draft && sp.saved && sp.ok ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-ok-bg px-4 py-3 text-sm font-medium text-ok-ink">
          <span className="min-w-0 flex-1 basis-64">{sp.ok}</span>
          <span className="flex flex-wrap gap-2"><Link href={orders} className={btnCls}>Back to orders</Link><Link href="/demand/po/new" className={btnSecondaryCls}>New customer PO</Link></span>
        </div>
      ) : <Flash error={sp.error} ok={sp.ok} />}
      {sp.draft && !draft && <Flash error="That draft is gone: it was confirmed or deleted." />}
      {!sp.draft && <CustomerPoDrafts drafts={drafts} />}

      <CustomerPoEditor key={draft?.id ?? "new"} customers={data.customers} parts={data.parts} requests={data.requests} initial={initial} confirm={confirm} saveDraft={saveDraft} ask={ask} />

      {draft && (
        <Form action={removeDraft} className="flex justify-end">
          <input type="hidden" name="id" value={draft.id} />
          <button className="min-h-9 cursor-pointer text-sm font-semibold text-danger">Delete this draft</button>
        </Form>
      )}
    </div>
  );
}
