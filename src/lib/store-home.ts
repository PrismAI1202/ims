import type { Tone } from "@/components/ui/tones";

// The store incharge's Home: six KPI tiles, three store-stock cards (FG, WIP, RM) and quick actions. Pure: the loader
// (server/services/store-home.ts) gathers stock, the BOMs and the next 7 days of the machine plan; this does the sums.

export interface StoreKpi { key: string; label: string; value: string; sub: string; tone: Tone; needsYou: boolean; href: string }

const n = (x: number) => Math.round(x).toLocaleString("en-IN");
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

// ───────── Material a plan needs ─────────

export interface BomIn {
  cavities: number; partWeightG: number; runnerWeightG: number;
  lines: { itemId: string; kind: string; pct: number | null; qtyPerPart: number | null }[];
}

/** Material to make `parts` on this BOM: the blend by weight (parts and their share of runner), inserts and packing per part. Same sums as MRP. */
export function materialFor(bom: BomIn, parts: number): Map<string, number> {
  const out = new Map<string, number>();
  if (!(parts > 0)) return out;
  const shots = Math.ceil(parts / Math.max(bom.cavities, 1));
  const kg = (shots * (bom.cavities * bom.partWeightG + bom.runnerWeightG)) / 1000;
  for (const l of bom.lines) {
    const blend = l.kind === "RESIN" || l.kind === "MASTERBATCH" || l.kind === "REGRIND";
    const q = blend ? (kg * (l.pct ?? 0)) / 100 : (l.qtyPerPart ?? 0) * parts;
    if (q > 0) out.set(l.itemId, (out.get(l.itemId) ?? 0) + q);
  }
  return out;
}

// ───────── KPI tiles ─────────

export interface RmItem { itemId: string; uom: string; onHand: number; minStock: number; reorderPoint: number }

export interface StoreKpiInputs {
  rm: RmItem[];                       // every active item of the RM, consumables and packaging stores
  todayNeed: Map<string, number>;     // material today's machine plan needs, by item
  wipPos: number;                     // customer POs due in 7 days whose parts are in WIP and short in FG
  mrToIssue: number;                  // material requests (MR slips) not fully issued
  slipsOut: number;                   // issue slips with material still at the machines
  staging: { qc: number; store: number; rejected: number };
  mrOldestMin?: number;               // minutes the oldest open MR slip has waited
  slipsOutBy?: { label: string; n: number }[]; // lines still out, by store ("RM", "PKG")
  stagingBy?: { key: string; label: string; n: number }[]; // lots in staging, by store
  stagingLate?: number;               // lots in staging for over a day
}

