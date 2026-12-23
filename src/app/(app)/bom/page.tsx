import { Form } from "@/components/form";
import { db } from "@/server/db";
import { requireView, requirePermission, runAction } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { DomainError } from "@/server/services/inventory";
import { importBoms, parseBomRows, type BomImportResult } from "@/server/services/bom-import";
import { MAX_UPLOAD_BYTES, readSpreadsheet } from "@/server/services/demand-import";
import { isBlend, kindForCategory, type BomLineInput } from "@/server/services/bom-math";
import { saveBom } from "@/server/services/production";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { BomForm } from "@/components/bom-form";
import { makeRequestedPart, openPartRequest, partRequests, rejectPartRequest } from "@/server/services/part-requests";
import { tellPoPlanner } from "@/server/part-request-push";
import { BomRequests } from "@/components/bom/bom-requests";
import { SidePanel } from "@/components/side-panel";
import { DownloadLink } from "@/components/download-link";
import { SearchBar } from "@/components/search-bar";
import { BomTable } from "@/components/bom/bom-table";
import { WhatToBring } from "@/components/bom/what-to-bring";
import { bomRows, PLAN_DAYS } from "@/server/services/bom-view";
import { paginate } from "@/server/services/orders";
import { href, matches } from "@/lib/url";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Card, Chips, PageHeader } from "@/components/ui";
import { Pager } from "@/components/ui/data-table";

export const instant = false;

const BOM_CATEGORIES = ["RM_RESIN", "RM_MASTERBATCH", "REGRIND", "BOP", "PACKAGING"] as const;

const query = (p: Record<string, string | undefined>) => href("", p).slice(1);

// Where to return when something goes wrong, so the panel stays open with the message (a form field, kept inside /bom).
const backTo = (v: FormDataEntryValue | null, fallback: string) => {
  const s = String(v ?? "");
  return s.startsWith("/bom") ? s : fallback;
};

async function save(formData: FormData) {
  "use server";
  const user = await requirePermission("bom.manage");
  let msg = "BOM saved.";
  return runAction("/bom", () => msg, async () => {
    // One itemId and one value per material row, in row order, however many rows the form had.
    const ids = formData.getAll("itemId").map(String), values = formData.getAll("value").map(String);
    const wanted = ids.map((itemId, i) => ({ itemId, value: Number(values[i] || 0) })).filter((r) => r.itemId);
    const items = await db.item.findMany({ where: { id: { in: wanted.map((w) => w.itemId) } } });
    const lines: BomLineInput[] = wanted.map((w) => {
      const kind = kindForCategory(items.find((i) => i.id === w.itemId)?.category ?? "");
      if (!kind) throw new DomainError("That item type can't be used in a BOM.");
      return isBlend(kind) ? { itemId: w.itemId, kind, pct: w.value } : { itemId: w.itemId, kind, qtyPerPart: w.value };
    });
    const bom = { mouldId: String(formData.get("mouldId")), partWeightG: Number(formData.get("partWeightG")), lines };
    const requestId = String(formData.get("requestId") ?? "");
    if (requestId) { // one the planner asked for: the product is made with it when we don't have it yet
      const { code } = await makeRequestedPart({ ...bom, requestId, name: String(formData.get("partName") ?? ""), userName: user.name });
      msg = `BOM saved for ${code}. The planner can confirm the customer PO now.`;
      tellPoPlanner(code, {}, user);
    } else await saveBom({ ...bom, fgItemId: String(formData.get("fgItemId")) });
  }, backTo(formData.get("back"), "/bom?new=1"));
}

