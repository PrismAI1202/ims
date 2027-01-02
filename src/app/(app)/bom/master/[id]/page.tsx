import { CrumbTail } from "@/components/breadcrumbs";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MASTER_BOMS } from "@/lib/breadcrumbs";
import { requireView } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { bomRows } from "@/server/services/bom-view";
import { masterBomRows, masterFormOptions, usableStock } from "@/server/services/master-bom";
import { MasterMaterials } from "@/components/bom/master-materials";
import { FreshForm } from "@/components/fresh-form";
import { MasterBomForm, type MasterPayload } from "@/components/bom/master-bom-form";
import { actionButton } from "@/components/action-button";
import { BomsFrame } from "@/components/bom/boms-frame";
import { QcStrip } from "@/components/bom/qc-strip";
import { Flash } from "@/components/flash";
import { SetupHead } from "@/components/setup/setup";
import { Badge, Chip, DataTable, Mono } from "@/components/ui";
import { partQc } from "@/server/services/bom-editor";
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
  const [rows, stock, options, qcs] = await Promise.all([editing ? null : bomRows(), editing ? {} : usableStock(ids), editing ? masterFormOptions() : null, editing ? null : partQc()]);
  const partIds = new Set(master.parts.map((p) => p.itemId));
  const initial: MasterPayload = {
    fgItemId: master.fgItemId, newAssembly: null, model: master.model ?? "", defaultQty: String(master.defaultQty), customerIds: master.customers.map((c) => c.id),
    parts: master.parts.map((p) => ({ mode: "pick", itemId: p.itemId, code: "", name: "", qty: String(p.qty) })),
    materials: master.materials.map((m) => ({ itemId: m.itemId, qty: String(m.qty), supplierId: m.supplierId ?? "" })),
    alternates: { grades: master.alternates.map((a) => `${a.forItemId}|${a.gradeId}`), limits: Object.fromEntries(master.alternates.flatMap((a) => (a.maxPct === null ? [] : [[a.forItemId, String(a.maxPct)]]))) },
  };
  const canPresets = can(user, "masters.manage"), qc = qcs?.[master.fgItemId];

  if (editing && options) return (
    <BomsFrame user={user} open="boms">
      <CrumbTail items={[MASTER_BOMS, { label: master.title, href: base }, { label: "Edit" }]} />
      <SetupHead back={base} backLabel="Back to the master BOM" title={master.title} sub={`${master.model ? master.name : master.code} · Edit master BOM`} />
      <Flash error={sp.error} />
      <FreshForm><MasterBomForm action={saveMasterAction} draft={saveMasterDraftAction} back={`${base}?edit=1`} initial={initial} canPresets={canPresets}
        {...options} assemblies={[{ id: master.fgItemId, code: master.code, name: master.name }]} cancel={<Link href={base} className={actionButton("text")}>Cancel</Link>} /></FreshForm>
    </BomsFrame>
  );
  return (
    <BomsFrame user={user} open="boms">
      <CrumbTail items={[MASTER_BOMS, { label: master.title }]} />
      <SetupHead back={MASTER_BOMS.href!} backLabel="Back to master BOMs" title={master.title} sub={`${master.model ? master.name : master.code} · Master BOM`}
        right={canEdit && <Link href={`${base}?edit=1`} className={actionButton("main")}>Edit master BOM</Link>} />
      <Flash error={sp.error} ok={sp.ok} />
      {qc && <QcStrip title="QC for the assembly" qc={qc} itemId={master.fgItemId} edit={canPresets} />}
      <dl className="flex flex-wrap items-end gap-x-8 gap-y-2 rounded-[10px] border border-line bg-surface p-4 md:px-6">
        <div>
          <dt className="text-sm text-ink-2">{master.customers.length === 1 ? "Customer" : "Customers"}</dt>
          <dd className="flex flex-wrap gap-1.5 pt-0.5">{master.customers.length ? master.customers.map((c) => <Chip key={c.id}>{c.name}</Chip>) : <span className="text-[15px] text-ink-3">None set</span>}</dd>
        </div>
        {master.model && <div><dt className="text-sm text-ink-2">Model</dt><dd className="text-[15px] font-medium">{master.model}</dd></div>}
        <div><dt className="text-sm text-ink-2">Made of</dt><dd className="text-[15px] font-medium">{master.parts.map((p) => `${num(p.qty)} × ${p.code}`).join(" + ")}</dd></div>
      </dl>
      <MasterMaterials master={master} boms={(rows?.all ?? []).filter((r) => partIds.has(r.fgItemId))} stock={stock} />
      {master.alternates.length > 0 && (
        <section className="space-y-3" aria-label="Stand-ins">
          <h2 className="text-lg font-semibold">Stand-ins</h2>
          <DataTable>
            <thead><tr><th>In place of</th><th>Stand-in</th><th>QA</th><th className="text-right">How much</th></tr></thead>
            <tbody>{master.alternates.map((a) => (
              <tr key={a.gradeId}><td><Mono>{a.forCode}</Mono></td><td><strong>{a.name}</strong> <span className="text-ink-3">{a.supplier}</span></td><td>{a.approved ? <Badge tone="ok">Approved</Badge> : <Badge tone="warn">Not approved now</Badge>}</td>
                <td className="text-right font-mono" data-sort={a.maxPct ?? 100}>{a.maxPct === null ? "All of it" : `Up to ${a.maxPct}% of it`}</td></tr>
            ))}</tbody>
          </DataTable>
        </section>
      )}
    </BomsFrame>
  );
}
