import Link from "next/link";
import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { storeOfLocation, type StoreDef } from "@/lib/stores";
import { itemType } from "@/lib/item-types";
import { matches } from "@/lib/url";
import { stockByItem } from "@/server/services/stock";
import { storeHoldings } from "@/server/services/stores";
import { SearchBar } from "@/components/search-bar";
import { Flash } from "@/components/flash";
import { Badge, Card, Chip, Chips, MinMaxBar, Mono, ScrollArea } from "@/components/ui";
import type { HomeUser } from "@/components/home/types";

const STATUS = {
  RED: { label: "Below min", color: "#B42318", fg: "text-danger" },
  YELLOW: { label: "Near ROP", color: "#E0A526", fg: "text-warn-ink" },
  GREEN: { label: "Optimal", color: "#1E7A46", fg: "text-ok" },
} as const;
type Status = keyof typeof STATUS;
const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

export interface StockSearch { status?: string; cat?: string; q?: string; error?: string; ok?: string }

/** A store's stock. Bought stores (RM, consumables, packaging, regrind) against Min / ROP; WIP and FG part by part with their lots. */
export async function StockSection({ user, store, sp }: { user: HomeUser; store: StoreDef; sp: StockSearch }) {
  const search = sp.q?.trim() || undefined;
  const base = `/stock?store=${store.key}`;
  const scan = { mode: "locate" as const, title: "Scan a lot, box or bin", hint: "A bin label opens that bin; a lot tag or box label opens the bin it is in." };
  if (store.kind === "WIP" || store.kind === "FG") return <PartsStock user={user} store={store} sp={sp} search={search} scan={scan} />;

  const [rows, balances] = await Promise.all([
    stockByItem(),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE" } }, select: { location: true, lot: { select: { itemId: true } } } }),
  ]);
  const where = new Map<string, Set<string>>();
  for (const b of balances) {
    if (storeOfLocation(b.location) !== store.kind) continue;
    (where.get(b.lot.itemId) ?? where.set(b.lot.itemId, new Set()).get(b.lot.itemId)!).add(b.location.code);
  }
  // Type chips inside the store (RM: resin, masterbatch, BOPs ...), only when it keeps more than one kind.
  const cats = store.categories.filter((c) => rows.some((r) => r.category === c));
  const cat = cats.includes(sp.cat ?? "") ? sp.cat! : "";
  const st: Status | "ALL" = sp.status === "RED" || sp.status === "YELLOW" || sp.status === "GREEN" ? sp.status : "ALL";
  const q = (over: { status?: string; cat?: string }) => {
    const p = new URLSearchParams({ store: store.key });
    if (search) p.set("q", search);
    const s2 = over.status ?? (st === "ALL" ? "" : st), c2 = over.cat ?? cat;
    if (s2) p.set("status", s2);
    if (c2) p.set("cat", c2);
    return `/stock?${p}`;
  };
  const inStore = rows.filter((r) => store.categories.includes(r.category) && (!cat || r.category === cat) && matches(search, r.code, r.name, r.category));
  const count = (s: Status) => inStore.filter((r) => r.status === s).length;
  const shown = inStore.filter((r) => st === "ALL" || r.status === st)
    .sort((a, b) => ["RED", "YELLOW", "GREEN"].indexOf(a.status) - ["RED", "YELLOW", "GREEN"].indexOf(b.status) || a.code.localeCompare(b.code));
  const canBuy = canView(user, "orders") && can(user, "po.manage");

  return (
    <div className="space-y-4">
      <Flash error={sp.error} ok={sp.ok} />
      <SearchBar q={search} scan={scan} placeholder={`Search the ${store.name.toLowerCase()}`} keep={{ store: store.key, status: st === "ALL" ? undefined : st, cat: cat || undefined }} clearHref={q({})} />
      <Chips chips={[
        { href: q({ status: "" }), label: "All", n: inStore.length, active: st === "ALL" },
        ...(["RED", "YELLOW", "GREEN"] as const).map((s) => ({ href: q({ status: s }), label: STATUS[s].label, n: count(s), active: st === s })),
      ]} />
      {cats.length > 1 && <Chips chips={[{ href: q({ cat: "" }), label: "Every type", active: !cat }, ...cats.map((c) => ({ href: q({ cat: c }), label: itemType(c).name, active: c === cat }))]} />}
      <p className="text-xs text-ink-3">{shown.length} item{shown.length === 1 ? "" : "s"} · bar = on hand, black tick = minimum · lowest first</p>
      <ScrollArea label={`${store.name} stock`}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((r) => {
            const bins = [...(where.get(r.itemId) ?? [])].sort();
            const s = STATUS[r.status as Status];
            return (
              <article key={r.itemId} className="space-y-2 rounded-[14px] bg-white p-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Chip>{itemType(r.category).tag}</Chip>
                    <span className="truncate font-semibold">{r.name}</span>
                  </span>
                  <Mono className="flex-none text-sm">{n(r.onHand)} {r.uom}</Mono>
                </div>
                <MinMaxBar value={r.onHand} min={r.minStock} max={r.maxStock} color={s.color} />
                <div className="flex items-center justify-between gap-2 text-xs text-ink-3">
                  <span><Mono>{r.code}</Mono> · Min {n(r.minStock)} · ROP {n(r.reorderPoint)} · Max {n(r.maxStock)}</span>
                  <span className={`font-bold ${s.fg}`}>{s.label}</span>
                </div>
                <div className="flex flex-col gap-0.5 text-xs text-ink-2">
                  <span>Stored in <Mono>{bins.length ? bins.join(", ") : "—"}</Mono></span>
                  {r.pendingQc > 0 && <span>Awaiting QC <Mono>{n(r.pendingQc)}</Mono> {r.uom}</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {bins.length > 0 && (
                    <Link href={`${base}&view=bins&item=${encodeURIComponent(r.code)}`} className="flex min-h-9 items-center rounded-[10px] border border-border bg-[#f4f3ef] px-3 text-[13px] font-semibold">Show on bin map</Link>
                  )}
                  {r.status !== "GREEN" && store.kind !== "REGRIND" && canBuy && (
                    <Link href={`/orders/po/new?item=${encodeURIComponent(r.code)}`} className={`flex min-h-9 items-center rounded-[10px] px-3 text-[13px] font-semibold ${r.status === "RED" ? "bg-danger-bg text-danger" : "bg-warn-bg text-warn-ink"}`}>
                      {r.status === "RED" ? "Raise PO" : "Reorder"}
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
          {shown.length === 0 && <Card><Badge tone="ok">All clear</Badge><p className="mt-2 text-sm text-ink-3">No items match this filter.</p></Card>}
        </div>
      </ScrollArea>
    </div>
  );
}

async function PartsStock({ store, sp, search, scan }: {
  user: HomeUser; store: StoreDef; sp: StockSearch; search?: string; scan: { mode: "locate"; title: string; hint: string };
}) {
  const rows = (await storeHoldings(store.kind)).filter((r) => matches(search, r.code, r.name, ...r.lots.map((l) => l.lotNumber)));
  const total = rows.reduce((a, r) => a + r.qty, 0);
  return (
    <div className="space-y-4">
      <Flash error={sp.error} ok={sp.ok} />
      <SearchBar q={search} scan={scan} placeholder="Search part or lot" keep={{ store: store.key }} clearHref={`/stock?store=${store.key}`} />
      <p className="text-xs text-ink-3">{rows.length} part{rows.length === 1 ? "" : "s"} · {n(total)} pcs in the {store.name.toLowerCase()}</p>
      {rows.length === 0 && <Card><p className="text-sm text-ink-3">{search ? "Nothing matches." : `The ${store.name.toLowerCase()} is empty.`}</p></Card>}
      <ScrollArea label={`${store.name} stock`}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => {
            const pending = r.lots.filter((l) => l.pdi === "PENDING" || l.pdi === "HOLD").reduce((a, l) => a + l.qty, 0);
            const boxed = r.lots.reduce((a, l) => a + l.boxed, 0);
            return (
              <article key={r.itemId} className="space-y-1.5 rounded-[14px] bg-white p-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5"><Chip>{store.label}</Chip><span className="truncate font-semibold">{r.name}</span></span>
                  <Mono className="flex-none text-sm">{n(r.qty)} pcs</Mono>
                </div>
                <div className="text-xs text-ink-3"><Mono>{r.code}</Mono> · {r.lots.length} lot{r.lots.length === 1 ? "" : "s"} · oldest {r.lots[0]?.receivedAt.toISOString().slice(0, 10)}</div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {pending > 0 && <Badge tone="warn">{n(pending)} waiting PDI</Badge>}
                  {boxed > 0 && <Badge tone="info">{n(boxed)} boxed</Badge>}
                </div>
                <div className="text-xs text-ink-2">In <Mono>{[...new Set(r.lots.flatMap((l) => l.bins))].sort().join(", ")}</Mono></div>
                <Link href={`/stock?store=${store.key}&view=bins&item=${encodeURIComponent(r.code)}`} className="inline-flex min-h-9 items-center text-[13px] font-semibold text-accent">Show on bin map</Link>
              </article>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
