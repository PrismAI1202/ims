"use client";

import { Explain } from "@/components/info-tip";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { FormAction } from "@/lib/action-result";
import { fmtDate, fmtMoment } from "@/lib/plant-time";
import { amount, isBoughtStore, isPartsStore, needsAttention, SHELF_DAYS, type ShelfItem, type ShelfState, type Tone } from "@/lib/store-shelf";
import { returnSourceLabel, sectionHref, type StoreDef } from "@/lib/stores";
import type { ShelfLot, ShelfMove } from "@/server/services/store-shelf";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls } from "@/components/flash";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, Mono } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { WhyList } from "@/components/why-needed";

const TONE: Record<Tone, string> = { bad: "bg-danger-bg text-danger-ink", warn: "bg-warn-bg text-warn-ink", info: "bg-info-bg text-info-ink", good: "bg-ok-bg text-ok-ink", mute: "bg-surface-sunken text-ink-2" };
export const StateTag = ({ s }: { s: ShelfState }) => <span className={cn("inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-[13px] font-semibold", TONE[s.tone])}>{s.label}</span>;

export interface StockCan { move: boolean; count: boolean; buy: boolean; release: boolean; dispatch: boolean; demand: boolean }

const MOVE: Record<string, string> = {
  TRANSFER: "Moved", PRODUCTION_IN: "Moulded in", DISPATCH: "Dispatched", ADJUST: "Count corrected", ISSUE: "Issued", RETURN: "Returned",
  QC_RELEASE: "Released from QA", GRN_IN: "Received", REGRIND_IN: "Regrind in", SCRAP: "Scrapped", RTV_OUT: "Back to supplier",
};
const QC: Record<string, { label: string; tone: "warn" | "danger" | "info" }> = { DEVIATED: { label: "Passed on deviation", tone: "warn" }, REJECTED: { label: "Rejected", tone: "danger" }, PENDING_QC: { label: "Waiting for QC", tone: "info" } };
const H = ({ children, note }: { children: React.ReactNode; note?: string }) => <h3 className="text-base font-semibold">{children}{note && <span className="font-normal text-ink-3"> {note}</span>}</h3>;
const more = "min-h-9 cursor-pointer text-[13px] font-semibold text-accent hover:underline";

