import { db } from "@/server/db";
import { can } from "@/server/auth/permissions";
import { binChoices } from "@/lib/bin-order";
import { storeOfLocation, type StoreDef } from "@/lib/stores";
import { atAssembly, type AtAssembly } from "@/server/services/assembly";
import { AssemblyRow, type AssemblyLot } from "@/components/stores/assembly-row";
import { storeHoldings, type StoreLot } from "@/server/services/stores";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { Badge, Card, Eyebrow, Mono, ScrollArea } from "@/components/ui";
import type { HomeUser } from "@/components/home/types";
import { assemblyFinishedAction, assemblyNotFinishedAction, backToWipAction, sendForAssemblyAction, sendToFgAction } from "./actions";

const DAY = 86_400_000;
const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
/**
 * One row per lot and bin. Packs Count & label split a lot into show as that lot, with what they hold together, and are sent
 * together (pack by pack, in order); moulded parts in WIP aren't boxed, so the store never picks a pack.
 */
function lotsByBin(lots: StoreLot[]) {
  const rows = new Map<string, { lotNumber: string; bin: string; qty: number; boxed: number; receivedAt: Date; pdi: string; packs: { lot: string; no: number }[] }>();
  for (const l of lots) {
    const name = l.parent ?? l.lotNumber;
    for (const [bin, at] of Object.entries(l.atBin)) {
      const key = `${name}:${bin}`;
      const row = rows.get(key) ?? rows.set(key, { lotNumber: name, bin, qty: 0, boxed: 0, receivedAt: l.receivedAt, pdi: l.pdi, packs: [] }).get(key)!;
      row.qty += at.qty; row.boxed += at.boxed;
      if (l.pdi === "HOLD" || (l.pdi === "PENDING" && row.pdi !== "HOLD")) row.pdi = l.pdi;
      row.packs.push({ lot: l.lotNumber, no: l.packNo ?? 0 });
    }
  }
  return [...rows.values()].map((r) => ({ ...r, packs: r.packs.sort((a, b) => a.no - b.no).map((p) => p.lot) }));
}

/** Lots at assembly, whole: packs of one lot together, passed and waiting parts apart. */
function assemblyLots(rows: AtAssembly[]): AssemblyLot[] {
  const lots = new Map<string, AssemblyLot & { nos: { lot: string; no: number }[] }>();
  for (const r of rows) {
    const name = r.parent ?? r.lotNumber, key = `${name}:${r.passed}`;
    const lot = lots.get(key) ?? lots.set(key, { lotNumber: name, code: r.code, qty: 0, assembled: 0, since: r.since.toISOString().slice(0, 10), note: r.note, hold: false, passed: r.passed, packs: [], nos: [] }).get(key)!;
    lot.qty += r.qty; lot.assembled += r.assembled; lot.hold ||= r.hold;
    lot.nos.push({ lot: r.lotNumber, no: r.packNo ?? 0 });
  }
  return [...lots.values()].map(({ nos, ...l }) => ({ ...l, packs: nos.sort((a, b) => a.no - b.no).map((p) => p.lot) }));
}

/**
 * The WIP store's outflow. Moulded parts (after first QC) wait here; the store sends them to the FG store for open pick lists and the
 * next 7 days of deliveries, or out to assembly. Parts that a pick list or a delivery due soon needs, and the FG store doesn't hold,
 * come first.
 */
