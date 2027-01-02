"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormAction } from "@/lib/action-result";
import type { StageTrack } from "@/lib/staging";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Badge, Card, Mono } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { TypeTag } from "@/components/mrp-table";
import { cn } from "@/components/ui/cn";
import { useSort } from "@/components/use-sort";
import type { SortBy } from "@/lib/sort";

// Staging on the Stores page, in the planner's table: one row per lot with where it is on its way into a bin, how long it has waited
// and the next step. Released lots can be ticked and counted and labelled together.

const n = (x: number) => (Math.round(x * 1000) / 1000).toLocaleString("en-IN");

export interface StagingItem {
  lotNumber: string; from: string; fromSub: string; itemCode: string; itemName: string; category: string; uom: string; qty: number;
  stage: StageTrack; links: (string | null)[]; waiting: { hours: number; label: string; late: boolean };
  next: { kind: "count" | "qc" | "approve" | "rtv" | "wait"; label: string; href?: string };
}

/** The stage track; a step with a link opens its record (the PO, the GRN, the lot's inward QC, Count & label). */
function Track({ t, links }: { t: StageTrack; links: (string | null)[] }) {
  return (
    <span className="flex items-center gap-1" aria-label={`${t.steps[t.at]}: ${t.note}`} title={t.note}>
      {t.steps.map((s, i) => {
        const cls = cn("rounded px-1.5 py-0.5 text-[11px] font-semibold",
          i < t.at ? "bg-ok-bg text-ok-ink" : i === t.at ? (t.blocked ? "bg-danger-bg text-danger-ink" : "bg-warn-bg text-warn-ink") : "bg-surface-sunken text-ink-3");
        const href = links[i];
        return (
        <span key={s} className="flex items-center gap-1">
          {href
            ? <Link href={href} scroll={false} onClick={(e) => e.stopPropagation()} className={cn(cls, "underline decoration-dotted underline-offset-2 hover:decoration-solid")}>{s}</Link>
            : <span className={cls}>{s}</span>}
          {i < t.steps.length - 1 && <span aria-hidden className="text-[10px] text-ink-3">›</span>}
        </span>
        );
      })}
    </span>
  );
}

// Waiting (the default) puts the lot that has waited longest first.
const STAGING_SORT: SortBy<StagingItem> = {
  lot: { of: (r) => r.lotNumber, first: "asc" },
  item: { of: (r) => r.itemCode, first: "asc" },
  qty: { of: (r) => r.qty, first: "desc" },
  stage: { of: (r) => r.stage.at, first: "asc" },
  wait: { of: (r) => r.waiting.hours, first: "desc" },
  next: { of: (r) => r.next.label, first: "asc" },
};