const mins = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d`);

export function buildStoreKpis(inp: StoreKpiInputs): StoreKpi[] {
  const total = inp.rm.length;
  const low = inp.rm.filter((i) => i.onHand <= i.reorderPoint);
  const belowMin = inp.rm.filter((i) => i.onHand < i.minStock).length;
  const kg = inp.rm.filter((i) => i.uom === "KG").reduce((a, i) => a + i.onHand, 0);
  const after = inp.rm.filter((i) => i.onHand - (inp.todayNeed.get(i.itemId) ?? 0) <= i.reorderPoint);
  const newlyLow = after.length - low.length;
  const usedToday = inp.rm.filter((i) => (inp.todayNeed.get(i.itemId) ?? 0) > 0).length;
  const stagingTotal = inp.staging.qc + inp.staging.store + inp.staging.rejected;

  return [
    {
      key: "rm-stock", label: "RM · at or under ROP", value: `${pct(low.length, total)}%`, href: belowMin ? "/stock?store=rm&status=RED" : "/stock?store=rm&status=YELLOW",
      sub: `${n(low.length)} of ${n(total)} items${belowMin ? ` · ${n(belowMin)} below min` : ""} · ${n(kg)} kg on hand`,
      tone: belowMin ? "danger" : low.length ? "warn" : "ok", needsYou: belowMin > 0,
    },
    {
      key: "rm-after-today", label: "RM · after today's issues", value: `${pct(after.length, total)}%`, href: "/stock?store=rm&view=stock",
      sub: usedToday ? `${n(after.length)} items under ROP${newlyLow > 0 ? ` · +${n(newlyLow)} item${newlyLow === 1 ? "" : "s"} vs now` : " · same as now"}` : "Nothing on today's machine plan",
      tone: newlyLow > 0 ? "danger" : after.length ? "warn" : "ok", needsYou: newlyLow > 0,
    },
    {
      key: "wip-release", label: "WIP · POs to release", value: n(inp.wipPos), href: "/stock?store=wip&view=send",
      sub: inp.wipPos ? "Customer POs due in 7 days waiting on parts in WIP" : "Nothing due is held in WIP",
      tone: inp.wipPos ? "danger" : "ok", needsYou: inp.wipPos > 0,
    },
    {
      key: "mr", label: "MR slips · to approve", value: n(inp.mrToIssue), href: "/issue-desk",
      sub: inp.mrToIssue ? `For the production line${inp.mrOldestMin !== undefined ? ` · oldest ${mins(inp.mrOldestMin)}` : ""}` : "Every MR slip is issued",
      tone: inp.mrToIssue ? "danger" : "ok", needsYou: inp.mrToIssue > 0,
    },
    {
      key: "slips", label: "Issue slips · returns", value: n(inp.slipsOut), href: "/issue-desk?tab=returns",
      sub: !inp.slipsOut ? "Nothing out at the machines"
        : inp.slipsOutBy?.length ? `${inp.slipsOutBy.map((b) => `${n(b.n)} ${b.label}`).join(" · ")} · to check & put away` : "Material still at the machines (open sacks, leftovers)",
      tone: inp.slipsOut ? "warn" : "ok", needsYou: false,
    },
    {
      key: "staging", label: "Staging · pending", value: n(stagingTotal),
      href: `/stock?store=${[...(inp.stagingBy ?? [])].sort((a, b) => b.n - a.n)[0]?.key ?? "rm"}&view=staging`,
      sub: !stagingTotal ? "Staging is clear"
        : inp.stagingBy?.length
          ? [...inp.stagingBy.filter((b) => b.n > 0).map((b) => `${n(b.n)} ${b.label}`), inp.stagingLate ? `${n(inp.stagingLate)} waiting > 1 day` : ""].filter(Boolean).join(" · ")
          : [inp.staging.store && `${n(inp.staging.store)} to count & store`, inp.staging.qc && `${n(inp.staging.qc)} waiting QC`, inp.staging.rejected && `${n(inp.staging.rejected)} to send back`].filter(Boolean).join(" · "),
      tone: inp.staging.store ? "danger" : stagingTotal ? "warn" : "ok", needsYou: inp.staging.store > 0,
    },
  ];
}

// ───────── Store stock cards ─────────

/** One bar: what is needed in the next 7 days, what the store has towards it, and (lighter) what is coming. */
export interface NeedBar { key: string; label: string; sub: string; need: number; have: number; coming: number; uom: string }

export interface PoLineIn { poKey: string; poLabel: string; customer: string; partId: string; partCode: string; due: Date; toShip: number }

/** Credits a per-part pool to lines oldest-due first; returns what each line got. */
function allocate(lines: PoLineIn[], pool: Map<string, number>): Map<PoLineIn, number> {
  const left = new Map(pool);
  const got = new Map<PoLineIn, number>();
  for (const l of [...lines].sort((a, b) => a.due.getTime() - b.due.getTime())) {
    const take = Math.min(l.toShip, Math.max(left.get(l.partId) ?? 0, 0));
    got.set(l, take);
    left.set(l.partId, (left.get(l.partId) ?? 0) - take);
  }
  return got;
}

export interface PoBars { fg: NeedBar[]; wip: NeedBar[]; posToRelease: number; due: number; fgShort: number; wipShort: number }

/** What nothing covers yet: the need less what is there and what is coming. */
export const shortOf = (b: NeedBar) => Math.max(b.need - b.have - b.coming, 0);
/** Shortest first, then as they came (nearest due, or tightest). */
const byShort = (bars: NeedBar[]) => bars.map((b, i) => ({ b, i })).sort((x, y) => shortOf(y.b) - shortOf(x.b) || x.i - y.i).map((x) => x.b);

/**
 * The customer POs due in the next 7 days (overdue included), as bars. FG: finished parts in the FG store, with what sits in WIP
 * as coming. WIP: parts made (WIP + FG), with the moulding planned in the next 7 days as coming. A PO "needs release from WIP"
 * when the FG store can't cover it and WIP holds parts for it.
 */
export function poBars(lines: PoLineIn[], stock: { fg: Map<string, number>; wip: Map<string, number>; assembly?: Map<string, number>; planned: Map<string, number> }, top = 5): PoBars {
  const fgGot = allocate(lines, stock.fg);
  const short = lines.map((l) => ({ ...l, toShip: l.toShip - (fgGot.get(l) ?? 0) }));
  const wipGot = allocate(short, stock.wip);
  const shortAfterWip = short.map((l, i) => ({ ...l, toShip: l.toShip - (wipGot.get(short[i]) ?? 0) }));
  const asmGot = allocate(shortAfterWip, stock.assembly ?? new Map());
  const shortAfterAsm = shortAfterWip.map((l) => ({ ...l, toShip: l.toShip - (asmGot.get(l) ?? 0) }));
  const planGot = allocate(shortAfterAsm, stock.planned);

  const pos = new Map<string, { label: string; customer: string; due: Date; parts: Set<string>; need: number; fg: number; wip: number; asm: number; plan: number }>();
  lines.forEach((l, i) => {
    const p = pos.get(l.poKey) ?? pos.set(l.poKey, { label: l.poLabel, customer: l.customer, due: l.due, parts: new Set(), need: 0, fg: 0, wip: 0, asm: 0, plan: 0 }).get(l.poKey)!;
    p.parts.add(l.partCode);
    if (l.due < p.due) p.due = l.due;
    p.need += l.toShip;
    p.fg += fgGot.get(l) ?? 0;
    p.wip += wipGot.get(short[i]) ?? 0;
    p.asm += asmGot.get(shortAfterWip[i]) ?? 0;
    p.plan += planGot.get(shortAfterAsm[i]) ?? 0;
  });
  const list = [...pos.entries()].sort((a, b) => a[1].due.getTime() - b[1].due.getTime());
  const day = (d: Date) => d.toISOString().slice(5, 10).split("-").reverse().join("/");
  const sub = (p: (typeof list)[number][1]) => `${p.customer} · ${[...p.parts].slice(0, 2).join(", ")}${p.parts.size > 2 ? ` +${p.parts.size - 2}` : ""} · due ${day(p.due)}`;
  const fg = byShort(list.map(([k, p]) => ({ key: k, label: p.label, sub: sub(p), need: p.need, have: p.fg, coming: p.wip + p.asm, uom: "pcs" })));
  const wip = byShort(list.map(([k, p]) => ({ key: k, label: p.label, sub: sub(p), need: p.need, have: p.fg + p.wip + p.asm, coming: p.plan, uom: "pcs" })));
  return {
    fg: fg.slice(0, top), wip: wip.slice(0, top),
    posToRelease: list.filter(([, p]) => p.wip > 0 && p.fg < p.need).length,
    due: list.length, fgShort: fg.filter((b) => shortOf(b) > 0).length, wipShort: wip.filter((b) => shortOf(b) > 0).length,
  };
}

export interface MaterialIn { itemId: string; code: string; name: string; uom: string; onHand: number; onOrder: number; need: number; forParts: string[] }

/** Materials the next 7 days of the plan need, shortest first (then tightest): on hand, and (lighter) what raised supplier POs bring. */
export function materialBars(rows: MaterialIn[], top = 6): NeedBar[] {
  return rows
    .filter((r) => r.need > 0)
    .sort((a, b) => Math.max(b.need - b.onHand - b.onOrder, 0) - Math.max(a.need - a.onHand - a.onOrder, 0) || a.onHand / a.need - b.onHand / b.need || b.need - a.need)
    .slice(0, top)
    .map((r) => ({
      key: r.itemId, label: r.code, uom: r.uom, need: r.need, have: r.onHand, coming: r.onOrder,
      sub: `${r.name} · for ${r.forParts.slice(0, 2).join(", ")}${r.forParts.length > 2 ? ` +${r.forParts.length - 2}` : ""}`,
    }));
}
