import { db } from "@/server/db";
import { can } from "@/server/auth/permissions";
import { binChoices } from "@/lib/bin-order";
import { SHELF_DAYS } from "@/lib/store-shelf";
import { storeOfLocation, type StoreDef } from "@/lib/stores";
import { assemblyLots } from "@/lib/assembly-lots";
import { AssemblyRow } from "@/components/stores/assembly-row";
import { Form } from "@/components/form";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { plural } from "@/components/partners/format";
import { Badge, Card, Eyebrow, Mono, ScrollArea } from "@/components/ui";
import type { HomeUser } from "@/components/home/types";
import { wipRelease } from "@/components/stores/stores-frame";
import { backToWipAction, sendForAssemblyAction, sendToFgAction } from "./actions";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/**
 * The WIP store's outflow. The part's BOM decides where a lot goes: to assembly when it adds parts there, else straight to FG. What has
 * to move now comes first (services/release.ts, the same count as the red number on this heading).
 */
export async function SendSection({ user, store, error, ok }: { user: HomeUser; store: StoreDef; error?: string; ok?: string }) {
  const back = `/stock?store=${store.key}&view=send`;
  const [{ parts, out, toAssembly, toFg, back: passed }, bins, held] = await Promise.all([
    wipRelease(),
    db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE" } }, select: { location: { select: { code: true } }, lot: { select: { item: { select: { code: true } } } } } }),
  ]);
  const fgBins = bins.filter((b) => storeOfLocation(b) === "FG"), wipBins = bins.filter((b) => storeOfLocation(b) === "WIP");
  const inBins = held.map((h) => ({ bin: h.location.code, item: h.lot.item.code }));
  const canMove = can(user, "stock.transfer");
  const now = [toAssembly && `${plural(toAssembly, "lot")} to send for assembly`, toFg && `${plural(toFg, "lot")} needed in FG`, passed && `${plural(passed, "lot")} back from assembly to put away`].filter(Boolean);

  return (
    <div className="space-y-4">
      <Flash error={error} ok={ok} />
      <p className="max-w-3xl text-sm text-ink-2">
        Parts go to assembly when their BOM adds something there, and straight to FG when it doesn&apos;t.
        {now.length > 0 && <> <b>To move now: {now.join(", ")}.</b></>}
      </p>
      {fgBins.length === 0 && <Card><p className="text-sm text-danger-ink">The FG store has no bins yet. Add a rack under FG · Bins · Edit layout.</p></Card>}
      {parts.length === 0 && <Card><Badge tone="ok">Empty</Badge><p className="mt-2 text-sm text-ink-3">Nothing is in the WIP store. Moulded parts land here when production is booked.</p></Card>}

      <ScrollArea label="Parts in WIP">
        <div className="space-y-3">
          {parts.map((r) => (
            <Card key={r.itemId} className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <Mono className="font-semibold">{r.code}</Mono><span className="text-sm text-ink-2">{r.name}</span>
                  {r.need > 0 && <Badge tone="danger">Send {n(r.need)} to FG</Badge>}
                </span>
                <span className="text-xs text-ink-3">
                  WIP <Mono className="text-ink">{n(r.qty)}</Mono> · FG <Mono className="text-ink">{n(r.inFg)}</Mono>
                  {r.due && <> · due in {SHELF_DAYS} days <Mono className="text-ink">{n(r.due.qty)}</Mono> (first {r.due.first.toISOString().slice(0, 10)})</>}
                  {r.pick && <> · pick list {r.pick.dcs.join(", ")} <Mono className="text-ink">{n(r.pick.qty)}</Mono></>}
                </span>
              </div>
              {r.adds.length > 0 && <p className="text-[13px] text-ink-2">Added at assembly, for each part: {r.adds.map((a) => `${n(a.perPart)} × ${a.name}`).join(", ")}</p>}
              <ul className="space-y-2">
                {r.lots.map((g) => {
                  const free = g.hold ? 0 : Math.max(g.qty - g.boxed, 0), assemble = g.to === "assembly";
                  return (
                    <li key={`${g.lotNumber}:${g.bin}:${g.to}`} className="rounded-lg border border-line p-2.5">
                      <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
                        <Mono className="font-semibold">{g.lotNumber}</Mono>
                        <span className="text-ink-3">in {g.bin} · {n(g.qty)} pcs{g.boxed ? ` (${n(g.boxed)} boxed)` : ""}{g.packs.length > 1 ? ` · ${g.packs.length} packs` : ""} · moulded {g.receivedAt.toISOString().slice(0, 10)}</span>
                        {g.hold ? <Badge tone="danger">On hold</Badge> : assemble ? <Badge tone="warn">To assemble</Badge> : g.passed ? <Badge tone="ok">Assembled, passed QA</Badge> : null}
                      </div>
                      {canMove && free > 0 && (
                        <Form action={assemble ? sendForAssemblyAction : sendToFgAction} className="grid items-end gap-2 md:grid-cols-[7rem_minmax(0,24rem)_auto] md:justify-start">
                          <input type="hidden" name="back" value={back} />
                          <input type="hidden" name="lotLabel" value={g.lotNumber} />
                          {g.packs.map((p) => <input key={p} type="hidden" name="lotNumber" value={p} />)}
                          <input type="hidden" name="fromCode" value={g.bin} />
                          <label className="text-[13px]">Qty<input name="qty" type="number" min="1" step="1" max={free} required defaultValue={assemble ? free : Math.min(free, r.need || free)} className={inputCls} /></label>
                          {assemble ? (
                            <label className="text-[13px]">Note <span className="text-ink-3">(optional)</span><input name="note" maxLength={200} placeholder="Line or vendor" className={inputCls} /></label>
                          ) : (
                            <label className="text-[13px]">FG bin
                              <select name="toCode" className={inputCls}>{binChoices(fgBins, r.code, inBins).map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}</select>
                            </label>
                          )}
                          <button className={btnCls} disabled={!assemble && fgBins.length === 0}>{assemble ? "Send for assembly" : "Send to FG"}</button>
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
        <p className="max-w-3xl text-sm text-ink-2">These parts still count as ours. Production finishes them once it has the assembly parts (Production › Assembly), and QA checks them (Quality › Final QC): bad parts leave stock, and passed lots wait here for you to put away in WIP or move to FG.</p>
        {out.length === 0 ? <Card><p className="text-sm text-ink-3">Nothing is at assembly.</p></Card> : (
          <ul className="divide-y divide-line overflow-hidden rounded-[14px] bg-white text-sm">
            {assemblyLots(out).map((t) => (
              <AssemblyRow key={`${t.lotNumber}:${t.passed}:${t.assembled}`} lot={t} back={back} action={backToWipAction} canMove={canMove}
                wipBins={binChoices(wipBins, t.code, inBins)} fgBins={binChoices(fgBins, t.code, inBins)} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