export function StagingTable({ rows, base, canStore }: { rows: StagingItem[]; base: string; canStore: boolean }) {
  const router = useRouter();
  const countable = new Set(rows.filter((r) => r.next.kind === "count").map((r) => r.lotNumber));
  const label = (lots: string[]) => router.push(`${base}&label=${lots.map(encodeURIComponent).join(",")}`, { scroll: false });
  const columns: Column<StagingItem>[] = [
    { key: "lot", header: "Lot · from", card: "code", cell: (r) => <span className="flex flex-col py-1.5"><Mono className="font-semibold">{r.lotNumber}</Mono><span className="text-xs font-normal text-ink-3">{r.from}{r.fromSub ? ` · ${r.fromSub}` : ""}</span></span> },
    {
      key: "item", header: "Item", card: "title",
      cell: (r) => <span className="flex items-center gap-2"><TypeTag category={r.category} /><span className="flex flex-col"><span className="font-semibold">{r.itemCode}</span><span className="max-w-56 truncate text-xs font-normal text-ink-3">{r.itemName}</span></span></span>,
    },
    { key: "qty", header: "Qty", align: "right", card: "meta", cell: (r) => <span className="font-mono">{n(r.qty)} <span className="text-xs text-ink-3">{r.uom}</span></span> },
    { key: "stage", header: "Stage", card: "meta", cell: (r) => <Track t={r.stage} links={r.links} /> },
    { key: "wait", header: "Waiting", card: "meta", cell: (r) => <span className={cn(r.waiting.late && "font-semibold text-warn-ink")}>{r.waiting.label}</span> },
    {
      key: "next", header: "Next step", align: "right", card: "badge",
      cell: (r) => r.next.kind === "count" && canStore
        ? <button type="button" onClick={(e) => { e.stopPropagation(); label([r.lotNumber]); }} className={cn(btnCls, "min-h-9! px-3! text-[13px]")}>{r.next.label}</button>
        : r.next.href ? <Link href={r.next.href} onClick={(e) => e.stopPropagation()} className="text-[13px] font-semibold text-accent">{r.next.label} →</Link>
        : <Badge tone={r.next.kind === "rtv" ? "danger" : "warn"}>{r.next.label}</Badge>,
    },
  ];
  const t = useSort(rows, columns, STAGING_SORT, "wait");
  return (
    <>
    {t.picker}
    <DataTable rows={t.sorted} rowId={(r) => r.lotNumber} columns={t.columns} sort={t.sort} caption="Lots in staging" selectable={canStore && countable.size > 0}
      bulk={[{ label: "Count & label selected", primary: true, onRun: (ids) => { const ok = ids.filter((id) => countable.has(id)); if (ok.length) label(ok); } }]}
      labels={{ selected: (k) => `${k} lot${k === 1 ? "" : "s"} selected`, clear: "Clear", selectAll: "Select every lot shown", selectRow: (id) => `Select ${id}` }}
      empty={<p className="p-6 text-center text-sm text-ink-3">Nothing in staging. Received lots and returns wait here until they are counted, labelled and binned.</p>} />
    </>
  );
}

export const COUNT_REASONS = ["Short supplied by supplier", "Damaged in transit", "Excess supplied", "Other…"];

export interface LabelLot {
  lotNumber: string; itemCode: string; itemName: string; category: string; uom: string; qty: number; pack: number;
  supplier: string; make: string | null; receivedAt: string; bins: { code: string; label: string }[]; suggested: string | null;
  /** WIP store: the FG store's bins, for "Release to FG" beside "Put away in WIP" (`bins`). */
  release?: { code: string; label: string }[];
  /** What its BOM adds at assembly: it is put away in WIP first, and can't skip to FG. */ adds?: string;
  /** Moulded parts not boxed yet (WIP store): one label for the whole lot, never split into packs. */
  whole?: boolean;
}

const packsOf = (qty: number, size: number) => (!(qty > 0) ? 0 : !(size > 0) || size >= qty - 1e-9 ? 1 : Math.ceil(qty / size - 1e-9));

