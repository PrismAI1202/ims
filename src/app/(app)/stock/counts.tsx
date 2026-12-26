import Link from "next/link";
import { CountSheet } from "@/components/count-sheet";
import { db } from "@/server/db";
import { can } from "@/server/auth/permissions";
import { storeOfCategory, storeOfLocation, type StoreDef } from "@/lib/stores";
import { btnCls, btnDangerCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Badge, Mono } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { HomeUser } from "@/components/home/types";
import { decideSheet, confirmSheet, saveSheet, startSheet } from "./count-actions";

// Stock counts on the bin map, as in the design: a bin's count happens in the selected-bin panel beside the grid. Counting needs
// stock.count, and whoever counts confirms the change themselves. A count sent for approval under the old rule still shows its differences,
// for someone with stock.adjust to confirm or drop.

const fmt = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString("en-IN");

/** The counts of this store's bins (and of staging lots of its items) still open or waiting: one chip per bin, to open it. */
export async function CountsStrip({ user, store, base }: { user: HomeUser; store: StoreDef; base: string }) {
  if (!can(user, "stock.count") && !can(user, "stock.adjust")) return null;
  const counts = await db.stockCount.findMany({
    where: { status: { in: ["OPEN", "SUBMITTED"] } }, orderBy: { createdAt: "asc" },
    select: { id: true, countNumber: true, status: true, location: true, lines: { select: { lot: { select: { item: { select: { category: true } } } } } } },
  });
  const mine = counts.filter((c) => c.location.type === "STAGING"
    ? c.lines.some((l) => storeOfCategory(l.lot.item.category) === store.kind)
    : storeOfLocation(c.location) === store.kind);
  if (mine.length === 0) return null;
  const toDecide = mine.filter((c) => c.status === "SUBMITTED"), counting = mine.filter((c) => c.status === "OPEN");
  const chip = (c: (typeof mine)[number]) => (
    <Link key={c.id} href={`${base}&bin=${encodeURIComponent(c.location.code)}`} scroll={false}
      className={cn("rounded-md px-2 py-1 font-mono text-xs font-semibold", c.status === "SUBMITTED" ? "bg-danger-bg text-danger-ink" : "bg-info-bg text-info-ink")}>
      {c.location.code}
    </Link>
  );
  return (
    <div id="counts" className="flex scroll-mt-4 flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] bg-canvas px-3 py-2 text-[13px]">
      <span className="font-semibold">Stock counts</span>
      {toDecide.length > 0 && <span className="flex flex-wrap items-center gap-1.5"><span className="text-ink-2">To confirm: {toDecide.length}</span>{toDecide.map(chip)}</span>}
      {counting.length > 0 && <span className="flex flex-wrap items-center gap-1.5"><span className="text-ink-2">Counting: {counting.length}</span>{counting.map(chip)}</span>}
    </div>
  );
}

/** The selected bin's count, in its panel: the sheet to fill in, the decision to take, or "Count this bin". */
export async function BinCount({ user, location, back }: {
  user: HomeUser; location: { id: string; code: string; type: string }; back: string;
}) {
  const counting = can(user, "stock.count"), approving = can(user, "stock.adjust");
  const c = await db.stockCount.findFirst({
    where: { locationId: location.id, status: { in: ["OPEN", "SUBMITTED"] } },
    include: { lines: { include: { lot: { include: { item: true } } }, orderBy: { lot: { lotNumber: "asc" } } } },
  });
  const box = "space-y-3 rounded-lg border border-info-ink bg-surface p-3";

  if (!c) {
    if (!counting || location.type === "ASSEMBLY") return null;
    return (
      <Form action={startSheet}>
        <input type="hidden" name="bin" value={location.code} /><input type="hidden" name="back" value={back} />
        <button className={btnSecondaryCls}>Count this bin</button>
      </Form>
    );
  }

  if (c.status === "OPEN") {
    if (!counting) return <p className="rounded-lg bg-info-bg px-3 py-2 text-xs text-info-ink">{c.countNumber}: this bin is being counted.</p>;
    return (
      <CountSheet id={c.id} number={c.countNumber} bin={location.code} back={back} save={saveSheet} confirm={confirmSheet}
        lines={c.lines.map((l) => ({ lot: l.lot.lotNumber, code: l.lot.item.code, uom: l.lot.item.uom, system: Number(l.systemQty), counted: l.countedQty === null ? null : Number(l.countedQty) }))} />
    );
  }

  // Sent for approval under the old rule: the differences, to confirm or drop.
  const counter = c.countedById ? await db.user.findUnique({ where: { id: c.countedById }, select: { name: true } }) : null;
  const diffs = c.lines.map((l) => ({ l, delta: Number(l.countedQty ?? 0) - Number(l.systemQty) })).filter((x) => Math.abs(x.delta) > 1e-9);
  return (
    <div className={box}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Count <Mono>{location.code}</Mono>, not confirmed yet</p>
        <Badge tone={diffs.length ? "warn" : "ok"}>{diffs.length ? `${diffs.length} difference${diffs.length === 1 ? "" : "s"}` : "No differences"}</Badge>
      </div>
      <p className="text-xs text-ink-3">{c.countNumber} · {c.lines.length} lot{c.lines.length === 1 ? "" : "s"} counted{counter?.name ? ` by ${counter.name}` : ""}</p>
      {diffs.map(({ l, delta }) => (
        <div key={l.id} className="flex items-baseline justify-between gap-2 text-xs">
          <span className="flex flex-col"><Mono className="text-[13px] text-ink">{l.lot.lotNumber}</Mono><span className="text-ink-3">{l.lot.item.code} · system {fmt(Number(l.systemQty))}, counted {fmt(Number(l.countedQty ?? 0))}</span></span>
          <Mono className={cn("font-semibold", delta < 0 ? "text-danger-ink" : "text-ok-ink")}>{delta > 0 ? "+" : ""}{fmt(delta)} {l.lot.item.uom}</Mono>
        </div>
      ))}
      {approving ? (
        <Form action={decideSheet} className="space-y-2">
          <input type="hidden" name="back" value={back} /><input type="hidden" name="id" value={c.id} />
          <label className="block text-xs">Remark <span className="text-ink-3">(needed to drop it)</span><input name="note" className={inputCls} /></label>
          <div className="flex flex-wrap gap-2">
            <button name="decision" value="approve" className={btnCls}>Confirm and change stock</button>
            <button name="decision" value="reject" className={btnDangerCls}>Drop this count</button>
          </div>
        </Form>
      ) : <p className="text-xs text-ink-3">The store incharge confirms or drops it. The stock is unchanged until then.</p>}
    </div>
  );
}
