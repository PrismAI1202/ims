import Link from "next/link";
import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { storeOfLocation, type StoreDef } from "@/lib/stores";
import { returnSourceLabel } from "@/lib/stores";
import { stagingFor } from "@/server/services/stores";
import { Form } from "@/components/form";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { Badge, Card, Eyebrow, Mono, ScrollArea } from "@/components/ui";
import type { HomeUser } from "@/components/home/types";
import { countAndStoreAction } from "./actions";

const day = (d: Date) => d.toISOString().slice(0, 10);
const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/**
 * Staging is the store's backlog: everything coming in (from suppliers after GRN, or back from the shop floor) waits here until QA
 * has decided and the store has counted it, labelled it and put it in a bin of this store.
 */
export async function StagingSection({ user, store, error, ok }: { user: HomeUser; store: StoreDef; error?: string; ok?: string }) {
  const back = `/stock?store=${store.key}&view=staging`;
  const [rows, bins, held] = await Promise.all([
    stagingFor(store.kind),
    db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE" } }, select: { location: { select: { code: true } }, lot: { select: { item: { select: { code: true } } } } } }),
  ]);
  const storeBins = bins.filter((b) => storeOfLocation(b) === store.kind || (store.kind === "WIP" && storeOfLocation(b) === "FG"));
  // Bins that already hold the item come first, so like is stored with like.
  const binsWith = new Map<string, Set<string>>();
  for (const h of held) (binsWith.get(h.lot.item.code) ?? binsWith.set(h.lot.item.code, new Set()).get(h.lot.item.code)!).add(h.location.code);
  const binOptions = (item: string) => {
    const has = binsWith.get(item) ?? new Set<string>();
    return [...storeBins].sort((a, b) => Number(has.has(b.code)) - Number(has.has(a.code)) || a.code.localeCompare(b.code))
      .map((b) => <option key={b.code} value={b.code}>{b.code}{has.has(b.code) ? ` · holds ${item}` : ""}</option>);
  };

  const toStore = rows.filter((r) => r.qc === "APPROVED" || r.qc === "DEVIATED");
  const waitingQc = rows.filter((r) => r.qc === "PENDING_QC");
  const rejected = rows.filter((r) => r.qc === "REJECTED");
  const canStore = can(user, "stock.transfer");
  const canQc = can(user, "qc.inspect") && canView(user, "quality");
  const qcHref = (lot: string) => `/quality?tab=inward&lot=${encodeURIComponent(lot)}#lot-${lot}`;

  return (
    <div className="space-y-5">
      <Flash error={error} ok={ok} />
      <p className="max-w-3xl text-sm text-ink-2">
        What is flowing into the {store.name.toLowerCase()}: received lots wait here for QA, then the store counts them, labels them and puts them in a bin.
        Until a lot is counted and stored it stays in staging and can&apos;t be issued.
      </p>

      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Eyebrow>COUNT & STORE · {toStore.length}</Eyebrow>
          {toStore.length > 1 && <Link href={`/stock/labels?lots=${toStore.map((r) => r.lotNumber).join(",")}&back=${encodeURIComponent(back)}`} className="text-xs font-semibold text-accent">Print all {toStore.length} lot labels</Link>}
        </div>
        {toStore.length === 0 && <Card><p className="text-sm text-ink-3">Nothing released by QA is waiting to be stored.</p></Card>}
        <ScrollArea label="Lots to count and store">
          <ul className="space-y-2.5">
            {toStore.map((r) => (
              <li key={r.balanceId}>
                <Card className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <Mono className="font-semibold">{r.lotNumber}</Mono>
                      <span className="text-sm">{r.itemCode} <span className="text-ink-3">{r.itemName}</span></span>
                      {r.qc === "DEVIATED" && <Badge tone="warn">On deviation</Badge>}
                      {r.returnSource && <Badge tone="info">Return · {returnSourceLabel(r.returnSource)}</Badge>}
                    </span>
                    <span className="text-xs text-ink-3">{r.supplier ?? "In-house"} · in staging since {day(r.receivedAt)}</span>
                  </div>
                  {r.count === "SUBMITTED" ? (
                    <p className="text-sm text-warn-ink">A count difference is waiting for approval. Store it once it is decided.</p>
                  ) : canStore ? (
                    <Form action={countAndStoreAction} className="grid items-end gap-3 md:grid-cols-[1fr_1.4fr_auto_auto]">
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="lotNumber" value={r.lotNumber} />
                      <label className="text-[13px]">Counted ({r.uom}) <span className="text-ink-3">· system {n(r.qty)}</span>
                        <input name="countedQty" type="number" step="any" min="0" required defaultValue={r.qty} className={inputCls} />
                      </label>
                      <label className="text-[13px]">Store in bin
                        <select name="toCode" required className={inputCls}>{binOptions(r.itemCode)}</select>
                      </label>
                      <Link href={`/stock/labels?lots=${r.lotNumber}&back=${encodeURIComponent(back)}`} className="flex min-h-11 items-center text-[13px] font-semibold text-accent">Print label</Link>
                      <button className={btnCls}>Count & store</button>
                    </Form>
                  ) : <p className="text-sm text-ink-3">Released, waiting for the store to count and store it.</p>}
                </Card>
              </li>
            ))}
          </ul>
        </ScrollArea>
        {storeBins.length === 0 && toStore.length > 0 && <p className="text-sm text-danger-ink">The {store.name.toLowerCase()} has no bins yet. Add a rack under Bins · Edit layout.</p>}
      </section>

      <section className="space-y-2">
        <Eyebrow>WAITING FOR QC · {waitingQc.length}</Eyebrow>
        {waitingQc.length === 0 ? <Card><p className="text-sm text-ink-3">Nothing is waiting for inward QC.</p></Card> : (
          <ul className="divide-y divide-line overflow-hidden rounded-[14px] bg-white text-sm">
            {waitingQc.map((r) => (
              <li key={r.balanceId} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <span><Mono className="font-semibold">{r.lotNumber}</Mono> {r.itemCode} <span className="text-ink-3">· {n(r.qty)} {r.uom} · {r.supplier ?? "In-house"} · {day(r.receivedAt)}</span></span>
                {canQc ? <Link href={qcHref(r.lotNumber)} className="text-xs font-semibold text-accent">Do QC →</Link> : <Badge tone="warn">With QA</Badge>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {rejected.length > 0 && (
        <section className="space-y-2">
          <Eyebrow>REJECTED · SEND BACK · {rejected.length}</Eyebrow>
          <ul className="divide-y divide-line overflow-hidden rounded-[14px] bg-white text-sm">
            {rejected.map((r) => (
              <li key={r.balanceId} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <span><Mono className="font-semibold">{r.lotNumber}</Mono> {r.itemCode} <span className="text-ink-3">· {n(r.qty)} {r.uom} · {r.supplier ?? "—"}</span></span>
                {can(user, "rtv.manage") && canView(user, "quality") ? <Link href="/quality?tab=rtv" className="text-xs font-semibold text-accent">Send back →</Link> : <Badge tone="danger">Rejected</Badge>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