/** Count & label: per lot, the count (left empty until it is counted, so nobody confirms the expected figure unread) against the GRN, one label per pack and the bin; a count that differs changes the stock once the person counting ticks that it is right. */
export function CountLabelForm({ lots, back, action }: { lots: LabelLot[]; back: string; action: FormAction }) {
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [packs, setPacks] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [toFg, setToFg] = useState<Record<string, boolean>>({});
  const views = lots.map((l) => {
    const blank = !(counted[l.lotNumber] ?? "").trim(), c = blank ? 0 : Number(counted[l.lotNumber]), size = l.whole ? c : Number(packs[l.lotNumber] ?? l.pack);
    const diff = blank ? 0 : Math.round((c - l.qty) * 1000) / 1000;
    const k = packsOf(c, size);
    const full = size > 0 && size < c ? Math.floor((c + 1e-9) / size) : 0;
    const rest = Math.round((c - full * size) * 1000) / 1000;
    const split = k <= 1 ? `1 label of ${n(c)} ${l.uom}` : `${full} × ${n(size)}${rest > 1e-9 ? ` + 1 × ${n(rest)}` : ""} ${l.uom}`;
    return { l, c, size, diff, k, split, blank };
  });
  const labels = views.reduce((a, v) => a + v.k, 0);
  const toCount = views.filter((v) => v.blank).length;
  const changes = views.filter((v) => v.diff !== 0).length;
  const first = views.find((v) => v.k > 0);

  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="back" value={back} />
      {views.map(({ l, c, size, diff, k, split, blank }) => (
        <Card key={l.lotNumber} className="space-y-3">
          <input type="hidden" name="lotNumber" value={l.lotNumber} />
          <div className="flex flex-wrap items-start justify-between gap-2">
            <span className="flex items-center gap-2.5">
              <TypeTag category={l.category} />
              <span className="flex flex-col"><span className="font-semibold">{l.itemCode} <span className="font-normal text-ink-3">{l.itemName}</span></span>
                <span className="text-xs text-ink-3"><Mono>{l.lotNumber}</Mono> · {l.supplier}{l.make ? ` · make ${l.make}` : ""}</span></span>
            </span>
            <Badge tone={blank ? "neutral" : diff === 0 ? "ok" : diff < 0 ? "danger" : "warn"}>{blank ? "Not counted yet" : diff === 0 ? "Matches" : diff < 0 ? `Short ${n(-diff)} ${l.uom}` : `Excess ${n(diff)} ${l.uom}`}</Badge>
          </div>
          {l.release && (
            <div role="radiogroup" aria-label={`Where ${l.lotNumber} goes`} className="grid max-w-md grid-cols-2 gap-1 rounded-xl bg-canvas p-1">
              {([[false, "Put away in WIP"], [true, "Release to FG"]] as const).map(([fg, text]) => (
                <button key={text} type="button" role="radio" aria-checked={!!toFg[l.lotNumber] === fg} disabled={fg && !l.release?.length}
                  onClick={() => setToFg((s) => ({ ...s, [l.lotNumber]: fg }))}
                  className={`min-h-10 cursor-pointer rounded-lg px-2 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${!!toFg[l.lotNumber] === fg ? "bg-white text-ink shadow-sm" : "text-ink-2 hover:text-ink"}`}>
                  {text}
                </button>
              ))}
            </div>
          )}
          {l.adds && <p className="text-[13px] text-ink-2">Goes to assembly next, for {l.adds}. Put it away in WIP, then send it from Release.</p>}
          <div className="grid gap-3 md:grid-cols-4">
            <div className="text-[13px] font-semibold">Expected<div className="mt-1 flex min-h-11 items-center font-mono font-normal">{n(l.qty)} {l.uom}</div></div>
            <label className="text-[13px] font-semibold">Counted ({l.uom})
              <input name={`counted_${l.lotNumber}`} type="number" step="any" min="0" required inputMode="decimal" value={counted[l.lotNumber] ?? ""}
                onChange={(e) => setCounted((s) => ({ ...s, [l.lotNumber]: e.target.value }))} className={`${inputCls} font-mono`} />
            </label>
            {l.whole ? (
              <div className="text-[13px] font-semibold">Label<input type="hidden" name={`pack_${l.lotNumber}`} value={c > 0 ? String(c) : "1"} />
                <div className="mt-1 flex min-h-11 items-center font-normal text-ink-3">One for the lot, not boxed yet</div></div>
            ) : (
              <label className="text-[13px] font-semibold">Pack size per label
                <input name={`pack_${l.lotNumber}`} type="number" step="any" min="0.001" required value={packs[l.lotNumber] ?? String(l.pack)}
                  onChange={(e) => setPacks((s) => ({ ...s, [l.lotNumber]: e.target.value }))} className={`${inputCls} font-mono`} />
              </label>
            )}
            <label className="text-[13px] font-semibold">{toFg[l.lotNumber] ? "FG bin" : "Put away in"}
              <select key={toFg[l.lotNumber] ? "fg" : "own"} name={`bin_${l.lotNumber}`} required defaultValue={toFg[l.lotNumber] ? l.release?.[0]?.code : l.suggested ?? undefined} className={inputCls}>
                {(toFg[l.lotNumber] ? l.release ?? [] : l.bins).map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
              </select>
            </label>
          </div>
          {k > 0 && (
            <p className="text-xs text-ink-3">{k} label{k === 1 ? "" : "s"}: {split}.{k > 1 ? " The lot is split into packs, each with its own lot number, traced back to this one." : ""}</p>
          )}
          {diff !== 0 && (
            <div className="space-y-2 rounded-[10px] bg-warn-bg px-3 py-2 text-warn-ink">
              <p className="text-[13px] font-semibold">The system has {n(l.qty)} {l.uom} and you counted {n(c)}. {c > 0 ? `The stock will change to ${n(c)} ${l.uom}, and that is put away.` : "The lot will be taken out of stock."}</p>
              <label className="block text-[13px] font-semibold">Reason for difference
                <select name={`reason_${l.lotNumber}`} required value={reasons[l.lotNumber] ?? ""} onChange={(e) => setReasons((s) => ({ ...s, [l.lotNumber]: e.target.value }))} className={`${inputCls} bg-surface font-normal`}>
                  <option value="" disabled>Pick one</option>
                  {COUNT_REASONS.map((r) => <option key={r}>{r}</option>)}
                </select>
              </label>
              {reasons[l.lotNumber] === "Other…" && <label className="block text-[13px] font-semibold">Say why<input name={`reasonNote_${l.lotNumber}`} required minLength={3} maxLength={200} className={`${inputCls} bg-surface font-normal`} /></label>}
              <label key={c} className="flex min-h-11 items-center gap-2.5 text-[13px] font-semibold">
                <input type="checkbox" name={`confirm_${l.lotNumber}`} required className="size-5 flex-none" />
                Yes, {n(c)} {l.uom} is right. Change the stock.
              </label>
            </div>
          )}
          {(toFg[l.lotNumber] ? l.release ?? [] : l.bins).length === 0 && <p className="text-sm text-danger-ink">{toFg[l.lotNumber] ? "The FG store" : "This store"} has no bins yet. Add a rack under Bins · Edit layout.</p>}
          {size > 0 && size < c && k > 200 && <p className="text-sm text-danger-ink">That is {k} labels; use a bigger pack size.</p>}
        </Card>
      ))}

      {first && (
        <Card className="space-y-2">
          <h3 className="text-sm font-semibold">Label preview</h3>
          <div className="mx-auto w-64 space-y-1 rounded-md border-2 border-ink bg-white p-3 text-center text-black">
            <div className="font-mono text-base font-semibold">{first.k > 1 ? `${first.l.lotNumber}-P01` : first.l.lotNumber}</div>
            <div aria-hidden className="mx-auto h-10 w-48 bg-[repeating-linear-gradient(90deg,#000_0_2px,transparent_2px_4px,#000_4px_5px,transparent_5px_8px)]" />
            <div className="text-sm font-semibold">{first.l.itemCode}{first.k > 1 ? " · pack 1" : ""}</div>
            <div className="text-xs">{n(first.k > 1 ? Math.min(first.size, first.c) : first.c)} {first.l.uom} · {first.l.receivedAt.slice(0, 10)} · {first.l.supplier}{first.l.make ? ` · ${first.l.make}` : ""}</div>
          </div>
        </Card>
      )}

      <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface p-4 md:-bottom-6 md:-mx-6 md:-mb-6 md:px-6">
        <span className="mr-auto text-sm">{lots.length} lot{lots.length === 1 ? "" : "s"}{changes > 0 && `, stock changes for ${changes}`}</span>
        <button className={`${btnCls} disabled:opacity-50`} disabled={toCount > 0}>{toCount > 0 ? (lots.length === 1 ? "Enter your count first" : `${toCount} lot${toCount === 1 ? "" : "s"} still to count`) : labels > 0 ? `Generate ${labels} label${labels === 1 ? "" : "s"} & put away` : "Take out of stock"}</button>
      </div>
    </Form>
  );
}