export async function SendSection({ user, store, error, ok }: { user: HomeUser; store: StoreDef; error?: string; ok?: string }) {
  const back = `/stock?store=${store.key}&view=send`;
  const now = new Date();
  const end = new Date(now.getTime() + 7 * DAY);
  const [wip, fgStock, bins, demand, picking, out, held] = await Promise.all([
    storeHoldings("WIP"),
    storeHoldings("FG"),
    db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }),
    db.demandLine.findMany({ where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { lt: end } }, select: { fgItemId: true, qty: true, shippedQty: true, dueDate: true } }),
    db.dispatchLine.findMany({ where: { dispatch: { status: "LOADING" } }, select: { itemId: true, qty: true, dispatch: { select: { dcNumber: true } } } }),
    atAssembly(),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE" } }, select: { location: { select: { code: true } }, lot: { select: { item: { select: { code: true } } } } } }),
  ]);
  const fgBins = bins.filter((b) => storeOfLocation(b) === "FG"), wipBins = bins.filter((b) => storeOfLocation(b) === "WIP");
  const inBins = held.map((h) => ({ bin: h.location.code, item: h.lot.item.code }));
  const inFg = new Map(fgStock.map((r) => [r.itemId, r.qty]));
  const due = new Map<string, { qty: number; first: Date }>();
  for (const d of demand) {
    const left = d.qty - d.shippedQty;
    if (left <= 0) continue;
    const cur = due.get(d.fgItemId) ?? { qty: 0, first: d.dueDate };
    cur.qty += left;
    if (d.dueDate < cur.first) cur.first = d.dueDate;
    due.set(d.fgItemId, cur);
  }
  const picks = new Map<string, { qty: number; dcs: Set<string> }>();
  for (const p of picking) {
    const cur = picks.get(p.itemId) ?? { qty: 0, dcs: new Set<string>() };
    cur.qty += p.qty; cur.dcs.add(p.dispatch.dcNumber);
    picks.set(p.itemId, cur);
  }
  const rows = wip.map((r) => {
    const need = Math.max((due.get(r.itemId)?.qty ?? 0) + (picks.get(r.itemId)?.qty ?? 0) - (inFg.get(r.itemId) ?? 0), 0);
    return { ...r, need, release: Math.min(need, r.qty), due: due.get(r.itemId), pick: picks.get(r.itemId) };
  }).sort((a, b) => b.release - a.release || a.code.localeCompare(b.code));
  const canMove = can(user, "stock.transfer");
  const toRelease = rows.filter((r) => r.release > 0).length;

  return (
    <div className="space-y-4">
      <Flash error={error} ok={ok} />
      <p className="max-w-3xl text-sm text-ink-2">
        Moulded parts wait in WIP after first QC. Send them to the FG store when a pick list or a delivery in the next 7 days needs them, or out to assembly.
        {toRelease > 0 && <> <b>{toRelease} part{toRelease === 1 ? "" : "s"}</b> {toRelease === 1 ? "is" : "are"} needed in FG now.</>}
      </p>
      {fgBins.length === 0 && <Card><p className="text-sm text-danger-ink">The FG store has no bins yet. Add a rack under FG · Bins · Edit layout.</p></Card>}
      {rows.length === 0 && <Card><Badge tone="ok">Empty</Badge><p className="mt-2 text-sm text-ink-3">Nothing is in the WIP store. Moulded parts land here when production is booked.</p></Card>}

      <ScrollArea label="Parts in WIP">
        <div className="space-y-3">
          {rows.map((r) => (
            <Card key={r.itemId} className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <Mono className="font-semibold">{r.code}</Mono><span className="text-sm text-ink-2">{r.name}</span>
                  {r.release > 0 && <Badge tone="danger">Send {n(r.release)} to FG</Badge>}
                </span>
                <span className="text-xs text-ink-3">
                  WIP <Mono className="text-ink">{n(r.qty)}</Mono> · FG <Mono className="text-ink">{n(inFg.get(r.itemId) ?? 0)}</Mono>
                  {r.due && <> · due in 7 days <Mono className="text-ink">{n(r.due.qty)}</Mono> (first {r.due.first.toISOString().slice(0, 10)})</>}
                  {r.pick && <> · pick list {[...r.pick.dcs].join(", ")} <Mono className="text-ink">{n(r.pick.qty)}</Mono></>}
                </span>
              </div>
              <ul className="space-y-2">
                {lotsByBin(r.lots).map((g) => {
                  const free = Math.max(g.qty - g.boxed, 0);
                  return (
                    <li key={`${g.lotNumber}:${g.bin}`} className="rounded-lg border border-line p-2.5">
                      <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
                        <Mono className="font-semibold">{g.lotNumber}</Mono>
                        <span className="text-ink-3">in {g.bin} · {n(g.qty)} pcs{g.boxed ? ` (${n(g.boxed)} boxed)` : ""}{g.packs.length > 1 ? ` · ${g.packs.length} packs` : ""} · moulded {g.receivedAt.toISOString().slice(0, 10)}</span>
                        {g.pdi === "HOLD" && <Badge tone="danger">On hold</Badge>}
                      </div>
                      {canMove && free > 0 && (
                        <Form action={sendToFgAction} intents={{ assembly: sendForAssemblyAction }} className="grid items-end gap-2 md:grid-cols-[7rem_1fr_1fr_auto_auto]">
                          <input type="hidden" name="back" value={back} />
                          <input type="hidden" name="lotLabel" value={g.lotNumber} />
                          {g.packs.map((p) => <input key={p} type="hidden" name="lotNumber" value={p} />)}
                          <input type="hidden" name="fromCode" value={g.bin} />
                          <label className="text-[13px]">Qty<input name="qty" type="number" min="1" step="1" max={free} required defaultValue={Math.min(free, r.release || free)} className={inputCls} /></label>
                          <label className="text-[13px]">FG bin
                            <select name="toCode" className={inputCls}>{binChoices(fgBins, r.code, inBins).map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}</select>
                          </label>
                          <label className="text-[13px]">Assembly note <span className="text-ink-3">(for assembly)</span><input name="note" maxLength={200} placeholder="line or vendor" className={inputCls} /></label>
                          <button className={btnCls} disabled={fgBins.length === 0}>Send to FG</button>
                          <button name="intent" value="assembly" className={btnSecondaryCls}>Send for assembly</button>
                        </Form>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
        </div>
      </ScrollArea>

      <section id="assembly" className="scroll-mt-4 space-y-2">
        <Eyebrow>AT ASSEMBLY</Eyebrow>
        <p className="max-w-3xl text-sm text-ink-2">These parts still count as ours. Press Assembly finished when they are assembled, all or part of a lot, and QA checks them (Quality › Final QC): bad parts leave stock, and passed lots wait here for you to put away in WIP or move to FG.</p>
        {out.length === 0 ? <Card><p className="text-sm text-ink-3">Nothing is at assembly. Use “Send for assembly” on a WIP lot above.</p></Card> : (
          <ul className="divide-y divide-line overflow-hidden rounded-[14px] bg-white text-sm">
            {assemblyLots(out).map((t) => (
              <AssemblyRow key={`${t.lotNumber}:${t.passed}:${t.assembled}`} lot={t} back={back} action={backToWipAction} finished={assemblyFinishedAction} notFinished={assemblyNotFinishedAction} canMove={canMove}
                wipBins={binChoices(wipBins, t.code, inBins)} fgBins={binChoices(fgBins, t.code, inBins)} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
