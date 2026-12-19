import Link from "next/link";
import { ArrowRightLeft, Check, Pencil, Plus, Printer } from "lucide-react";
import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { storeOfLocation, type StoreDef } from "@/lib/stores";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { ScanSearch } from "@/components/scan-search";
import { Drawer, dotted, field, RemoveButton } from "@/components/edit-mode";
import { Card, Eyebrow, Mono } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { HomeUser } from "@/components/home/types";
import { CountsTab } from "./counts";
import { startSheet } from "./count-actions";
import { addBinAction, removeBinAction, removeRackAction, renameBinAction, renameRackAction, renameShelfAction, transfer } from "./actions";

type BinState = "full" | "part" | "empty" | "hold";
// Edit layout keeps the coloured tiles; the bin map itself is the design's white tiles with a fill bar.
const BIN_STYLE: Record<BinState, string> = {
  full: "bg-[#1D4ED8] text-white border-transparent",
  part: "bg-[#8FAEF0] text-ink border-transparent",
  empty: "bg-white text-ink-3 border-[#C9C5BC]",
  hold: "bg-[#E98A3E] text-ink border-transparent",
};
const chip = "rounded-md px-1.5 py-0.5 text-[11px] font-semibold";

/** Brings a layout edit back to this store's bin map in edit mode. */
function Back({ to }: { to: string }) {
  return <input type="hidden" name="back" value={to} />;
}

export interface BinsSearch { bin?: string; item?: string; edit?: string; move?: string; to?: string; error?: string; ok?: string }

/**
 * One store's bins, as in the design: a grid of bin tiles (what each holds and how full it is) and the selected bin beside it, with
 * its lots oldest first. "Move stock" picks a From bin, then a To bin, then the lot and quantity. "Edit layout" adds, renames and
 * removes racks and bins.
 */
