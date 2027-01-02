import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Upload } from "lucide-react";
import { actionButton } from "@/components/action-button";
import { DownloadLink } from "@/components/download-link";
import { Flash, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { MastersFrame } from "@/components/masters-frame";
import { TypeTag } from "@/components/mrp-table";
import { SearchBar } from "@/components/search-bar";
import { PresetPill } from "@/components/setup/setup";
import { SidePanel } from "@/components/side-panel";
import { SortLink } from "@/components/sort-link";
import { Badge, PageHeader } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { isBought } from "@/lib/item-form";
import { itemType, TYPE_GROUPS } from "@/lib/item-types";
import { parseSort, sortParam, sortRows, type SortBy } from "@/lib/sort";
import { href, matches } from "@/lib/url";
import { requireView } from "@/server/auth/guard";
import { db } from "@/server/db";
import { stillLacks } from "@/server/services/masters";
import { applyDuePrices } from "@/server/services/prices";
import { checkedItems, missingStages } from "@/server/services/qc-presets";
import { stockByItem } from "@/server/services/stock";
import { importItemsAction } from "./actions";

export const instant = false;

type Search = { by?: string; q?: string; type?: string; status?: string; sup?: string; setup?: string; preset?: string; low?: string; item?: string; new?: string; import?: string; error?: string; ok?: string };

// Customer-owned returnables (stock not tracked) are never bought, so they have no supplier to list. The flag means nothing on other items.
const BUYS = (i: { category: string; stockTracked: boolean }) => isBought(i.category) && (i.category !== "RETURNABLE" || i.stockTracked);
const nf = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 1 });
const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const rowCls = "grid items-center gap-x-5 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1.25fr)_minmax(0,1.3fr)_minmax(0,1.5fr)_6.5rem]";

