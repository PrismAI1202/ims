import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireView } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { bomRows } from "@/server/services/bom-view";
import { masterBomRows, masterFormOptions, usableStock } from "@/server/services/master-bom";
import { MasterMaterials } from "@/components/bom/master-materials";
import { MasterBomForm, type MasterPayload } from "@/components/bom/master-bom-form";
import { btnCls, Flash } from "@/components/flash";
import { Chip, PageHeader } from "@/components/ui";
import { num } from "@/components/partners/format";
import { saveMasterAction, saveMasterDraftAction } from "../../actions";

export const instant = false;

/**
 * One master BOM: an assembly, the parts it is made of (each with its own BOM), its inserts and packing, and what a number of
 * assemblies needs from the stores. Roles with `bom.manage` edit it in place (`?edit=1`).
 */
export default async function MasterBomPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string; error?: string; ok?: string }> }) {
  const user = await requireView("bom");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [master] = await masterBomRows(undefined, { id });
  if (!master) notFound();
  const canEdit = can(user, "bom.manage"), editing = canEdit && sp.edit === "1";
  const base = `/bom/master/${id}`;
  const ids = [...master.parts.map((p) => p.itemId), ...master.materials.map((m) => m.itemId)];
  const [rows, stock, options] = await Promise.all([editing ? null : bomRows(), editing ? {} : usableStock(ids), editing ? masterFormOptions() : null]);
  const partIds = new Set(master.parts.map((p) => p.itemId));
  const initial: MasterPayload = {
    fgItemId: master.fgItemId, newAssembly: null, model: master.model ?? "", defaultQty: String(master.defaultQty), customerIds: master.customers.map((c) => c.id),
    parts: master.parts.map((p) => ({ mode: "pick", itemId: p.itemId, code: "", name: "", qty: String(p.qty) })),
    materials: master.materials.map((m) => ({ itemId: m.itemId, qty: String(m.qty), supplierId: m.supplierId ?? "" })),
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Link href="/bom?show=master" className="-ml-1 flex min-h-9 w-fit items-center gap-1 text-sm font-semibold text-ink-2 hover:text-accent"><ChevronLeft size={16} aria-hidden /> All master BOMs</Link>
        <PageHeader eyebrow="Master BOM" title={master.title} subtitle={[master.model ? master.name : master.code, `${master.parts.length} ${master.parts.length === 1 ? "part" : "parts"}`].join(" · ")}
          right={canEdit && !editing ? <Link href={`${base}?edit=1`} scroll={false} className={btnCls}>Edit master BOM</Link> : undefined}>
          <dl className="flex flex-wrap items-end gap-x-8 gap-y-2">
            <div>
              <dt className="text-xs font-semibold text-ink-3">{master.customers.length === 1 ? "Customer" : "Customers"}</dt>
              <dd className="flex flex-wrap gap-1.5 pt-0.5">{master.customers.length ? master.customers.map((c) => <Chip key={c.id}>{c.name}</Chip>) : <span className="text-sm text-ink-3">None set</span>}</dd>
            </div>
            {master.model && <div><dt className="text-xs font-semibold text-ink-3">Model</dt><dd className="text-sm">{master.model}</dd></div>}
            <div><dt className="text-xs font-semibold text-ink-3">Made of</dt><dd className="text-sm">{master.parts.map((p) => `${num(p.qty)} × ${p.code}`).join(" + ")}</dd></div>
          </dl>
        </PageHeader>
      </div>
      <Flash error={sp.error} ok={editing ? undefined : sp.ok} />

      {editing && options ? (
        <section className="space-y-3 rounded-2xl border border-line bg-white p-4" aria-label="Edit master BOM">
          <h2 className="text-sm font-semibold">Edit master BOM</h2>
          <MasterBomForm action={saveMasterAction} draft={saveMasterDraftAction} back={`${base}?edit=1`} initial={initial}
            {...options} assemblies={[{ id: master.fgItemId, code: master.code, name: master.name }]}
            cancel={<Link href={base} scroll={false} className="text-sm font-semibold text-ink-2">Cancel</Link>} />
        </section>
      ) : (
        <MasterMaterials master={master} boms={(rows?.all ?? []).filter((r) => partIds.has(r.fgItemId))} stock={stock} />
      )}
    </div>
  );
}
