import Link from "next/link";
import { Check, Pencil, Plus, X } from "lucide-react";
import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { storeOfLocation, type StoreDef } from "@/lib/stores";
import { Form } from "@/components/form";
import { Flash } from "@/components/flash";
import { ScanSearch } from "@/components/scan-search";
import { MoveLotForm } from "@/components/move-lot-form";
import { Drawer, dotted, field, RemoveButton } from "@/components/edit-mode";
import { Card, Eyebrow, LegendDot, Mono } from "@/components/ui";
import type { HomeUser } from "@/components/home/types";
import { CountsTab } from "./counts";
import { startSheet } from "./count-actions";
import { addBinAction, removeBinAction, removeRackAction, renameBinAction, renameRackAction, renameShelfAction, transfer } from "./actions";

type BinState = "full" | "part" | "empty" | "hold";
const BIN_STYLE: Record<BinState, string> = {
  full: "bg-[#1D4ED8] text-white border-transparent",
  part: "bg-[#8FAEF0] text-ink border-transparent",
  empty: "bg-white text-ink-3 border-[#C9C5BC]",
  hold: "bg-[#E98A3E] text-ink border-transparent",
};
const TAG = { qc: "bg-[#FDF0D5] text-[#7A4E14]", counting: "bg-[#E0E9FF] text-[#1D4ED8]", approve: "bg-[#FDE4E1] text-[#B42318]" } as const;
const tag = "rounded px-1 text-[9px] font-bold uppercase leading-4";

/** Brings a layout edit back to this store's bin map in edit mode. */
function Back({ to }: { to: string }) {
  return <input type="hidden" name="back" value={to} />;
}

export interface BinsSearch { bin?: string; item?: string; edit?: string; error?: string; ok?: string }

