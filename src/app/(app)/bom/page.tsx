import { Form } from "@/components/form";
import { requireView, requirePermission, runAction } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { DomainError } from "@/server/services/inventory";
import { importBoms, parseBomRows, type BomImportResult } from "@/server/services/bom-import";
import { MAX_UPLOAD_BYTES, readSpreadsheet } from "@/server/services/demand-import";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { actionButton } from "@/components/action-button";
import { BomsFrame } from "@/components/bom/boms-frame";
import { qcMissing } from "@/components/bom/qc-strip";
import { RailTabs } from "@/components/rail-frame";
import { SetupHead } from "@/components/setup/setup";
import { bomEditorOptions, partQc } from "@/server/services/bom-editor";
import { FreshForm } from "@/components/fresh-form";
import { BomForm } from "@/components/bom-form";
import { openPartRequest, rejectPartRequest } from "@/server/services/part-requests";
import { tellPoPlanner } from "@/server/part-request-push";
import { BomRequests } from "@/components/bom/bom-requests";
import { DetailView } from "@/components/detail-view";
import { removeDraftAction, saveBomAction, saveBomDraftAction, saveMasterAction, saveMasterDraftAction } from "./actions";
import { bomDraft, bomsToFinish } from "@/server/services/bom-drafts";
import { masterBomRows, masterFormOptions } from "@/server/services/master-bom";
import { BomDrafts } from "@/components/bom/bom-drafts";
import { MasterTable } from "@/components/bom/master-table";
import { MasterBomForm, type MasterPayload } from "@/components/bom/master-bom-form";
import { redirect } from "next/navigation";
import { DownloadLink } from "@/components/download-link";
import { SearchBar } from "@/components/search-bar";
import { BomTable } from "@/components/bom/bom-table";
import { bomForEditor, bomRows, PLAN_DAYS } from "@/server/services/bom-view";
import { paginate } from "@/server/services/orders";
import { href, matches } from "@/lib/url";
import Link from "next/link";
import { Plus, Upload } from "lucide-react";
import { Badge, Card, PageHeader } from "@/components/ui";
import { Pager } from "@/components/ui/data-table";

export const instant = false;

async function refuse(formData: FormData) {
  "use server";
  const user = await requirePermission("bom.manage");
  let code = "";
  return runAction("/bom", () => `Request for ${code} refused. The planner was told.`, async () => {
    const reason = String(formData.get("reason") ?? "");
    const r = await rejectPartRequest(String(formData.get("id")), reason, user.name);
    code = r.code;
    tellPoPlanner(r.code, { rejected: reason }, user);
  });
}

function importSummary(r: BomImportResult) {
  const parts = [`Imported ${r.created.length + r.replaced.length} BOM${r.created.length + r.replaced.length === 1 ? "" : "s"}`];
  if (r.replaced.length) parts.push(`(${r.replaced.length} replaced)`);
  let msg = parts.join(" ") + ".";
  if (r.skipped.length) msg += ` Skipped ${r.skipped.length} that already exist${r.skipped.length <= 4 ? `: ${r.skipped.join(", ")}` : ""}.`;
  if (r.newItems.length) {
    msg += ` Added ${r.newItems.length} new item${r.newItems.length === 1 ? "" : "s"} to the item master (${r.newItems.map((i) => i.code).slice(0, 6).join(", ")}${r.newItems.length > 6 ? "…" : ""}).`;
    const noLevels = r.newItems.filter((i) => !i.levelsSet).length;
    const noSupplier = r.newItems.filter((i) => i.category !== "FG" && !i.supplierSet).length;
    if (noLevels) msg += ` ${noLevels} ${noLevels === 1 ? "has" : "have"} no stock levels yet: set Min and Reorder point on the item (Materials) so Stores can flag low stock.`;
    if (noSupplier) msg += ` ${noSupplier} ${noSupplier === 1 ? "has" : "have"} no supplier price: add one on the item so MRP can suggest a PO.`;
  }
  return msg;
}

async function importFile(formData: FormData) {
  "use server";
  const user = await requirePermission("bom.manage");
  let msg = "";
  return runAction("/bom", () => msg, async () => {
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new DomainError("Choose a .csv or .xlsx file first.", ["file"]);
    if (file.size > MAX_UPLOAD_BYTES) throw new DomainError("File is larger than 5 MB.");
    const createMissing = formData.get("createMissing") === "on";
    if (createMissing && !can(user, "masters.manage")) throw new DomainError("Creating new parts and materials needs access to Materials. Untick that option, or ask an admin.");
    let rows;
    try {
      rows = await readSpreadsheet(Buffer.from(await file.arrayBuffer()), file.name);
    } catch (e) {
      throw new DomainError(e instanceof Error ? e.message : "Could not read the file.");
    }
    const parsed = parseBomRows(rows);
    msg = importSummary(await importBoms({ groups: parsed.groups, rowErrors: parsed.errors, createMissing, replaceExisting: formData.get("replaceExisting") === "on" }));
  }, "/bom?import=1");
}

