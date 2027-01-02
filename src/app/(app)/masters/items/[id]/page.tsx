import Link from "next/link";
import { notFound } from "next/navigation";
import { actionButton } from "@/components/action-button";
import { CrumbTail } from "@/components/breadcrumbs";
import { FreshForm } from "@/components/fresh-form";
import { Flash } from "@/components/flash";
import { Form } from "@/components/form";
import { MastersFrame } from "@/components/masters-frame";
import { TypeTag } from "@/components/mrp-table";
import { PresetPill, SetupHead } from "@/components/setup/setup";
import { Badge } from "@/components/ui";
import { itemType } from "@/lib/item-types";
import { ratesOf, ratesText } from "@/lib/run-time";
import { samplingText, type PresetStage } from "@/lib/qc-presets";
import { requireView } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { stillLacks } from "@/server/services/masters";
import { applyDuePrices } from "@/server/services/prices";
import { assembledItems, listPresets, presetsOf } from "@/server/services/qc-presets";
import { addItem, draftItem, saveItem, toggleActive } from "../../actions";
import { ItemSetup, type PresetChoice } from "../../item-setup";

export const instant = false;

const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const cell = "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5";

/** One item's whole set-up, or a new item (`new`), beside the Materials panel. `?back=` is the list as it was filtered. */
export default async function ItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string; error?: string; ok?: string }> }) {
  const user = await requireView("masters");
  const [{ id }, sp] = await Promise.all([params, searchParams]), isNew = id === "new";
  await applyDuePrices();
  const back = /^\/masters([/?]|$)/.test(sp.back ?? "") ? sp.back! : "/masters";
  const [item, suppliers, all] = await Promise.all([
    isNew ? null : db.item.findUnique({ where: { id }, include: { prices: { include: { supplier: true }, orderBy: { price: "asc" } } } }),
    db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" } }), listPresets(),
  ]);
  if (!isNew && !item) notFound();
  const presets = all.map((p): PresetChoice => ({ id: p.id, name: p.name, stages: p.stages, categories: p.categories, draft: p.draft, sample: samplingText(p.sampling), checks: p.checks.map((c) => c.label) }));
  const options = suppliers.map((s) => ({ id: s.id, label: s.name, hint: `Lead time ${s.leadTimeDays} day${s.leadTimeDays === 1 ? "" : "s"}` }));
  const shared = { suppliers: options, presets, draftAction: draftItem, back, here: `/masters/items/${id}${sp.back ? `?back=${encodeURIComponent(back)}` : ""}` };
  const crumb = <CrumbTail items={[{ label: item?.code ?? "New item" }]} />;
  if (!item) return (
    <MastersFrame open="products">{crumb}
      <SetupHead back={back} backLabel="Back to Materials" title="New item" sub="A part, a material, an insert or packaging" />
      <Flash error={sp.error} />
      <FreshForm><ItemSetup have={null} prices={[]} action={addItem} canDraft {...shared} /></FreshForm>
    </MastersFrame>
  );

  const fg = item.category === "FG", mayBom = can(user, "bom.manage");
  const [balances, mine, assembled, bom, master, lines, masters, group] = await Promise.all([
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, lot: { itemId: id, qcStatus: { in: ["APPROVED", "DEVIATED"] } } }, select: { qty: true } }), presetsOf([id]), assembledItems(),
    fg ? db.bom.findUnique({ where: { fgItemId: id }, include: { mould: { include: { runTimes: { include: { machine: { select: { code: true } } } } } }, customers: { include: { customer: { select: { name: true } } } } } }) : null,
    fg ? db.masterBom.findUnique({ where: { fgItemId: id }, select: { id: true, _count: { select: { lines: true } } } }) : null,
    db.bomLine.findMany({ where: { itemId: id }, distinct: ["bomId"], select: { bom: { select: { id: true, fgItem: { select: { code: true, name: true } } } } }, orderBy: { bom: { fgItem: { code: "asc" } } } }),
    db.masterBomLine.findMany({ where: { itemId: id }, select: { qty: true, masterBom: { select: { id: true, fgItem: { select: { code: true, name: true } } } } } }),
    db.equivalentGroup.findFirst({ where: { OR: [{ itemId: id }, { grades: { some: { itemId: id } } }] }, select: { name: true, itemId: true } }),
  ]);
  const have = balances.reduce((a, b) => a + Number(b.qty), 0), own = mine.get(id) ?? {}, lacks = stillLacks(item), current = Object.fromEntries(Object.entries(own).map(([s, p]) => [s, p!.id])) as Partial<Record<PresetStage, string>>;
  const rates = bom ? ratesText(ratesOf(bom.mould)) : "";
  const made = bom ? (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3">
      {([["Mould", `${bom.mould.code} ${bom.mould.name}`], ["Cavities", nf(bom.mould.cavities)], ["Part weight", `${nf(Number(bom.partWeightG))} g`], ["Parts an hour", rates || "No run time yet"], ["Model", bom.model || "—"], ["Customer", bom.customers.map((c) => c.customer.name).join(", ") || "—"]] as const)
        .map(([k, v]) => <div key={k}><dt className="text-sm text-ink-2">{k}</dt><dd className="text-base font-semibold [overflow-wrap:anywhere]">{v}</dd></div>)}
      <div className="col-span-full"><Link href={`/bom/${bom.id}`} className={actionButton("soft")}>Open its BOM</Link></div>
    </dl>
  ) : master ? <div className="flex flex-wrap items-center gap-4"><p className="text-[15px]">An assembly of {master._count.lines} parts and materials.</p><Link href={`/bom/master/${master.id}`} className={actionButton("soft")}>Open its master BOM</Link></div>
    : <div className="flex flex-wrap items-center gap-4"><p className="text-[15px] font-semibold text-warn-ink">It has no BOM yet, so it can&apos;t be planned.</p>{mayBom && <Link href={`/bom?new=1&part=${id}`} className={actionButton("soft")}>Make its BOM</Link>}</div>;
  const usedIn = lines.length + masters.length > 0 || group ? (
    <div className="space-y-2">
      <ul className="max-h-72 divide-y divide-line overflow-y-auto text-[15px]">
        {group && <li className={cell}><span>Equivalent group <b className="font-semibold">{group.name}</b>{group.itemId === id ? ", as the main material" : ", as a stand-in"}</span><Link href={`/bom/groups?q=${encodeURIComponent(group.name)}`} className="font-semibold text-primary-ink hover:underline">Open</Link></li>}
        {masters.map((m) => <li key={m.masterBom.id} className={cell}><span><b className="font-semibold">{m.masterBom.fgItem.code}</b> {m.masterBom.fgItem.name}: {nf(Number(m.qty))} in each</span><Link href={`/bom/master/${m.masterBom.id}`} className="font-semibold text-primary-ink hover:underline">Open</Link></li>)}
        {lines.map((l) => <li key={l.bom.id} className={cell}><span><b className="font-semibold">{l.bom.fgItem.code}</b> {l.bom.fgItem.name}</span><Link href={`/bom/${l.bom.id}`} className="font-semibold text-primary-ink hover:underline">Open</Link></li>)}
      </ul>
    </div>
  ) : <p className="text-[15px] text-ink-2">{fg ? "It isn't part of an assembly." : "No BOM uses it yet."}</p>;

  return (
    <MastersFrame open="products">{crumb}
      <SetupHead back={back} backLabel="Back to Materials" title={item.code} tag={<><TypeTag category={item.category} />{!item.active && <Badge tone="neutral">Inactive</Badge>}{lacks.length > 0 && <Badge tone="warn">To finish</Badge>}</>}
        sub={`${item.name} · ${itemType(item.category).name}`} right={Object.entries(own).map(([s, p]) => <PresetPill key={s} stage={s} name={p!.name} />)} />
      <Flash error={sp.error} ok={sp.ok} />
      {lacks.length > 0 && <p className="rounded-[10px] bg-warn-bg px-4 py-3 text-[15px] text-warn-ink"><b>To finish.</b> {item.setupNote?.split(" Still needs ")[0] ?? "Added from a BOM."} It still needs {lacks.join(" and ")}.</p>}
      <FreshForm version={`${item.id}|${JSON.stringify(current)}`}><ItemSetup {...shared} d={{
        id: item.id, code: item.code, name: item.name, category: item.category, uom: item.uom, polymerGrade: item.polymerGrade, minStock: Number(item.minStock), reorderPoint: Number(item.reorderPoint), maxStock: Number(item.maxStock), safetyStock: Number(item.safetyStock),
        shelfLifeDays: item.shelfLifeDays, requiresCoa: item.requiresCoa, maxRegrindPct: num(item.maxRegrindPct), stockTracked: item.stockTracked, hsnCode: item.hsnCode, unitPrice: num(item.unitPrice), packSize: num(item.packSize),
      }} have={have} prices={item.prices.map((p) => ({ id: p.supplierId, price: String(Number(p.price)) }))} current={current} assembled={assembled.has(id)} made={made} used={usedIn} action={saveItem} canDraft={lacks.length > 0} /></FreshForm>
      <section aria-label={item.active ? "Deactivate" : "Activate"} className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-line bg-surface p-4 md:px-6">
        <div><h2 className="text-base font-semibold">{item.active ? "Deactivate this item" : "This item is inactive"}</h2><p className="max-w-2xl text-[15px] text-ink-2">{item.active ? "It disappears from pickers and plans; its stock, lots and history are kept." : "Activate it to use it in orders, BOMs and plans again."}</p></div>
        <Form action={toggleActive}><input type="hidden" name="id" value={item.id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="active" value={String(!item.active)} /><button className={actionButton(item.active ? "risk" : "soft")}>{item.active ? "Deactivate" : "Activate"}</button></Form>
      </section>
    </MastersFrame>
  );
}