/** One item of a store: how much there is and what orders take, its lots oldest first, what is coming, who needs it, and what to do about it. */
export function StoreItemPanel({ item: i, state, store, can, flag, onClose }: {
  item: ShelfItem; state: ShelfState; store: StoreDef; can: StockCan; flag: FormAction; onClose: () => void;
}) {
  const [data, setData] = useState<{ lots: ShelfLot[]; moves: ShelfMove[] } | null>(null), [error, setError] = useState(""), [all, setAll] = useState(false), [moves, setMoves] = useState(false);
  useEffect(() => {
    const stop = new AbortController();
    fetch(`/api/v1/store-item?store=${store.key}&item=${encodeURIComponent(i.itemId)}`, { signal: stop.signal })
      .then(async (r) => { const d = await r.json(); if (r.ok) setData(d); else setError(d.error); })
      .catch((e) => { if (e.name !== "AbortError") setError("The lots could not be loaded. Close this and try again."); });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => { stop.abort(); window.removeEventListener("keydown", esc); };
    // Loads once: the panel is keyed by item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const parts = isPartsStore(store.kind), bought = isBoughtStore(store.kind), twin = store.kind === "WIP" ? "FG" : "WIP";
  const second = parts ? i.other : i.order, left = i.have + second - i.need, today = new Date().toISOString().slice(0, 10);
  const sums: [string, string][] = [["In store", amount(i.have)], ...(parts || bought ? [[parts ? `+ In ${twin}` : "+ On order", amount(second)] as [string, string]] : []), ["− Orders need", amount(i.need)]];
  const lots = data?.lots ?? [], bins = sectionHref(store.key, "bins"), code = encodeURIComponent(i.code), firstBin = lots[0]?.bins[0] ?? i.bins[0];
  const short = needsAttention(state), po = i.why.find((u) => u.po)?.po;

  return (
    <SidePanel title={i.code} subtitle={i.name} narrow onClose={onClose} footer={(
      <>
        {/* Not when what is on its way already brings it back above the reorder level. */}
        {bought && short && left <= i.rop && can.buy && <Link href={`/orders/po/new?item=${code}`} className={btnCls}>Raise PO</Link>}
        {parts && state.key === "Short" && (
          <Form action={flag} className="inline">
            <input type="hidden" name="code" value={i.code} /><input type="hidden" name="back" value={sectionHref(store.key, "stock")} />
            <input type="hidden" name="what" value={`${i.code} is short ${amount(-left)} for ${po ?? "orders due"} in the next ${SHELF_DAYS} days (${amount(i.have)} in ${store.label}, ${amount(i.other)} in ${twin}).`} />
            <button className={btnCls}>Tell the planner</button>
          </Form>
        )}
        {parts && can.release && ((store.kind === "WIP" && i.need > i.other) || state.key === "Rest is in WIP") && <Link href={sectionHref("wip", "send")} className={state.key === "Short" ? btnSecondaryCls : btnCls}>Release from WIP</Link>}
        {store.kind === "FG" && can.dispatch && state.key === "Covers orders" && <Link href="/orders?new=dispatch" className={btnCls}>Plan a dispatch</Link>}
        {can.move && i.bins.length > 0 && <Link href={`${bins}&move=1&item=${code}`} className={btnSecondaryCls}>Move stock</Link>}
        {can.count && firstBin && <Link href={`${bins}&bin=${encodeURIComponent(firstBin)}&item=${code}`} className={btnSecondaryCls}>Count</Link>}
        <button type="button" aria-expanded={moves} onClick={() => setMoves(!moves)} className={btnSecondaryCls}>{moves ? "Hide movements" : "See movements"}</button>
      </>
    )}>
      {moves && (
        <Card className="space-y-2">
          <H>Last movements</H>
          {!data ? <p className="text-sm text-ink-3">{error || "Loading…"}</p> : data.moves.length === 0 ? <p className="text-sm text-ink-3">Nothing has moved yet.</p> : (
            <ul className="divide-y divide-line text-sm">{data.moves.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-4 py-2"><span className="min-w-0"><span className="block">{MOVE[m.type] ?? m.type}, bin {m.bin}</span><span className="block text-[13px] text-ink-3">{fmtMoment(Date.parse(m.at))}, <span className="[overflow-wrap:anywhere]">{m.lot}</span></span></span>
                <b className={cn("flex-none font-semibold tabular-nums", m.qty < 0 && "text-danger-ink")}>{m.qty > 0 ? "+" : "−"}{amount(Math.abs(m.qty))}</b></li>
            ))}</ul>
          )}
        </Card>
      )}
      <Card className="space-y-3">
        <div className="flex items-start justify-between gap-3"><H>How much there is</H><StateTag s={state} /></div>
        <dl className="flex flex-wrap gap-x-7 gap-y-2">
          {sums.map(([k, v]) => <div key={k}><dt className="text-[13px] text-ink-3">{k} <Explain word={k} /></dt><dd className="text-xl font-semibold tabular-nums">{v}</dd></div>)}
          <div><dt className="text-[13px] text-ink-3">= Left <Explain word="Left" /></dt><dd className={cn("text-xl font-semibold tabular-nums", left < 0 && "text-danger-ink")}>{left < 0 && "−"}{amount(Math.abs(left))} {i.uom}</dd></div>
        </dl>
        <div className="space-y-0.5 text-[13px] text-ink-2">
          {i.staged > 0 && <p>{amount(i.staged)} {i.uom} of it is still in staging, <Link href={sectionHref(store.key, "staging")} className="font-semibold text-accent">give it a bin</Link>.</p>}
          {i.atQc > 0 && <p>{amount(i.atQc)} {i.uom} more is with QA and not counted here.</p>}
          {store.kind === "WIP" && <p>Release it to FG or send it for assembly. The pre-dispatch inspection comes after packing.</p>}
          {i.pdi > 0 && store.kind !== "WIP" && <p>{amount(i.pdi)} {i.uom} of it is waiting for the pre-dispatch inspection.</p>}
          {i.today > 0 && <p>Today&apos;s machine plan takes {amount(i.today)} {i.uom}, which leaves {amount(i.have - i.today)}.</p>}
          {bought && i.max > 0 && <p>Minimum {amount(i.min)}, reorder at {amount(i.rop)}, maximum {amount(i.max)}.</p>}
        </div>
      </Card>

      <Card className="space-y-2">
        <H note={data ? String(lots.length) : undefined}>Lots, oldest first</H>
        {!data ? <p role="status" className={cn("text-sm", error ? "text-danger-ink" : "text-ink-3")}>{error || "Loading…"}</p> : lots.length === 0 ? <p className="text-sm text-ink-3">None in a bin.</p> : (
          <ul className="divide-y divide-line text-sm">
            {(all ? lots : lots.slice(0, 4)).map((l, n) => (
              <li key={l.lotNumber} className="flex items-start justify-between gap-4 py-2">
                <span className="min-w-0">
                  <Mono className="[overflow-wrap:anywhere]">{l.lotNumber}</Mono>
                  <span className="block text-[13px] text-ink-3">{l.bins.map((b, k) => <span key={b}>{k > 0 && ", "}<Link href={`${bins}&bin=${encodeURIComponent(b)}`} className="font-medium text-accent hover:underline">{b}</Link></span>)}, received {fmtDate(l.received)}{l.make ? `, make ${l.make}` : ""}{n === 0 && lots.length > 1 ? ", use this one first" : ""}</span>
                  {(l.source || l.reason) && <span className="block text-[13px] text-ink-2">{[l.source && returnSourceLabel(l.source), l.reason].filter(Boolean).join(": ")}</span>}
                  {(l.report || l.pod) && <span className="block text-[13px] text-ink-2">{[l.report && `QA report ${l.report}`, l.pod && `POD ${l.pod}`].filter(Boolean).join(", ")}</span>}
                  {l.madeFor && <span className="block text-[13px] text-ink-2">Made for {can.demand ? <Link href={`/demand?q=${encodeURIComponent(l.madeFor.q)}`} className="font-medium text-accent hover:underline">{l.madeFor.text}</Link> : l.madeFor.text}</span>}
                </span>
                <span className="flex-none text-right"><b className="font-semibold tabular-nums">{amount(l.qty)} {i.uom}</b>{QC[l.qc] && <span className="mt-1 block"><Badge tone={QC[l.qc].tone}>{QC[l.qc].label}</Badge></span>}</span>
              </li>
            ))}
          </ul>
        )}
        {lots.length > 4 && <button type="button" onClick={() => setAll(!all)} className={more}>{all ? "Show fewer" : `Show all ${lots.length}`}</button>}
      </Card>

      {bought && (
        <Card className="space-y-2">
          <H>Deliveries coming</H>
          {i.deliveries.length === 0 ? <p className="text-sm text-ink-3">Nothing on order.</p> : (
            <ul className="divide-y divide-line text-sm">{i.deliveries.map((d, n) => (
              <li key={n} className="flex items-start justify-between gap-4 py-2"><span><Mono>{d.poNumber}</Mono><span className="block text-[13px] text-ink-3">{d.supplier}</span></span>
                <span className="flex-none text-right"><b className="font-semibold tabular-nums">{amount(d.qty)} {i.uom}</b><span className={cn("block text-[13px]", d.due && d.due < today ? "text-danger-ink" : "text-ink-3")}>{d.due ? `${d.due < today ? "was due" : "due"} ${fmtDate(d.due)}` : "no date"}</span></span></li>
            ))}</ul>
          )}
        </Card>
      )}

      <Card className="space-y-2">
        <H note={`next ${SHELF_DAYS} days`}>Who needs it</H>
        {i.why.length === 0 ? <p className="text-sm text-ink-3">No open order needs it.</p> : parts ? (
          <ul className="divide-y divide-line text-sm">{i.why.map((u, n) => (
            <li key={n} className="flex items-start justify-between gap-4 py-2"><span><Mono>{u.po ?? "No PO number"}</Mono><span className="block text-[13px] text-ink-3">{u.customer}</span></span>
              <span className="flex-none text-right"><b className="font-semibold tabular-nums">{amount(u.qty)} {i.uom}</b>{u.due && <span className={cn("block text-[13px]", u.due < today ? "text-danger-ink" : "text-ink-3")}>{u.due < today ? "was due" : "due"} {fmtDate(u.due)}</span>}</span></li>
          ))}</ul>
        ) : <WhyList uses={i.why} uom={i.uom} today={today} />}
      </Card>
    </SidePanel>
  );
}