type Search = { error?: string; ok?: string; edit?: string; new?: string; import?: string; q?: string; show?: string; page?: string; id?: string; request?: string; part?: string; draft?: string; master?: string };

/**
 * BOMs, for the people who run the parts: what is on the machines this week and whether the stores can cover it, or every part. A row
 * opens the part's BOM (/bom/[id]: the BOM and its alternates, what to bring, and its variance). New BOM, Import and a BOM the planner
 * asked for take the list's place. Editing and importing are for roles with `bom.manage`.
 */
export default async function BomPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("bom");
  const { error, ok, edit, new: isNew, import: isImport, q: rawQ, show, page, id, request, part, draft: draftId, master } = await searchParams;
  // Old addresses: a part opened or edited in the side panel is now its own page.
  if (id) redirect(`/bom/${id}`);
  if (edit) redirect(`/bom/${edit}?edit=1`);
  const q = rawQ?.trim() || undefined;
  const canAddItems = can(user, "masters.manage");
  const canNewItems = canAddItems || can(user, "bom.manage"); // in the editor: a code and name, the admin completes the rest
  const canEdit = can(user, "bom.manage");
  const [{ all, planned }, qc] = await Promise.all([bomRows(), partQc()]);

  // A search always looks through every part.
  const masterView = show === "master";
  const noQc = show === "qc";
  const plan = !q && !masterView && !noQc && (show === "plan" || (show !== "all" && planned.length > 0));
  const found = all.filter((b) => matches(q, b.code, b.name, b.title, b.mould, b.mouldName, ...b.customers.map((c) => c.name), ...b.lines.flatMap((l) => [l.code, l.name, l.supplier ?? ""])));
  const missing = found.filter((b) => qcMissing(qc[b.fgItemId]));
  const pages = paginate(noQc ? missing : found, Number(page) || 1);
  const params = { q, show: plan ? "plan" : masterView ? "master" : noQc ? "qc" : "all", page: !plan && pages.page > 1 ? String(pages.page) : undefined };
  const closeHref = href("/bom", params), at = (n: number) => href("/bom", { q, show: noQc ? "qc" : "all", page: String(n) });
  const short = planned.filter((b) => b.plan!.short.length > 0).length;

  // A draft opens the editor it was saved from, where it stopped (a BOM a planner asked for keeps its request).
  const draft = canEdit && draftId ? await bomDraft(draftId) : null;
  const draftData = (draft?.data ?? {}) as Record<string, unknown>;
  const requestId = request ?? (draft?.kind === "PART" && typeof draftData.requestId === "string" ? draftData.requestId : undefined);
  const requested = canEdit && requestId ? await openPartRequest(requestId) : null;
  const panel = !canEdit ? null : requested ? "new" : isNew || draft?.kind === "PART" ? "new" : master || draft?.kind === "MASTER" ? "master" : isImport ? "import" : null;
  const [{ drafts, requests }, masters] = await Promise.all([canEdit && !panel ? bomsToFinish() : { drafts: [], requests: [] }, panel ? [] : masterBomRows()]);
  const foundDrafts = drafts.filter((d) => matches(q, d.code, d.name));
  const foundMasters = masters.filter((m) => matches(q, m.code, m.name, m.title, ...m.customers.map((c) => c.name), ...m.parts.flatMap((p) => [p.code, p.name]), ...m.materials.flatMap((x) => [x.code, x.name])));
  const masterOptions = panel === "master" ? await masterFormOptions() : null;
  const options = panel === "new" ? await bomEditorOptions() : null;
  const machines = Object.fromEntries(planned.map((b) => [b.fgItemId, [...new Set(b.plan!.runs.map((r) => r.machine))].join(", ")]));
  // New BOM for a part that has one already (`?part=`): the editor opens with that BOM filled in, and saving replaces it.
  const existing = panel === "new" && !requested && !draft && part ? await bomForEditor(part) : null;
  const withBom = panel === "new" && !requested ? all.map((b) => b.fgItemId) : [];

  return (
    <BomsFrame user={user} open="boms">
      {!panel && (
        <PageHeader title="BOMs" subtitle="What goes into each part. Open one to see what to bring for a run." right={canEdit && <>
            <Link href="/bom?import=1" scroll={false} className={actionButton("text")}><Upload size={18} aria-hidden /> Import file</Link>
            <Link href="/bom?master=new" className={actionButton("soft")}><Plus size={18} aria-hidden /> Master BOM</Link>
            <Link href="/bom?new=1" className={actionButton("main")}><Plus size={18} aria-hidden /> BOM</Link>
          </>} />
      )}
      {!panel && <Flash error={error ?? (request && canEdit ? "That request was already dealt with." : undefined)} ok={ok} />}

      {panel === "import" && (
        <DetailView back={closeHref} backLabel="Back to BOMs" title="Import BOMs from a file" subtitle="Excel or CSV, one row per material">
          <Flash error={error} />
          <Card className="space-y-4">
            <Form action={importFile} className="space-y-4">
              <label className="block text-[13px] font-semibold">File (.csv or .xlsx, up to 5 MB)
                <input name="file" type="file" accept=".csv,.xlsx" required className={`${inputCls} bg-white py-2.5 file:mr-3`} />
              </label>
              <label className="flex items-start gap-2 text-[13px]">
                <input name="replaceExisting" type="checkbox" className="mt-0.5 size-5 accent-[#c2410c]" />
                <span>Replace BOMs that already exist. <span className="text-ink-3">Left unticked, a part that already has a BOM is skipped and left as it is.</span></span>
              </label>
              <label className="flex items-start gap-2 text-[13px]">
                <input name="createMissing" type="checkbox" disabled={!canAddItems} className="mt-0.5 size-5 accent-[#c2410c]" />
                <span>Create parts and materials that aren&apos;t in the system yet. <span className="text-ink-3">{canAddItems ? "They are added to the item master with the stock levels and supplier price from the file, so Stores tracks them and they can be put on a PO." : "This needs access to Materials; ask an admin."}</span></span>
              </label>
              <button className={`${btnCls} w-full md:w-auto`}>Upload &amp; import</button>
            </Form>
            <p className="text-xs text-ink-3">
              Every row is checked before anything is saved; a file with any problem is rejected as a whole and each problem is listed with its row number.{" "}
              <DownloadLink href="/api/v1/bom-template">Download a template</DownloadLink>
            </p>
          </Card>
          <Card className="space-y-2 text-[13px] text-ink-2">
            <h3 className="font-display text-sm font-bold text-ink">What goes in the file</h3>
            <p><b>Required on every row:</b> <code>fg_code</code>, <code>mould_code</code>, <code>part_weight_g</code> (once per part is enough), <code>material_code</code>, and the amount: <code>pct</code> for resin, masterbatch and regrind (they must total 100%), or <code>qty_per_part</code> for inserts and packaging. Rows with the same <code>fg_code</code> make one BOM. A regrind row isn&apos;t kept in the recipe: it becomes regrind allowed in place of the main resin, up to its %, and its % goes onto that resin. Approved grades are added on the BOM afterwards.</p>
            <p><b>To add something new</b> (with the option ticked): <code>fg_name</code> for a new part; <code>material_name</code> and <code>material_type</code> (resin, masterbatch, regrind, insert or packaging) for a new material; and optionally <code>uom</code>, <code>polymer_grade</code>, <code>max_regrind_pct</code>, <code>min_stock</code>, <code>reorder_point</code>, <code>max_stock</code>, <code>supplier_code</code> and <code>price</code>.</p>
            <p>Moulds must already exist (Moulds &amp; Machines → Moulds → Edit list).</p>
          </Card>
        </DetailView>
      )}

      {panel === "new" && options && <>
        <SetupHead back={closeHref} backLabel="Back to BOMs" title={requested ? `BOM for ${requested.code}` : draft ? `BOM of ${draft.code}` : "New BOM"} tag={draft && <Badge tone="warn">Draft</Badge>}
          sub={requested ? `Asked for by ${requested.requestedBy ?? "the planner"}${requested.customerPo ? `, for ${requested.customerPo.customer.name} PO ${requested.customerPo.poNumber}` : ""}` : "One BOM per finished part. Saving a part that already has one replaces it."} />
        <Flash error={error} />
        {existing && <p role="status" className="rounded-[10px] bg-info-bg px-4 py-3 text-[15px] text-info-ink">This part has a BOM already, filled in below. Saving replaces it. <Link href={`/bom/${existing.id}`} className="font-semibold underline underline-offset-2">Open it</Link></p>}
        {draft && <p role="status" className="rounded-[10px] bg-warn-bg px-4 py-3 text-[15px] text-warn-ink">{draft.note ? `${draft.note}. ` : ""}Saved {draft.updatedAt.toISOString().slice(0, 10)}{draft.createdBy ? ` by ${draft.createdBy}` : ""}. Saving the BOM finishes the draft.</p>}
        <FreshForm><BomForm key={draft?.id ?? requested?.id ?? existing?.id ?? (part ? `p-${part}` : "new")} action={saveBomAction} draftAction={saveBomDraftAction} draftId={draft?.id}
          back={draft ? `/bom?draft=${draft.id}` : requested ? `/bom?request=${requested.id}` : existing ? `/bom?new=1&part=${existing.fgItemId}` : "/bom?new=1"}
          initial={draft ? (draftData as never) : existing ?? (part ? { fgItemId: part, lines: [] } : undefined)} withBom={draft ? [] : withBom} pickExisting={draft ? undefined : "/bom?new=1&part="}
          canAddItems={canNewItems} canSetup={canAddItems} canGroups canPresets={canAddItems}
          requested={requested ? { id: requested.id, code: requested.code, name: requested.item?.name ?? requested.name, have: !!requested.item } : undefined}
          {...options} /></FreshForm>
        {can(user, "equipment.manage") && <p className="text-sm text-ink-2">The mould isn&apos;t in the list? <Link href="/maintenance" className="font-semibold text-primary-ink">Add it under Moulds &amp; Machines</Link> first.</p>}
      </>}

      {panel === "master" && masterOptions && <>
        <SetupHead back={closeHref} backLabel="Back to BOMs" title={draft ? `Master BOM of ${draft.code}` : "New master BOM"} tag={draft && <Badge tone="warn">Draft</Badge>} sub="An assembly made from parts that each have their own BOM" />
        <Flash error={error} />
        <FreshForm><MasterBomForm key={draft?.id ?? "new"} action={saveMasterAction} draft={saveMasterDraftAction} draftId={draft?.id} back={draft ? `/bom?draft=${draft.id}` : "/bom?master=new"}
          initial={draft ? (draft.data as unknown as MasterPayload) : undefined} {...masterOptions} canPresets={canAddItems}
          cancel={<Link href={closeHref} className={actionButton("text")}>Cancel</Link>} /></FreshForm>
      </>}

      {!panel && <>
      <BomDrafts remove={removeDraftAction} total={drafts.length} rows={foundDrafts.map((d) => ({
        id: d.id, kind: d.kind, code: d.code, name: d.name, note: d.note, by: d.by, on: d.updatedAt.toISOString(),
        href: `/bom?draft=${d.id}`,
      }))} />
      <BomRequests rows={requests.map((r) => ({ id: r.id, code: r.code, name: r.name, note: r.note, by: r.requestedBy, on: r.createdAt.toISOString(), po: r.customerPo?.poNumber ?? null, customer: r.customerPo?.customer.name ?? null, draftId: r.draftId }))} refuse={refuse} />

      <div className="max-w-2xl"><SearchBar q={q} keep={{ show: q ? params.show : undefined }} scan={{ title: "Scan a part or material", inside: true }} placeholder="Part, mould or material" clearHref="/bom" /></div>
      <RailTabs label="BOMs to show" tabs={[
        { key: "plan", href: href("/bom", { show: "plan" }), label: `On the machines (${planned.length})`, active: plan },
        { key: "all", href: href("/bom", { q, show: "all" }), label: `${q ? "Found in all BOMs" : "All BOMs"} (${found.length})`, active: !plan && !masterView && !noQc },
        { key: "master", href: href("/bom", { q, show: "master" }), label: `Master BOMs (${foundMasters.length})`, active: masterView },
        { key: "qc", href: href("/bom", { q, show: "qc" }), label: `QC missing (${missing.length})`, active: noQc },
      ]} />
      {plan && planned.length > 0 && <p className="text-[15px] text-ink-2">Next {PLAN_DAYS} days, in the order they run. {short > 0 ? <b className="font-semibold text-danger-ink">{short} short of material</b> : "Stores has enough for all of them."}</p>}
      {noQc && missing.length > 0 && <p className="text-[15px] text-ink-2">These parts have a check with no QC preset, so QA uses the standard one. {canAddItems ? "Set them on the part, in Materials." : "An admin sets them in Materials."}</p>}
      {masterView ? <MasterTable rows={foundMasters} qc={qc} machines={machines} empty={q ? `No master BOM matches “${q}”.` : canEdit ? "No master BOMs yet. Combine parts into an assembly with + Master BOM." : "No master BOMs yet."} />
        : plan ? <BomTable key="plan" rows={planned} plan qc={qc} empty={`No jobs with a BOM are planned for the next ${PLAN_DAYS} days. Look in All BOMs.`} />
        : <BomTable key={noQc ? "qc" : "all"} rows={pages.rows} plan={false} qc={qc}
            empty={noQc && !q ? "Every part has its QC presets." : q ? `No part, mould or material matches “${q}”. Try its code, or fewer words.` : canEdit ? "No BOMs yet. Add one with + BOM, or import a file." : "No BOMs yet."}
            footer={pages.pages > 1 && <Pager key="pager" from={pages.from} to={pages.to} total={pages.total} labels={{ of: "of", prev: "Previous", next: "Next" }} prevHref={pages.page > 1 ? at(pages.page - 1) : undefined} nextHref={pages.page < pages.pages ? at(pages.page + 1) : undefined} />} />}
      </>}
    </BomsFrame>
  );
}