/** One store's racks: tap a bin to see what is in it, move stock, or count it; "Edit layout" adds, renames and removes bins. */
export async function BinsSection({ user, store, sp }: { user: HomeUser; store: StoreDef; sp: BinsSearch }) {
  const base = `/stock?store=${store.key}&view=bins`;
  const EDIT = `${base}&edit=1`;
  const canMove = can(user, "stock.transfer");
  const canEdit = can(user, "bins.manage");
  const editing = canEdit && sp.edit === "1";
  const counting = can(user, "stock.count") || can(user, "stock.adjust");

  const allLocations = await db.location.findMany({ where: { active: true }, orderBy: { code: "asc" } });
  const locations = allLocations.filter((l) => storeOfLocation(l) === store.kind);
  // A bin of another store (a scanned label, an old link) still opens, so the drawer works from anywhere.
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
  const selBalances = selected ? byLoc.get(selected.id) ?? [] : [];
  // Moves stay inside a store: a bin's stock goes to another bin of the same store (WIP to FG is "Send to FG").
  const targetsFor = (from: (typeof allLocations)[number]) => {
    const kind = storeOfLocation(from) ?? store.kind;
    return allLocations.filter((l) => l.type === "STORAGE" && l.id !== from.id && storeOfLocation(l) === kind).map((l) => {
      const codes = itemsIn(l.id);
      return { code: l.code, rack: l.rack, note: codes.length === 0 ? "empty" : `holds ${codes.slice(0, 2).join(", ")}${codes.length > 2 ? "…" : ""}` };
    });
  };
  const keep = sp.item ? `&item=${encodeURIComponent(sp.item)}` : "";
  const here = `${base}&bin=${selected?.code ?? ""}${keep}`;
  const closeHref = `${base}${keep}`;
  const canQc = can(user, "qc.inspect") && canView(user, "quality");
  const qcHref = (lot: string) => `/quality?tab=inward&lot=${encodeURIComponent(lot)}#lot-${lot}`;

  return (
    <div className="space-y-4">
      {!selected && !editing && <Flash error={sp.error} ok={sp.ok} />}
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
        <ScanSearch mode="locate" title="Scan a lot, box or bin" hint="A bin label opens that bin; a lot tag or box label opens the bin it is in." />
        <LegendDot color="#1D4ED8" label="Full" />
        <LegendDot color="#8FAEF0" label="Part" />
        <LegendDot color="#FFFFFF" label="Empty" border />
        <LegendDot color="#E98A3E" label="QC hold" />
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
      <Flash error={editing ? sp.error : undefined} ok={editing ? sp.ok : undefined} />
      {sp.item && <p className="text-sm text-ink-2">Showing bins that hold <Mono className="font-semibold">{sp.item}</Mono> (outlined). <Link href={base} className="font-semibold text-accent">Clear</Link></p>}
      {racks.length === 0 && !editing && (
        <Card><p className="text-sm text-ink-3">The {store.name.toLowerCase()} has no racks yet.{canEdit ? " Use Edit layout to add one." : ""}</p></Card>
      )}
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
              <div className={`grid gap-1.5 ${editing ? "grid-cols-4" : "grid-cols-3"}`}>
                {rackBins.map((l) => {
                  const st = stateOf(l.id);
                  const items = itemsIn(l.id);
                  const count = countOf.get(l.id);
                  const qc = (byLoc.get(l.id) ?? []).some((b) => b.lot.qcStatus === "PENDING_QC");
                  const on = l.code === sp.bin;
                  const hi = highlight.has(l.code);
                  const cls = `flex h-11 items-center justify-center rounded-lg border font-mono text-[11px] ${BIN_STYLE[st]} ${on ? "outline-[3px] outline-offset-2 outline-ink" : ""} ${hi ? "ring-[3px] ring-accent ring-offset-1" : ""}`;
                  if (!editing) {
                    return (
                      <Link key={l.id} href={`${base}&bin=${l.code}${keep}`} scroll={false}
                        aria-label={`${l.code}, ${st === "hold" ? "QC hold" : st}${items.length ? `, holds ${items.join(", ")}` : ""}`} aria-pressed={on}
                        className={`flex min-h-[4.5rem] flex-col justify-between gap-1 rounded-lg border p-1.5 text-left ${BIN_STYLE[st]} ${on ? "outline-[3px] outline-offset-2 outline-ink" : ""} ${hi ? "ring-[3px] ring-accent ring-offset-1" : ""}`}>
                        <span className="font-mono text-[11px] font-semibold">{l.code}</span>
                        <span className="truncate text-[10px] leading-tight opacity-90">{items.length ? items.slice(0, 2).join(", ") + (items.length > 2 ? ` +${items.length - 2}` : "") : "empty"}</span>
                        <span className="flex flex-wrap gap-0.5">
                          {qc && <span className={`${tag} ${TAG.qc}`}>QC</span>}
                          {count === "OPEN" && <span className={`${tag} ${TAG.counting}`}>Counting</span>}
                          {count === "SUBMITTED" && <span className={`${tag} ${TAG.approve}`}>Approve</span>}
                        </span>
                      </Link>
                    );
                  }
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

      {counting && !editing && (
        <section id="counts" className="scroll-mt-4 space-y-2 pt-2">
          <Eyebrow>STOCK COUNTS</Eyebrow>
          <CountsTab user={user} back={base} />
        </section>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 print:hidden" role="dialog" aria-modal="true" aria-label={`Bin ${selected.code}`}>
          <Link href={closeHref} scroll={false} aria-label="Close bin" className="absolute inset-0 bg-black/45" />
          <section className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col rounded-t-2xl bg-shell text-on-shell shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[420px] md:rounded-none">
            <div className="flex items-start justify-between gap-3 border-b border-shell-line p-4">
              <span className="flex flex-col">
                <span className="font-mono text-[17px] font-semibold">{selected.code}</span>
                <span className="text-xs text-on-shell-2">{selected.type === "STAGING" ? "Staging area" : selected.type === "ASSEMBLY" ? "Out for assembly" : `Rack ${selected.rack} · shelf ${selected.shelf} · bin ${selected.bin}`}</span>
              </span>
              <Link href={closeHref} scroll={false} aria-label="Close" className="flex size-10 items-center justify-center rounded-lg bg-shell-2"><X size={18} aria-hidden /></Link>
            </div>
            <div className="space-y-3 overflow-y-auto p-4">
              <Flash error={sp.error} ok={sp.ok} />
              {countOf.get(selected.id) && (
                <p className="rounded-lg bg-shell-2 px-3 py-2 text-xs">
                  {countOf.get(selected.id) === "OPEN" ? "A count of this bin is in progress." : "A count of this bin is waiting for approval."} <a href="#counts" className="font-semibold underline">See Counts</a>
                </p>
              )}
              {can(user, "stock.count") && !countOf.get(selected.id) && (
                <Form action={startSheet}>
                  <input type="hidden" name="bin" value={selected.code} /><input type="hidden" name="back" value={base} />
                  <button className="min-h-10 w-full cursor-pointer rounded-lg border border-shell-line bg-shell-2 text-[13px] font-semibold">Count this bin</button>
                </Form>
              )}
              {canMove && canView(user, "scan") && <p className="text-xs text-on-shell-2">No signal? <Link href="/scan/transfer" className="font-semibold underline">Move stock with the offline scanner</Link>.</p>}
              {selBalances.length === 0 ? (
                <p className="text-sm">Empty bin. Open another bin and choose this one as the destination.</p>
              ) : (
                selBalances.map((b) => {
                  const onBox = boxed.get(`${b.lotId}:${b.locationId}`) ?? 0;
                  const max = Math.max(Number(b.qty) - onBox, 0);
                  const blocked = b.lot.qcStatus === "PENDING_QC" || b.lot.qcStatus === "REJECTED";
                  return (
                    <div key={b.id} className="space-y-2.5 rounded-[10px] bg-shell-2 p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span><Mono className="text-[13px]">{b.lot.lotNumber}</Mono> · {b.lot.item.code}</span>
                        <span><Mono>{Number(b.qty).toLocaleString()}</Mono> {b.lot.item.uom}</span>
                      </div>
                      <div className="text-xs text-on-shell-2">
                        {b.lot.item.name} · received {b.lot.receivedAt.toISOString().slice(0, 10)} · {b.lot.qcStatus.replace("_", " ")}{b.lot.make ? ` · make ${b.lot.make}` : ""}
                      </div>
                      {b.lot.qcStatus === "PENDING_QC" && (canQc
                        ? <Link href={qcHref(b.lot.lotNumber)} className="inline-block text-xs font-semibold underline">Do QC and count for this lot →</Link>
                        : <p className="text-xs text-on-shell-2">Waiting for QC. QA counts and inspects it, then it can be stored.</p>)}
                      {onBox > 0 && <div className="text-xs text-on-shell-2">{onBox.toLocaleString()} {b.lot.item.uom} are in labelled boxes and stay here.</div>}
                      {!canMove || selected.type !== "STORAGE" ? null : blocked ? (
                        <p className="text-xs text-on-shell-2">This lot is {b.lot.qcStatus.replace("_", " ").toLowerCase()} and cannot be moved.</p>
                      ) : max <= 0 ? null : (
                        <MoveLotForm action={transfer} lotNumber={b.lot.lotNumber} fromCode={selected.code} back={here}
                          max={max} uom={b.lot.item.uom} targets={targetsFor(selected)} />
                      )}
                    </div>
                  );
                })
              )}
              {selected.type === "STAGING" && <Link href={`/stock?store=${store.key}&view=staging`} className="inline-block text-xs font-semibold underline">Count and store staging lots from Staging →</Link>}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