/** Products: every item, with its stock, where it comes from and its quality checks. A row opens the item's own page (items/[id]). */
export default async function MastersPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireView("masters");
  const sp = await searchParams;
  // Old addresses: an item opened or added in a pop-up is now a page of its own.
  if (sp.item) redirect(`/masters/items/${encodeURIComponent(sp.item)}`);
  if (sp.new === "1") redirect("/masters/items/new");
  await applyDuePrices();
  const q = sp.q?.trim() || undefined, group = TYPE_GROUPS.some((g) => g.key === sp.type) ? String(sp.type) : undefined;
  const status = sp.status === "inactive" || sp.status === "all" ? sp.status : "active";
  const noSupplier = sp.sup === "none", toSetup = sp.setup === "1", noPreset = sp.preset === "none", low = sp.low === "1";

  const [all, stock, checked] = await Promise.all([
    db.item.findMany({ orderBy: { code: "asc" }, include: { prices: { include: { supplier: true }, orderBy: { price: "asc" } }, boms: { select: { mould: { select: { code: true, cavities: true } } } }, masterBom: { select: { id: true } } } }), stockByItem(), checkedItems(),
  ]);
  const stockOf = new Map(stock.map((s) => [s.itemId, s])), checksOf = new Map(checked.map((c) => [c.id, c]));
  const items = all.map((i) => {
    const s = stockOf.get(i.id), c = checksOf.get(i.id), levels = Number(i.reorderPoint) > 0 || Number(i.minStock) > 0;
    return { ...i, have: s?.onHand ?? null, state: s && levels ? s.status : null, checks: c ?? null, gaps: c ? missingStages(c) : [], lacks: stillLacks(i) };
  });
  type Item = (typeof items)[number];
  const noSup = (i: Item) => i.active && BUYS(i) && i.prices.length === 0, isLow = (i: Item) => i.state === "RED" || i.state === "YELLOW";

  // Counts on each chip follow the other filters, so a chip says what it would show.
  const base = items.filter((i) => matches(q, i.code, i.name, i.category, ...i.prices.map((p) => p.supplier.name), ...Object.values(i.checks?.presets ?? {}).map((p) => p!.name)));
  const byStatus = (list: Item[]) => list.filter((i) => status === "all" || (status === "active") === i.active);
  const shown = byStatus(base).filter((i) => (!group || itemType(i.category).group === group) && (!noSupplier || noSup(i)) && (!toSetup || i.lacks.length > 0) && (!noPreset || i.gaps.length > 0) && (!low || isLow(i)));
  const listSort: SortBy<Item> = {
    item: { of: (i) => i.code, first: "asc" }, stock: { of: (i) => (i.state ? { RED: 0, YELLOW: 1, GREEN: 2 }[i.state] * 1e6 + (Number(i.reorderPoint) > 0 ? Math.min(999, (i.have ?? 0) / Number(i.reorderPoint)) : 0) : null), first: "asc" },
    suppliers: { of: (i) => (BUYS(i) ? i.prices.length : null), first: "asc" }, checks: { of: (i) => (i.checks ? i.gaps.length : null), first: "desc" }, status: { of: (i) => (i.active ? (i.lacks.length ? 0 : 1) : 2), first: "asc" },
  };
  const by = parseSort(sp.by, listSort), rows = by ? sortRows(shown, listSort[by.key].of, by.dir) : shown;
  const params = { by: sortParam(by), q, type: group, status: status === "active" ? undefined : status, sup: noSupplier ? "none" : undefined, setup: toSetup ? "1" : undefined, preset: noPreset ? "none" : undefined, low: low ? "1" : undefined };
  const u = (over: Record<string, string | undefined>) => href("/masters", { ...params, ...over }), here = href("/masters", params);
  const groupCount = (g: string) => byStatus(base).filter((i) => itemType(i.category).group === g).length, nSup = base.filter(noSup).length;
  const filtered = q || group || noSupplier || toSetup || noPreset || low || status !== "active";
  const tiles = [
    { key: "preset", label: "No QC preset yet", n: base.filter((i) => i.gaps.length > 0).length, on: noPreset, to: u({ preset: noPreset ? undefined : "none" }), note: "QA uses the standard checks for them", bad: false },
    { key: "low", label: "At or below reorder point", n: base.filter(isLow).length, on: low, to: u({ low: low ? undefined : "1" }), note: "Time to order or make more", bad: true },
    { key: "setup", label: "Details to finish", n: base.filter((i) => i.lacks.length > 0).length, on: toSetup, to: u({ setup: toSetup ? undefined : "1" }), note: "No stock levels or supplier price yet", bad: true },
  ];
  const chip = (on: boolean) => cn("flex min-h-11 flex-none items-center gap-2 whitespace-nowrap rounded-full border px-4 text-[15px] font-semibold", on ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface text-ink hover:bg-surface-sunken");

  return (
    <MastersFrame open="products">
      <PageHeader title="Products" subtitle="Everything you buy, mould or pack. Open one to see its stock, suppliers and quality checks." right={<>
        <Link href={u({ import: "1" })} scroll={false} className={actionButton("soft")}><Upload size={18} aria-hidden />Import from file</Link>
        <Link href={href("/masters/items/new", { back: here })} className={actionButton("main")}><Plus size={18} aria-hidden />New item</Link>
      </>} />
      <Flash error={sp.import === "1" ? undefined : sp.error} ok={sp.ok} />

      <nav aria-label="What needs you" className="grid gap-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.key} href={t.to} scroll={false} aria-current={t.on ? "true" : undefined} className={cn("rounded-[10px] border bg-surface p-4", t.on ? "border-primary bg-primary-soft/40" : "border-line hover:bg-surface-sunken/60")}>
            <span className="flex items-baseline justify-between gap-3"><span className="text-[15px] font-semibold">{t.label}</span><span className={cn("text-2xl font-semibold tabular-nums", t.n === 0 ? "text-ok-ink" : t.bad ? "text-danger-ink" : "text-warn-ink")}>{t.n}</span></span>
            <span className="block text-sm text-ink-2">{t.n === 0 ? "Nothing to do" : t.note}</span>
          </Link>
        ))}
      </nav>

      <section aria-label="Filters" className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-[1_1_20rem]"><SearchBar q={q} keep={{ ...params, q: undefined }} clearHref={u({ q: undefined })} placeholder="Search code, name, supplier or QC preset" scan={{ title: "Scan an item", inside: true }} /></div>
          <nav aria-label="Status" className="inline-flex rounded-[10px] bg-surface-sunken p-1">
            {([["active", "Active"], ["inactive", "Inactive"], ["all", "All"]] as const).map(([k, label]) => <Link key={k} href={u({ status: k === "active" ? undefined : k })} scroll={false} aria-current={status === k ? "true" : undefined} className={cn("flex min-h-10 items-center rounded-lg px-3.5 text-[15px] font-semibold", status === k ? "bg-primary text-on-primary" : "text-ink-2 hover:text-ink")}>{label}</Link>)}
          </nav>
        </div>
        <nav aria-label="Kind of item" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          <Link href={u({ type: undefined })} scroll={false} aria-current={!group ? "true" : undefined} className={chip(!group)}>All <span className="font-medium opacity-80">{byStatus(base).length}</span></Link>
          {TYPE_GROUPS.filter((g) => groupCount(g.key) > 0).map((g) => <Link key={g.key} href={u({ type: group === g.key ? undefined : g.key })} scroll={false} aria-current={group === g.key ? "true" : undefined} className={chip(group === g.key)}>{g.label.replace(/^\w+ · /, "").replace(/^./, (c) => c.toUpperCase())} <span className="font-medium opacity-80">{groupCount(g.key)}</span></Link>)}
          {(nSup > 0 || noSupplier) && <Link href={u({ sup: noSupplier ? undefined : "none" })} scroll={false} aria-current={noSupplier ? "true" : undefined} className={chip(noSupplier)}>No supplier <span className="font-medium opacity-80">{nSup}</span></Link>}
        </nav>
      </section>

      <div className="flex items-center justify-between gap-2 text-sm text-ink-2">
        <span>{shown.length === 0 ? "No items" : `${shown.length.toLocaleString("en-IN")} item${shown.length === 1 ? "" : "s"}`}{filtered && " (filtered)"}</span>{filtered && <Link href="/masters" className="font-semibold text-primary-ink hover:underline">Clear filters</Link>}
      </div>

      {/* The list scrolls inside itself; the header row stays pinned to its top. */}
      <div role="region" aria-label="Items" tabIndex={0} className="overflow-y-auto overscroll-contain rounded-[10px] border border-line bg-surface [scrollbar-gutter:stable] focus-visible:outline-2 focus-visible:outline-focus md:max-h-[max(24rem,calc(100dvh-17rem))]">
        <div className={cn("sticky top-0 z-10 hidden border-b border-line bg-surface-sunken py-2 text-sm font-semibold text-ink-2 md:grid", rowCls)}>
          {[["item", "Item"], ["stock", "In stock"], ["suppliers", "Supplier"], ["checks", "Quality checks"], ["status", "Status"]].map(([k, label]) => <SortLink key={k} label={label} col={k} now={by} by={listSort} hrefFor={(sort) => u({ by: sort })} className="justify-self-start" />)}
        </div>
        <ul className="divide-y divide-line">
          {rows.map((i) => {
            const rop = Number(i.reorderPoint), top = Math.max(Number(i.maxStock), rop * 1.5, 1), others = i.prices.length - 1;
            return (
              <li key={i.id} className={i.active ? undefined : "bg-surface-sunken/50 text-ink-3"}>
                <Link href={href(`/masters/items/${i.id}`, { back: here === "/masters" ? undefined : here })} className={cn(rowCls, "hover:bg-surface-sunken/60")}>
                  <span className="flex min-w-0 items-start gap-3"><TypeTag category={i.category} /><span className="min-w-0"><span className="block truncate text-[15px] font-semibold">{i.code}</span><span className="block truncate text-sm text-ink-2">{i.name}</span><span className="block text-[13px] text-ink-3">{itemType(i.category).name} · {i.uom}</span></span></span>
                  <span className="min-w-0 text-sm">
                    {i.have === null ? <span className="text-ink-3">—</span> : <>
                      <b className="text-[15px] font-semibold tabular-nums">{nf(i.have)}</b> <span className="text-ink-2">{i.uom}</span>
                      {i.state ? <>
                        <span aria-hidden className="my-1 block h-1.5 overflow-hidden rounded-full bg-surface-sunken"><span className={cn("block h-full rounded-full", i.state === "RED" ? "bg-danger" : i.state === "YELLOW" ? "bg-warn-ink/60" : "bg-ok")} style={{ width: `${Math.min(100, (i.have / top) * 100)}%` }} /></span>
                        <span className={cn("block text-[13px]", i.state === "RED" ? "font-semibold text-danger-ink" : i.state === "YELLOW" ? "font-semibold text-warn-ink" : "text-ink-2")}>{i.state === "RED" ? "Below minimum · order now" : i.state === "YELLOW" ? `Reorder now · at ${nf(rop)}` : `Healthy · reorder at ${nf(rop)}`}</span>
                      </> : <span className="block text-[13px] text-ink-3">{i.category === "FG" ? "Made to order" : "No stock levels set"}</span>}
                    </>}
                  </span>
                  <span className="min-w-0 text-sm">
                    {!BUYS(i) ? i.category === "FG"
                      ? <><span className="block font-medium">Made here</span><span className={cn("block truncate text-[13px]", i.boms.length || i.masterBom ? "text-ink-2" : "font-semibold text-warn-ink")}>{i.boms.length ? `${i.boms[0].mould.code} · ${i.boms[0].mould.cavities} cav` : i.masterBom ? "Assembly" : "No BOM yet"}</span></>
                      : <span className="text-ink-2">{i.category === "REGRIND" ? "Ground here" : "Customer-owned"}</span>
                      : i.prices.length === 0 ? <span className="font-semibold text-warn-ink">No supplier yet</span>
                      : <><span className="block truncate font-medium" title={i.prices.map((p) => p.supplier.name).join(", ")}>{i.prices[0].supplier.name}</span><span className="block text-[13px] text-ink-2">{money(Number(i.prices[0].price))}{others > 0 && ` · +${others} more supplier${others === 1 ? "" : "s"}`}</span></>}
                  </span>
                  <span className="flex min-w-0 flex-col gap-1">
                    {i.checks ? i.checks.stages.map((s) => <PresetPill key={s} stage={s} name={i.checks!.presets[s]?.draft ? `${i.checks!.presets[s]!.name} (draft)` : i.checks!.presets[s]?.name} />) : <span className="text-sm text-ink-3">{i.active ? "No check needed" : "—"}</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-1 md:flex-col md:flex-nowrap md:items-start">
                    <Badge tone={i.active ? "ok" : "neutral"}>{i.active ? "Active" : "Inactive"}</Badge>
                    {i.requiresCoa && <span title="COA required at GRN"><Badge tone="info">COA</Badge></span>}
                    {i.lacks.length > 0 && <span title={`Still needs ${i.lacks.join(" and ")}`} className="whitespace-nowrap"><Badge tone="warn">To finish</Badge></span>}
                  </span>
                </Link>
              </li>
            );
          })}
          {shown.length === 0 && <li className="p-6 text-center text-[15px] text-ink-2">{items.length === 0 ? "No items yet. Add one with New item, or import a file." : "No items match these filters."}</li>}
        </ul>
      </div>

      {sp.import === "1" && (
        <SidePanel title="Import items" subtitle="New items from an Excel or CSV file" closeHref={u({})} popup>
          <Form action={importItemsAction} className="space-y-4">
            <p className="text-[15px] text-ink-2">One row per item: <b>code</b>, <b>name</b> and <b>type</b> (fg, resin, masterbatch, bop, packaging, regrind, consumable), and if you have them uom, make, pack_size, min_stock, reorder_point, max_stock, supplier and price. Repeat a code for a second supplier. Codes already in Materials are left as they are. <DownloadLink href="/api/v1/item-template">Download a template</DownloadLink></p>
            <label className="block text-[15px] font-medium">File<input name="file" type="file" accept=".csv,.xlsx" required className={cn(inputCls, "py-2.5")} /></label>
            <p className="text-sm text-ink-2">If one row is wrong, nothing is added and you are told which row.</p>
            <button className={actionButton("main")}>Import</button>
          </Form>
        </SidePanel>
      )}
    </MastersFrame>
  );
}
