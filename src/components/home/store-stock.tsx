import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { NeedBar } from "@/lib/store-home";
import { Form } from "@/components/form";
import { flagToPlanner } from "@/app/(app)/stock/actions";
import { Card, Eyebrow, Mono } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { storeHomeData } from "./store-data";

const n = (x: number) => Math.round(x).toLocaleString("en-IN");

const SHORT_BG = "#F4C9C3"; // the part of the need nothing covers yet

/**
 * One bar = what is needed in the next 7 days, always the full width. It fills left to right with what the store has (blue, or green
 * once it covers the need), then what is already coming (grey), and whatever is left is short (red). Hover or focus it for the numbers.
 */
export function NeedBarView({ b, haveLabel, comingLabel }: { b: NeedBar; haveLabel: string; comingLabel: string }) {
  const need = Math.max(b.need, 1);
  const have = Math.min(b.have, b.need);
  const coming = Math.max(Math.min(b.coming, b.need - have), 0);
  const short = Math.max(b.need - have - coming, 0);
  const ok = b.have >= b.need;
  const pct = (x: number) => `${(x / need) * 100}%`;
  const rows: [string, string, string][] = [
    [ok ? "var(--ok)" : "var(--primary)", haveLabel, `${n(b.have)} ${b.uom}`],
    ["#C9CDD3", comingLabel, `${n(b.coming)} ${b.uom}`],
    [SHORT_BG, "short (not covered yet)", `${n(short)} ${b.uom}`],
  ];
  const tip = `${b.label} · needed in 7 days ${n(b.need)} ${b.uom} · ${rows.map(([, l, v]) => `${l} ${v}`).join(" · ")}`;
  return (
    <li className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 truncate"><Mono className="font-semibold text-ink">{b.label}</Mono> <span className="text-ink-3">{b.sub}</span></span>
        <span className={cn("flex-none text-[11px] font-semibold", ok ? "text-ok-ink" : short > 0 ? "text-danger-ink" : "text-warn-ink")}>
          {ok ? "Covered" : short > 0 ? "Short" : "Covered with POs"}
        </span>
      </div>
      <div tabIndex={0} aria-label={tip} title={tip} className="group/bar relative rounded-[5px] outline-offset-2 focus-visible:outline-2">
        <div aria-hidden className="flex h-2.5 overflow-hidden rounded-[5px] bg-surface-sunken">
          <span style={{ width: pct(have), background: rows[0][0] }} />
          <span style={{ width: pct(coming), background: rows[1][0] }} />
          <span style={{ width: pct(short), background: rows[2][0] }} />
        </div>
        <div role="tooltip" aria-hidden
          className="pointer-events-none invisible absolute bottom-full left-1/2 z-30 mb-2 w-60 -translate-x-1/2 rounded-lg bg-ink px-3 py-2 text-[11px] text-white opacity-0 shadow-lg transition-opacity group-hover/bar:visible group-hover/bar:opacity-100 group-focus-visible/bar:visible group-focus-visible/bar:opacity-100">
          <div className="mb-1 font-semibold">{b.label} · needed in 7 days: {n(b.need)} {b.uom}</div>
          {rows.map(([c, l, v]) => (
            <div key={l} className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm" style={{ background: c }} />{l}</span>
              <span className="font-mono">{v}</span>
            </div>
          ))}
          {b.have + b.coming > b.need && <div className="mt-1 opacity-80">Covered, with {n(b.have + b.coming - b.need)} {b.uom} to spare.</div>}
        </div>
      </div>
      <div className="font-mono text-[11px] text-ink-3">
        {n(b.have)} / {n(b.need)} {b.uom}{b.coming > 0 && ` · ${comingLabel} ${n(b.coming)}`}
        {short > 0 && <span className="font-semibold text-danger-ink"> · short {n(short)}</span>}
      </div>
    </li>
  );
}

