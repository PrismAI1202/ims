import Link from "next/link";
import { FileText } from "lucide-react";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { confirmPo, deleteDraftPo, draftPo, poFormData, saveDraftPo, type PoInput } from "@/server/services/customer-po";
import type { PoGrid } from "@/lib/customer-po";
import { CustomerPoEditor, type EditorInitial } from "@/components/customer-po-editor";
import { Form } from "@/components/form";
import { Flash } from "@/components/flash";
import { Card, Mono, PageHeader } from "@/components/ui";

export const instant = false;

function readInput(formData: FormData, userId: string): PoInput {
  let grid: PoGrid = { weeks: 4, rows: [] };
  try { grid = JSON.parse(String(formData.get("grid") ?? "")); } catch { /* an empty grid is refused by the checks */ }
  return {
    id: String(formData.get("id") ?? "") || undefined,
    customerId: String(formData.get("customerId") ?? ""), poNumber: String(formData.get("poNumber") ?? ""),
    poDate: String(formData.get("poDate") ?? ""), month: String(formData.get("month") ?? ""), notes: String(formData.get("notes") ?? ""),
    grid, userId,
  };
}

async function confirm(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  let msg = "";
  return runAction("/demand", () => msg, async () => {
    const r = await confirmPo(readInput(formData, user.id));
    msg = `PO ${r.poNumber} confirmed: ${r.lines} delivery line${r.lines === 1 ? "" : "s"}${r.newParts.length ? `, ${r.newParts.length} new part${r.newParts.length === 1 ? "" : "s"} created (${r.newParts.join(", ")})` : ""}.`;
  }, "/demand/po/new");
}

async function saveDraft(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  let id = "";
  return runAction(() => `/demand/po/new?draft=${id}`, "Draft saved. It stays out of MRP and the plan until you confirm it.", async () => {
    id = (await saveDraftPo(readInput(formData, user.id))).id;
  }, "/demand/po/new");
}

async function removeDraft(formData: FormData) {
  "use server";
  await requirePermission("mrp.plan");
  return runAction("/demand/po/new", "Draft deleted.", async () => { await deleteDraftPo(String(formData.get("id"))); });
}

export default async function NewCustomerPoPage({ searchParams }: { searchParams: Promise<{ draft?: string; error?: string; ok?: string }> }) {
  await requireView("demand");
  const sp = await searchParams;
  const [data, draft] = await Promise.all([poFormData(), sp.draft ? draftPo(sp.draft) : Promise.resolve(null)]);
  const now = new Date();
  const initial: EditorInitial = draft ?? {
    customerId: "", poNumber: "", poDate: now.toISOString().slice(0, 10), month: now.toISOString().slice(0, 7), notes: "", grid: { weeks: 4, rows: [] },
  };
  const others = data.drafts.filter((d) => d.id !== draft?.id);

  return (
    <div className="space-y-4">
      <PageHeader eyebrow="CUSTOMER DEMAND" title={draft ? `Customer PO ${draft.poNumber} (draft)` : "New Customer PO"}
        subtitle="Log the customer's PO: paste the table from their email, upload the Excel template, or type it in" />
      <Flash error={sp.error} ok={sp.ok} />
      {sp.draft && !draft && <Flash error="That draft is gone: it was confirmed or deleted." />}

      {others.length > 0 && (
        <Card className="space-y-2">
          <h2 className="text-sm font-semibold">Your drafts</h2>
          <ul className="divide-y divide-line text-sm">
            {others.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/demand/po/new?draft=${d.id}`} className="flex min-w-0 items-center gap-2 font-semibold text-accent">
                  <FileText size={16} aria-hidden /> <Mono>{d.poNumber}</Mono> · {d.customer}
                  <span className="font-normal text-ink-3">· {d.rows} part{d.rows === 1 ? "" : "s"} · saved {d.updatedAt.toISOString().slice(0, 16).replace("T", " ")}</span>
                </Link>
                <Form action={removeDraft}><input type="hidden" name="id" value={d.id} /><button className="min-h-9 cursor-pointer text-xs font-semibold text-danger">Delete draft</button></Form>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <CustomerPoEditor key={draft?.id ?? "new"} customers={data.customers} parts={data.parts} initial={initial} confirm={confirm} saveDraft={saveDraft} />

      {draft && (
        <Form action={removeDraft} className="flex justify-end">
          <input type="hidden" name="id" value={draft.id} />
          <button className="min-h-9 cursor-pointer text-sm font-semibold text-danger">Delete this draft</button>
        </Form>
      )}
    </div>
  );
}