export async function BinsSection({ user, store, sp }: { user: HomeUser; store: StoreDef; sp: BinsSearch }) {
  const base = `/stock?store=${store.key}&view=bins`;
  const EDIT = `${base}&edit=1`;
  const canMove = can(user, "stock.transfer");
  const canEdit = can(user, "bins.manage");
  const editing = canEdit && sp.edit === "1";
  const counting = can(user, "stock.count") || can(user, "stock.adjust");

  const allLocations = await db.location.findMany({ where: { active: true }, orderBy: { code: "asc" } });
  const locations = allLocations.filter((l) => storeOfLocation(l) === store.kind);
  // A bin of another store (a scanned label, an old link) still opens in the side panel.
  const selected = !editing && sp.bin ? allLocations.find((l) => l.code === sp.bin) : undefined;
  // Only this store's bins (and an open bin of another store) are read: the FG store alone holds thousands of lots.
  const ids = [...locations.map((l) => l.id), ...(selected ? [selected.id] : [])];
  const [balances, boxedRows, openCounts] = await Promise.all([
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, locationId: { in: ids } }, include: { lot: { include: { item: true } }, location: true },
      orderBy: [{ location: { code: "asc" } }, { lot: { receivedAt: "asc" } }],
    }),
    db.fgBox.groupBy({ by: ["lotId", "locationId"], where: { status: "IN_STOCK", locationId: { in: ids } }, _sum: { qty: true } }),
    db.stockCount.findMany({ where: { status: { in: ["OPEN", "SUBMITTED"] } }, select: { locationId: true, status: true } }),
  ]);
  const boxed = new Map(boxedRows.map((r) => [`${r.lotId}:${r.locationId}`, r._sum.qty ?? 0]));
  const byLoc = new Map<string, typeof balances>();
  for (const b of balances) byLoc.set(b.locationId, [...(byLoc.get(b.locationId) ?? []), b]);
  const countOf = new Map<string, "OPEN" | "SUBMITTED">();
  for (const c of openCounts) if (countOf.get(c.locationId) !== "SUBMITTED") countOf.set(c.locationId, c.status as "OPEN" | "SUBMITTED");

  const stateOf = (locId: string): BinState => {
    const bs = byLoc.get(locId) ?? [];
    if (bs.length === 0) return "empty";
    if (bs.some((b) => b.lot.qcStatus === "PENDING_QC")) return "hold";
    return bs.some((b) => Number(b.qty) < Number(b.lot.receivedQty)) ? "part" : "full";
  };
  const itemsIn = (locId: string) => [...new Set((byLoc.get(locId) ?? []).map((b) => b.lot.item.code))];
  const highlight = new Set(sp.item ? balances.filter((b) => b.lot.item.code === sp.item).map((b) => b.location.code) : []);
  const racks = [...new Set(locations.map((l) => l.rack))];
  const keep = sp.item ? `&item=${encodeURIComponent(sp.item)}` : "";
  const canQc = can(user, "qc.inspect") && canView(user, "quality");
  const qcHref = (lot: string) => `/quality?tab=inward&lot=${encodeURIComponent(lot)}#lot-${lot}`;
  const canLabel = canView(user, "masters") || canEdit;

  // The design opens on a bin: the one asked for, else the first holding the item searched for, else the first with stock.
  const moving = canMove && !editing && sp.move === "1";
  const shown = selected ?? (moving || editing ? undefined
    : locations.find((l) => highlight.has(l.code)) ?? locations.find((l) => (byLoc.get(l.id)?.length ?? 0) > 0) ?? locations[0]);
  const shownBalances = shown ? byLoc.get(shown.id) ?? [] : [];
  // Move stock: From is the selected bin, To another storage bin of the same store (WIP to FG is "Send to FG").
  const from = moving ? selected : undefined;
  const fromKind = from ? storeOfLocation(from) ?? store.kind : undefined;
  const to = from && sp.to ? allLocations.find((l) => l.code === sp.to && l.type === "STORAGE" && l.id !== from.id && storeOfLocation(l) === fromKind) : undefined;
  const movable = from && from.type === "STORAGE" ? shownBalances.map((b) => ({ b, max: Math.max(Number(b.qty) - (boxed.get(`${b.lotId}:${b.locationId}`) ?? 0), 0) }))
    .filter(({ b, max }) => max > 0 && b.lot.qcStatus !== "PENDING_QC" && b.lot.qcStatus !== "REJECTED") : [];
  const tileHref = (code: string) => !moving ? `${base}&bin=${code}${keep}`
    : !from ? `${base}&move=1&bin=${code}${keep}`
    : code === from.code ? `${base}&move=1${keep}`
    : `${base}&move=1&bin=${from.code}&to=${code}${keep}`;
  const moveTip = !moving ? "" : !from ? "Select the bin to move stock from."
    : movable.length === 0 ? `Nothing in ${from.code} can be moved: pick another From bin.`
    : !to ? "Select a second bin to move stock into." : "";
  // Bins have no capacity on file, so the bar shows how much of what was put in each bin is still there.
  const leftPct = (locId: string) => {
    const bs = byLoc.get(locId) ?? [];
    const got = bs.reduce((a, b) => a + Number(b.lot.receivedQty), 0);
    return got > 0 ? Math.min(100, Math.round((bs.reduce((a, b) => a + Number(b.qty), 0) / got) * 100)) : 0;
  };
  const used = locations.filter((l) => (byLoc.get(l.id)?.length ?? 0) > 0).length;

  return (
    <div className="space-y-4">
      <Flash error={sp.error} ok={sp.ok} />
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
        <ScanSearch mode="locate" title="Scan a lot, box or bin" hint="A bin label opens that bin; a lot tag or box label opens the bin it is in." />
        {canEdit && (
          <span className="ml-auto flex flex-wrap items-center gap-3">
            <Link href="/masters/bin-labels" className="font-semibold text-accent">Print bin labels</Link>
            <Link href={editing ? base : EDIT} scroll={false} aria-pressed={editing}
              className={`flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold ${editing ? "bg-ink text-white" : "border border-border bg-white text-ink"}`}>
              {editing ? <><Check size={15} aria-hidden /> Done</> : <><Pencil size={15} aria-hidden /> Edit layout</>}
            </Link>
          </span>
        )}
      </div>
      {editing && (
        <p className="rounded-xl bg-info-bg px-3.5 py-2.5 text-[13px] text-info-ink">
          Editing the {store.name.toLowerCase()} layout. Tap a dotted <b>+</b> to add a shelf and bin to a rack, or the dotted box at the end to start a new rack in this store. Tap a bin or a rack name to rename it. The red <b>−</b> removes an empty bin or rack; it is greyed out while anything is still stored there.
        </p>
      )}
      {racks.length === 0 && !editing && (
        <Card><p className="text-sm text-ink-3">The {store.name.toLowerCase()} has no racks yet.{canEdit ? " Use Edit layout to add one." : ""}</p></Card>
      )}
      {editing ? (
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {racks.map((rack) => {
          const rackBins = locations.filter((l) => l.rack === rack);
          const rackBusy = rackBins.some((l) => (byLoc.get(l.id)?.length ?? 0) > 0);
          const shelves = [...new Set(rackBins.map((l) => l.shelf))];
          return (
            <Card key={rack} className="relative space-y-2">
              {editing && (
                <Form action={removeRackAction}>
                  <Back to={EDIT} /><input type="hidden" name="rack" value={rack} />
                  <RemoveButton label={`Remove rack ${rack}`} busy={rackBusy} why="Empty every bin in this rack first" />
                </Form>
              )}
              {editing ? (
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden" aria-label={`Rename rack ${rack} or its shelves`}>
                    <h2 className="font-display text-sm font-bold">Rack {rack}</h2>
                    <span className="flex items-center gap-1 text-xs font-semibold text-ink-3 group-open:text-accent"><Pencil size={13} aria-hidden /> Rename</span>
                  </summary>
                  <div className="mt-2 space-y-3 rounded-lg bg-canvas p-2.5">
                    <Form action={renameRackAction} className="flex items-end gap-2">
                      <Back to={EDIT} /><input type="hidden" name="rack" value={rack} />
                      <label className="flex-1 text-xs">Rack name<input name="to" required maxLength={10} defaultValue={rack} className={field} /></label>
                      <button className="min-h-10 cursor-pointer rounded-lg bg-accent px-3 text-sm font-semibold text-white">Rename rack</button>
                    </Form>
                    <Form action={renameShelfAction} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                      <Back to={EDIT} /><input type="hidden" name="rack" value={rack} />
                      <label className="text-xs">Shelf<select name="shelf" className={field}>{shelves.map((sh) => <option key={sh}>{sh}</option>)}</select></label>
                      <label className="text-xs">New name<input name="to" required maxLength={10} className={field} /></label>
                      <button className="min-h-10 cursor-pointer rounded-lg bg-accent px-3 text-sm font-semibold text-white">Rename</button>
                    </Form>
                    <p className="text-xs text-ink-3">Renaming changes the scan code of every bin it touches. Stock stays where it is.</p>
                  </div>
                </details>
              ) : (
                <h2 className="font-display text-sm font-bold">Rack {rack}</h2>
              )}
              <div className="grid grid-cols-4 gap-1.5">
                {rackBins.map((l) => {
                  const st = stateOf(l.id);
                  const hi = highlight.has(l.code);
                  const cls = `flex h-11 items-center justify-center rounded-lg border font-mono text-[11px] ${BIN_STYLE[st]} ${hi ? "ring-[3px] ring-accent ring-offset-1" : ""}`;
                  const busy = (byLoc.get(l.id)?.length ?? 0) > 0;
                  return (
                    <div key={l.id} className="group/b relative has-[details[open]]:col-span-4">
                      <Drawer label={`Rename bin ${l.code}`} tile={l.code} tileClass={cls}>
                        <Form action={renameBinAction} className="space-y-2 rounded-lg border border-border bg-canvas p-2.5">
                          <Back to={EDIT} /><input type="hidden" name="id" value={l.id} />
                          <p className="text-xs text-ink-2">Rename bin <b className="font-mono">{l.code}</b>. Its scan code changes with it.</p>
                          <div className="flex items-end gap-2">
                            <label className="flex-1 text-xs">Bin name<input name="to" required maxLength={10} defaultValue={l.bin} className={field} /></label>
                            <button className="min-h-10 cursor-pointer rounded-lg bg-accent px-3 text-sm font-semibold text-white">Rename</button>
                          </div>
                        </Form>
                      </Drawer>
                      <Form action={removeBinAction} className="group-has-[details[open]]/b:hidden">
                        <Back to={EDIT} /><input type="hidden" name="id" value={l.id} />
                        <RemoveButton label={`Remove bin ${l.code}`} busy={busy} why="Holds stock: move it out first" />
                      </Form>
                    </div>
                  );
                })}
                {editing && (
                  <Drawer label={`Add a shelf and bin to rack ${rack}`} className="col-span-1 open:col-span-4"
                    tileClass={`flex h-11 items-center justify-center rounded-lg ${dotted}`} tile={<Plus size={18} aria-hidden />}>
                    <Form action={addBinAction} className="space-y-2 rounded-lg border-2 border-dashed border-accent p-2.5">
                      <Back to={EDIT} /><input type="hidden" name="rack" value={rack} />
                      <p className="text-xs text-ink-2">New bin in rack {rack}</p>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs">Shelf<input name="shelf" required maxLength={10} list={`shelves-${rack}`} placeholder="e.g. 03" className={field} /></label>
                        <label className="text-xs">Bin<input name="bin" required maxLength={10} placeholder="e.g. 01" className={field} /></label>
                      </div>
                      <datalist id={`shelves-${rack}`}>{shelves.map((sh) => <option key={sh} value={sh} />)}</datalist>
                      <button className="min-h-10 w-full cursor-pointer rounded-lg bg-accent text-sm font-semibold text-white">Add bin</button>
                    </Form>
                  </Drawer>
                )}
              </div>
            </Card>
          );
        })}
        {editing && (
          <Drawer label={`Add a new rack to the ${store.name.toLowerCase()}`} className="open:md:col-span-2 open:xl:col-span-1"
            tileClass={`flex h-full min-h-32 flex-col items-center justify-center gap-1 rounded-[14px] ${dotted}`}
            tile={<><Plus size={26} aria-hidden /><span className="text-sm font-semibold">Add rack</span></>}>
            <Form action={addBinAction} className="space-y-2 rounded-[14px] border-2 border-dashed border-accent bg-white p-4">
              <Back to={EDIT} /><input type="hidden" name="store" value={store.kind} />
              <h2 className="font-display text-sm font-bold">New rack in the {store.name.toLowerCase()}</h2>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-xs">Rack<input name="rack" required maxLength={10} placeholder="e.g. D" className={field} /></label>
                <label className="text-xs">First shelf<input name="shelf" required maxLength={10} placeholder="01" className={field} /></label>
                <label className="text-xs">First bin<input name="bin" required maxLength={10} placeholder="01" className={field} /></label>
              </div>
              <p className="text-xs text-ink-3">A rack exists once it has a bin. Add more shelves and bins to it afterwards with its + tile.</p>
              <button className="min-h-10 w-full cursor-pointer rounded-lg bg-accent text-sm font-semibold text-white">Create rack</button>
            </Form>
          </Drawer>
        )}
      </div>

      ) : racks.length > 0 && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="text-[17px] font-semibold">Bins</h2>
            <span className="text-[13px] text-ink-3">
              {moving ? "Move stock: pick the From bin, then the To bin." : `${locations.length} bins · ${used} in use · tap a bin to see its lots, oldest first.`}
            </span>
            {canMove && (
              <Link href={moving ? `${base}&bin=${from?.code ?? ""}${keep}` : `${base}&move=1${shown && shownBalances.length > 0 ? `&bin=${shown.code}` : ""}${keep}`}
                scroll={false} className={cn(moving ? btnSecondaryCls : btnCls, "ml-auto gap-1.5")}>
                <ArrowRightLeft size={15} aria-hidden />{moving ? "Cancel move" : "Move stock"}
              </Link>
            )}
          </div>
          {sp.item && <p className="text-sm text-ink-2">Showing bins that hold <Mono className="font-semibold">{sp.item}</Mono> (outlined). <Link href={base} className="font-semibold text-accent">Clear</Link></p>}

          <div className="flex flex-wrap items-start gap-4">
            <div className="grid max-h-[70vh] min-w-0 flex-[999_1_480px] grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2.5 overflow-y-auto overscroll-contain p-0.5">
              {locations.map((l) => {
                const items = itemsIn(l.id);
                const count = countOf.get(l.id);
                const qc = (byLoc.get(l.id) ?? []).some((b) => b.lot.qcStatus === "PENDING_QC");
                const isFrom = moving ? l.id === from?.id : l.id === shown?.id;
                const isTo = l.id === to?.id;
                const empty = items.length === 0;
                const pct = leftPct(l.id);
                return (
                  <Link key={l.id} href={tileHref(l.code)} scroll={false} aria-pressed={isFrom || isTo}
                    aria-label={`${l.code}${empty ? ", empty" : `, holds ${items.join(", ")}`}${qc ? ", QC hold" : ""}${isFrom && moving ? ", moving from" : ""}${isTo ? ", moving to" : ""}`}
                    className={cn("flex min-h-[84px] flex-col gap-1.5 rounded-[10px] p-3 text-left",
                      isFrom ? "border-2 border-info-ink bg-info-bg/60" : isTo ? "border-2 border-ok-ink bg-ok-bg" : empty ? "border border-dashed border-border-strong bg-canvas" : "border border-line bg-surface hover:border-border-strong",
                      highlight.has(l.code) && !isFrom && !isTo && "ring-2 ring-accent ring-offset-1")}>
                    <span className="flex items-center justify-between gap-1.5">
                      <span className="font-mono text-[13px] font-medium">{l.code}</span>
                      {moving && isFrom && <span className={cn(chip, "bg-info-ink text-white")}>From</span>}
                      {isTo && <span className={cn(chip, "bg-ok-ink text-white")}>To</span>}
                    </span>
                    <span className="truncate text-xs text-ink-3">{empty ? "Empty" : items.slice(0, 2).join(", ") + (items.length > 2 ? ` +${items.length - 2}` : "")}</span>
                    {(qc || count) && (
                      <span className="flex flex-wrap gap-1">
                        {qc && <span className={cn(chip, "bg-warn-bg text-warn-ink")}>QC</span>}
                        {count === "OPEN" && <span className={cn(chip, "bg-info-bg text-info-ink")}>Counting</span>}
                        {count === "SUBMITTED" && <span className={cn(chip, "bg-danger-bg text-danger-ink")}>Approve</span>}
                      </span>
                    )}
                    <span className="mt-auto h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
                      <span className="block h-full rounded-full bg-info-ink" style={{ width: `${pct}%` }} />
                    </span>
                  </Link>
                );
              })}
            </div>

            <aside aria-label={shown ? `Bin ${shown.code}` : "Selected bin"} className="flex min-w-0 flex-[1_1_320px] flex-col gap-3 self-start rounded-[10px] border border-line bg-canvas p-4">
              {!shown ? (
                <p className="text-sm text-ink-2">{moveTip || "Select a bin to see what is in it."}</p>
              ) : (
                <>
                  <div className="flex flex-col gap-0.5">
                    <Eyebrow>{moving ? "MOVE FROM" : "SELECTED BIN"}</Eyebrow>
                    <span className="font-mono text-xl font-medium">{shown.code}</span>
                    <span className="text-[13px] text-ink-3">
                      {shown.type === "STAGING" ? "Staging area" : shown.type === "ASSEMBLY" ? "Out for assembly"
                        : shownBalances.length === 0 ? "Empty · available for put away"
                        : `${itemsIn(shown.id).join(", ")} · ${shownBalances.length} lot${shownBalances.length === 1 ? "" : "s"} · ${leftPct(shown.id)}% of what was put in still here`}
                    </span>
                  </div>
                  {countOf.get(shown.id) && (
                    <p className="rounded-lg bg-info-bg px-3 py-2 text-xs text-info-ink">
                      {countOf.get(shown.id) === "OPEN" ? "A count of this bin is in progress." : "A count of this bin is waiting for approval."} <a href="#counts" className="font-semibold underline">See stock counts</a>
                    </p>
                  )}
                  {shownBalances.map((b, i) => {
                    const onBox = boxed.get(`${b.lotId}:${b.locationId}`) ?? 0;
                    return (
                      <div key={b.id} className="space-y-1 rounded-lg border border-line bg-surface p-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-xs font-semibold text-ink-2">Lot {i + 1}{i === 0 && shownBalances.length > 1 ? " · oldest, issue first" : ""}</span>
                          <span className="font-mono text-sm">{Number(b.qty).toLocaleString("en-IN")} {b.lot.item.uom}</span>
                        </div>
                        <div className="text-sm"><Mono className="text-[13px]">{b.lot.lotNumber}</Mono> · {b.lot.item.code}</div>
                        <div className="text-xs text-ink-3">
                          Received {b.lot.receivedAt.toISOString().slice(0, 10)}{b.lot.make ? ` · make ${b.lot.make}` : ""}{b.lot.packNo ? ` · pack ${b.lot.packNo}` : ""}
                          {b.lot.qcStatus === "APPROVED" ? "" : ` · ${b.lot.qcStatus.replace("_", " ").toLowerCase()}`}
                        </div>
                        {b.lot.qcStatus === "PENDING_QC" && (canQc
                          ? <Link href={qcHref(b.lot.lotNumber)} className="inline-block text-xs font-semibold text-accent">Do QC and count for this lot →</Link>
                          : <p className="text-xs text-ink-3">Waiting for QC. QA counts and inspects it, then it can be stored.</p>)}
                        {onBox > 0 && <p className="text-xs text-ink-3">{onBox.toLocaleString("en-IN")} {b.lot.item.uom} are in labelled boxes and stay here.</p>}
                      </div>
                    );
                  })}
                  {shown.type === "STAGING" && <Link href={`/stock?store=${store.key}&view=staging`} className="text-xs font-semibold text-accent">Count and store staging lots from Staging →</Link>}
                  {moveTip && <p className="text-[13px] text-ink-2">{moveTip}</p>}

                  {from && to && movable.length > 0 && (
                    <Form action={transfer} className="space-y-3 rounded-lg border border-info-ink bg-surface p-3">
                      <input type="hidden" name="fromCode" value={from.code} />
                      <input type="hidden" name="toCode" value={to.code} />
                      <input type="hidden" name="back" value={`${base}&bin=${to.code}${keep}`} />
                      <p className="text-sm font-semibold">Move stock <Mono>{from.code}</Mono> → <Mono>{to.code}</Mono></p>
                      <label className="block text-xs font-medium text-ink-2">Lot
                        <select name="lotNumber" required className={cn(inputCls, "mt-1 font-mono")}>
                          {movable.map(({ b, max }) => <option key={b.id} value={b.lot.lotNumber}>{b.lot.lotNumber} · {b.lot.item.code} · up to {max.toLocaleString("en-IN")} {b.lot.item.uom}</option>)}
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-ink-2">Qty to move
                        <input name="qty" type="number" inputMode="decimal" step="any" min="0" required max={Math.max(...movable.map((m) => m.max))} className={cn(inputCls, "mt-1 font-mono")} />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button className={btnCls}>Confirm move</button>
                        <Link href={`${base}&move=1&bin=${from.code}${keep}`} scroll={false} className={btnSecondaryCls}>Cancel</Link>
                      </div>
                    </Form>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    {canLabel && shown.type === "STORAGE" && (
                      <Link href={`/masters/bin-labels?bins=${encodeURIComponent(shown.code)}`} className={cn(btnSecondaryCls, "gap-1.5")}><Printer size={15} aria-hidden />Print bin label</Link>
                    )}
                    {can(user, "stock.count") && !countOf.get(shown.id) && !moving && (
                      <Form action={startSheet}>
                        <input type="hidden" name="bin" value={shown.code} /><input type="hidden" name="back" value={base} />
                        <button className={btnSecondaryCls}>Count this bin</button>
                      </Form>
                    )}
                  </div>
                  {canMove && canView(user, "scan") && <p className="text-xs text-ink-3">No signal? <Link href="/scan/transfer" className="font-semibold text-accent">Move stock with the offline scanner</Link>.</p>}
                </>
              )}
            </aside>
          </div>
        </Card>
      )}

      {counting && !editing && (
        <section id="counts" className="scroll-mt-4 space-y-2 pt-2">
          <Eyebrow>STOCK COUNTS</Eyebrow>
          <CountsTab user={user} back={base} />
        </section>
      )}
    </div>
  );
}