function StoreCard({ title, sub, href, linkLabel, bars, haveLabel, comingLabel, empty, count, footer }: {
  title: string; sub: string; href: string; linkLabel: string; bars: NeedBar[]; haveLabel: string; comingLabel: string; empty: string;
  count: { n: number; what: string; short: number }; footer?: React.ReactNode;
}) {
  // Nothing to show: one line, not an empty card with a legend.
  if (bars.length === 0) return (
    <Card className="flex min-w-[17rem] flex-1 snap-start flex-wrap items-baseline justify-between gap-x-3 gap-y-1 self-start">
      <p className="text-sm"><b className="font-semibold">{title}</b> <span className="text-ink-3">{empty}</span></p>
      <Link href={href} className="flex items-center gap-0.5 text-xs font-semibold text-accent">{linkLabel} <ChevronRight size={14} aria-hidden /></Link>
    </Card>
  );
  return (
    <Card className="flex min-w-[17rem] flex-1 snap-start flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          <p className="text-xs text-ink-3">{sub}</p>
        </div>
        {count.n > 0 && (
          <span className="flex-none text-xs font-semibold">{count.n} {count.what}{count.short > 0 && <span className="text-danger-ink"> · {count.short} short</span>}</span>
        )}
      </div>
      <ul className="space-y-3">{bars.map((b) => <NeedBarView key={b.key} b={b} haveLabel={haveLabel} comingLabel={comingLabel} />)}</ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={href} className="flex items-center gap-0.5 text-xs font-semibold text-accent">{linkLabel} <ChevronRight size={14} aria-hidden /></Link>
        {footer}
      </div>
      <div className="mt-auto space-y-1 border-t border-line pt-2 text-[11px] text-ink-3">
        <p>Each bar is what the next 7 days need, shortest first. Hover a bar for its numbers.</p>
        <p className="flex flex-wrap gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm bg-primary" />{haveLabel} <span className="opacity-80">(green when it covers the need)</span></span>
          <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm bg-[#C9CDD3]" />{comingLabel}</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm" style={{ background: SHORT_BG }} />short</span>
        </p>
      </div>
    </Card>
  );
}

// Store stock against the next 7 days: a small MRP per store. FG and WIP follow the customer POs due (nearest first), RM the
// materials the machine plan draws (tightest first). The light grey part is what is already on its way.
export async function StoreStock(): Promise<React.ReactNode> {
  const { cards, totals } = await storeHomeData();
  const shortList = totals.rmShort.map((r) => `${r.code} short ${n(r.short)} ${r.uom}`).join(", ");
  return (
    <section className="space-y-2" aria-label="Store stock">
      <Eyebrow>Store stock · next 7 days</Eyebrow>
      <div className="flex snap-x gap-3 overflow-x-auto pb-1 xl:overflow-visible">
        <StoreCard title="FG" sub="Customer POs due: finished parts in the FG store" href="/stock?store=fg&view=stock" linkLabel="FG store"
          count={{ n: totals.posDue, what: `PO${totals.posDue === 1 ? "" : "s"} due`, short: totals.fgShort }}
          bars={cards.fg} haveLabel="in FG" comingLabel="in WIP or at assembly" empty="No customer PO is due in the next 7 days." />
        <StoreCard title="WIP" sub="Customer POs due: parts made, and moulding planned" href="/stock?store=wip&view=send" linkLabel="Release from WIP"
          count={{ n: totals.posDue, what: `PO${totals.posDue === 1 ? "" : "s"} due`, short: totals.wipShort }}
          bars={cards.wip} haveLabel="made (WIP, assembly, FG)" comingLabel="on the machine plan" empty="No customer PO is due in the next 7 days." />
        <StoreCard title="RM · BOP · MB · Consumables · PKG" sub="What the machine plan draws, tightest first" href="/stock?store=rm&view=stock" linkLabel="RM store"
          count={{ n: totals.rmNeeded, what: "needed", short: totals.rmShort.length }}
          bars={cards.rm} haveLabel="on hand" comingLabel="on raised POs" empty="Nothing is on the machine plan for the next 7 days."
          footer={totals.rmShort.length > 0 && (
            <Form action={flagToPlanner} className="inline">
              <input type="hidden" name="code" value={totals.rmShort.length === 1 ? totals.rmShort[0].code : `${totals.rmShort.length} materials`} />
              <input type="hidden" name="what" value={`Short for the next 7 days of the machine plan, after raised POs: ${shortList}.`} />
              <input type="hidden" name="back" value="/dashboard" />
              <button className="rounded-[10px] bg-danger-bg px-3 py-1.5 text-xs font-semibold text-danger-ink">Flag {totals.rmShort.length} to planner</button>
            </Form>
          )} />
      </div>
    </section>
  );
}