async function refuse(formData: FormData) {
  "use server";
  const user = await requirePermission("bom.manage");
  return runAction("/bom", "The planner was told.", async () => {
    const reason = String(formData.get("reason") ?? "");
    const r = await rejectPartRequest(String(formData.get("id")), reason, user.name);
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
    if (noLevels) msg += ` ${noLevels} ${noLevels === 1 ? "has" : "have"} no stock levels yet: set Min and Reorder point on the item (Masters → Items) so Stores can flag low stock.`;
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
    if (createMissing && !can(user, "masters.manage")) throw new DomainError("Creating new parts and materials needs access to Masters. Untick that option, or ask an admin.");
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

type Search = { error?: string; ok?: string; edit?: string; new?: string; import?: string; q?: string; show?: string; page?: string; id?: string; request?: string };

/** What the New and Edit form chooses from. */
const formOptions = () => Promise.all([
  db.item.findMany({ where: { category: "FG", active: true }, orderBy: { code: "asc" } }),
  db.item.findMany({ where: { category: { in: [...BOM_CATEGORIES] }, active: true }, orderBy: { code: "asc" } }),
  db.mould.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
  db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
]);

/**
 * BOMs, for the people who run the parts: what is on the machines this week and whether the stores can cover it, or every part. Opening
 * a part works out what to bring for a quantity (components/bom/what-to-bring.tsx). Editing and importing are for roles with `bom.manage`.
 */
export default async function BomPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("bom");
  const { error, ok, edit, new: isNew, import: isImport, q: rawQ, show, page, id, request } = await searchParams;
  const q = rawQ?.trim() || undefined;
  const canAddItems = can(user, "masters.manage");
  const canEdit = can(user, "bom.manage");
  const { all, planned } = await bomRows();

  // A search always looks through every part.
  const plan = !q && (show === "plan" || (show !== "all" && planned.length > 0));
  const found = all.filter((b) => matches(q, b.code, b.name, b.mould, ...b.lines.flatMap((l) => [l.code, l.name])));
  const pages = paginate(found, Number(page) || 1);
  const params = { q, show: plan ? "plan" : "all", page: !plan && pages.page > 1 ? String(pages.page) : undefined };
  const closeHref = href("/bom", params), at = (n: number) => href("/bom", { q, show: "all", page: String(n) });
  const open = id ? all.find((b) => b.id === id) : undefined;
  const short = planned.filter((b) => b.plan!.short.length > 0).length;

  const editing = canEdit && edit ? await db.bom.findUnique({ where: { id: edit }, include: { fgItem: true, lines: true } }) : null;
  const requests = canEdit ? await partRequests() : [];
  const requested = canEdit && request ? await openPartRequest(request) : null;
  const panel = !canEdit ? null : requested ? "new" : editing ? "edit" : isNew ? "new" : isImport ? "import" : null;
  const [fgItems, items, moulds, suppliers] = panel === "new" || panel === "edit" ? await formOptions() : [[], [], [], []];

  return (
    <div className="space-y-4">
      <PageHeader title="BOMs" subtitle="What goes into each part. Open one to see what to bring for a run." right={
        <>
          <Link href="/bom/groups" className={btnSecondaryCls}>Equivalent groups</Link>
          {canEdit && <Link href="/bom?import=1" className={btnSecondaryCls}>Import from file</Link>}
          {canEdit && <Link href="/bom?new=1" className={btnCls}><Plus size={18} aria-hidden /> New BOM</Link>}
        </>
      } />
      {!panel && <Flash error={error ?? (request && canEdit ? "That request was already dealt with." : undefined)} ok={ok} />}

      {panel === "import" && (
        <SidePanel title="Import BOMs from a file" subtitle="Excel or CSV, one row per material" closeHref={closeHref}>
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
                <span>Create parts and materials that aren&apos;t in the system yet. <span className="text-ink-3">{canAddItems ? "They are added to the item master with the stock levels and supplier price from the file, so Stores tracks them and they can be put on a PO." : "This needs access to Masters; ask an admin."}</span></span>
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
            <p><b>Required on every row:</b> <code>fg_code</code>, <code>mould_code</code>, <code>part_weight_g</code> (once per part is enough), <code>material_code</code>, and the amount: <code>pct</code> for resin, masterbatch and regrind (they must total 100%), or <code>qty_per_part</code> for inserts and packaging. Rows with the same <code>fg_code</code> make one BOM.</p>
            <p><b>To add something new</b> (with the option ticked): <code>fg_name</code> for a new part; <code>material_name</code> and <code>material_type</code> (resin, masterbatch, regrind, insert or packaging) for a new material; and optionally <code>uom</code>, <code>polymer_grade</code>, <code>max_regrind_pct</code>, <code>min_stock</code>, <code>reorder_point</code>, <code>max_stock</code>, <code>supplier_code</code> and <code>price</code>.</p>
            <p>Moulds must already exist (Maintenance → Moulds → Edit list).</p>
          </Card>
        </SidePanel>
      )}

      {(panel === "new" || panel === "edit") && (
        <SidePanel title={requested ? `BOM for ${requested.code}` : editing ? `Edit BOM · ${editing.fgItem.code}` : "New BOM"} subtitle={requested ? `Asked for by ${requested.requestedBy ?? "the planner"}${requested.customerPo ? `, for ${requested.customerPo.customer.name} PO ${requested.customerPo.poNumber}` : ""}` : editing ? editing.fgItem.name : "One BOM per finished part; saving a part that already has one replaces it"} closeHref={closeHref}>
          <Flash error={error} />
          <Card className="space-y-3">
            <BomForm key={requested?.id ?? editing?.id ?? "new"} action={save} back={requested ? `/bom?request=${requested.id}` : editing ? `/bom?edit=${editing.id}` : "/bom?new=1"} suppliers={suppliers.map((x) => ({ id: x.id, name: x.name }))} canAddItems={canAddItems}
              requested={requested ? { id: requested.id, code: requested.code, name: requested.item?.name ?? requested.name, have: !!requested.item } : undefined}
              fgItems={fgItems.map((x) => ({ id: x.id, code: x.code, name: x.name }))}
              moulds={moulds.map((m) => ({ id: m.id, code: m.code, cavities: m.cavities }))}
              items={items.map((it) => ({ id: it.id, code: it.code, name: it.name, uom: it.uom, category: it.category, polymerGrade: it.polymerGrade, maxRegrindPct: it.maxRegrindPct === null ? null : Number(it.maxRegrindPct) }))}
              initial={editing ? { fgItemId: editing.fgItemId, mouldId: editing.mouldId, partWeightG: Number(editing.partWeightG), lines: editing.lines.map((l) => ({ itemId: l.itemId, value: Number(l.pct ?? l.qtyPerPart) })) } : undefined} />
          </Card>
          <p className="max-w-3xl text-xs text-ink-3">Resin + masterbatch + regrind must add up to 100% by weight, and regrind can&apos;t exceed the resin&apos;s max-regrind limit. {can(user, "equipment.manage") && <>The mould isn&apos;t in the list? <Link href="/maintenance" className="font-semibold text-accent">Add it under Maintenance</Link> first.</>}</p>
        </SidePanel>
      )}

      {open && !panel && (
        <SidePanel narrow title={open.name} subtitle={`${open.code}, mould ${open.mould}, ${open.cavities} ${open.cavities === 1 ? "cavity" : "cavities"}, ${open.partWeightG} g a part`} closeHref={closeHref}>
          <div className="flex flex-wrap gap-2">
            {can(user, "reports.view") && <Link href={`/bom/${open.id}`} className={btnSecondaryCls}>BOM variance</Link>}
            <Link href={`/bom/${open.id}`} className={btnSecondaryCls}>Alternate grades</Link>
            {canEdit && <Link href={`/bom?edit=${open.id}`} className={btnSecondaryCls}>Edit BOM</Link>}
          </div>
          <WhatToBring key={open.id} bom={open} />
        </SidePanel>
      )}

      <BomRequests rows={requests.map((r) => ({ id: r.id, code: r.code, name: r.name, note: r.note, by: r.requestedBy, on: r.createdAt.toISOString(), po: r.customerPo?.poNumber ?? null, customer: r.customerPo?.customer.name ?? null }))} refuse={refuse} />

      <SearchBar q={q} scan={{ title: "Scan a part or material" }} placeholder="Search every part by name, code, mould or material" clearHref="/bom" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Chips chips={[
          { href: href("/bom", { show: "plan" }), label: "On the machines", active: plan, n: planned.length },
          { href: href("/bom", { q, show: "all" }), label: q ? "Found in all parts" : "All parts", active: !plan, n: found.length },
        ]} />
        {plan && planned.length > 0 && <p className="text-sm text-ink-3">Next {PLAN_DAYS} days, in the order they run. {short > 0 ? <b className="font-semibold text-danger-ink">{short} short of material</b> : "Stores has enough for all of them."}</p>}
      </div>
      {plan ? <BomTable key="plan" rows={planned} plan query={query(params)} empty={`No jobs with a BOM are planned for the next ${PLAN_DAYS} days. Look in All parts.`} />
        : <BomTable key="all" rows={pages.rows} plan={false} query={query(params)}
            empty={q ? `No part, mould or material matches “${q}”. Try its code, or fewer words.` : canEdit ? "No BOMs yet. Add one with New BOM, or import a file." : "No BOMs yet."}
            footer={pages.pages > 1 && <Pager from={pages.from} to={pages.to} total={pages.total} labels={{ of: "of", prev: "Previous", next: "Next" }} prevHref={pages.page > 1 ? at(pages.page - 1) : undefined} nextHref={pages.page < pages.pages ? at(pages.page + 1) : undefined} />} />}
    </div>
  );
}
