import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { assemblyLots } from "@/lib/assembly-lots";
import type { AssemblyPart } from "@/lib/assembly-parts";
import { SHELF_DAYS } from "@/lib/store-shelf";
import { atAssembly, type AtAssembly } from "./assembly";
import { assemblyPartsOf, passedAfterAssembly } from "./assembly-parts";
import { storeHoldings, type StoreLot } from "./stores";

type Db = PrismaClient;

/** Where a lot in WIP goes next: its BOM adds parts at assembly, or it doesn't (or that is done, and QA passed it). */
export type ReleaseTo = "assembly" | "fg";
export interface ReleaseLot {
  lotNumber: string; bin: string; qty: number; boxed: number; receivedAt: Date; hold: boolean; to: ReleaseTo; /** Assembled and passed by QA, then kept in WIP. */ passed: boolean;
  packs: string[];
  /** It has to move now: it waits for assembly, or orders need it in FG. */ now: boolean;
}
export interface ReleasePart {
  itemId: string; code: string; name: string; qty: number; inFg: number; adds: AssemblyPart[];
  due: { qty: number; first: Date } | null; pick: { qty: number; dcs: string[] } | null;
  /** How many of the parts that can go to FG are needed there. */ need: number;
  lots: ReleaseLot[];
}

/**
 * One row per lot and bin. Packs Count & label once split a lot into show as that lot, with what they hold together, and are sent
 * together (pack by pack, in order); moulded parts in WIP aren't boxed, so the store never picks a pack.
 */
function lotsByBin(lots: StoreLot[], assembles: boolean, passed: Set<string>): ReleaseLot[] {
  const rows = new Map<string, Omit<ReleaseLot, "packs"> & { nos: { lot: string; no: number }[] }>();
  for (const l of lots) {
    const name = l.parent ?? l.lotNumber, done = passed.has(l.lotId), to: ReleaseTo = assembles && !done ? "assembly" : "fg";
    for (const [bin, at] of Object.entries(l.atBin)) {
      const key = `${name}:${bin}:${to}`;
      const row = rows.get(key) ?? rows.set(key, { lotNumber: name, bin, qty: 0, boxed: 0, receivedAt: l.receivedAt, hold: false, to, passed: assembles && done, now: false, nos: [] }).get(key)!;
      row.qty += at.qty; row.boxed += at.boxed; row.hold ||= l.pdi === "HOLD";
      row.nos.push({ lot: l.lotNumber, no: l.packNo ?? 0 });
    }
  }
  return [...rows.values()].map(({ nos, ...r }) => ({ ...r, packs: nos.sort((a, b) => a.no - b.no).map((p) => p.lot) }));
}

/** The WIP store's outflow, what has to move first: lots for assembly, parts that orders of the next SHELF_DAYS days or a pick list need in FG, and lots back from assembly. */
export async function releaseWork(db: Db = defaultDb, now = new Date()): Promise<{ parts: ReleasePart[]; out: AtAssembly[]; toAssembly: number; toFg: number; back: number; total: number }> {
  const [wip, fg, demand, picking, out] = await Promise.all([
    storeHoldings("WIP", db), storeHoldings("FG", db),
    db.demandLine.findMany({ where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { lt: new Date(now.getTime() + SHELF_DAYS * 86_400_000) } }, select: { fgItemId: true, qty: true, shippedQty: true, dueDate: true } }),
    db.dispatchLine.findMany({ where: { dispatch: { status: "LOADING" } }, select: { itemId: true, qty: true, dispatch: { select: { dcNumber: true } } } }),
    atAssembly(db),
  ]);
  const [adds, passed] = await Promise.all([assemblyPartsOf(wip.map((r) => r.itemId), db), passedAfterAssembly(wip.flatMap((r) => r.lots.map((l) => l.lotId)), db)]);
  const parts = wip.map((r): ReleasePart => {
    const inFg = fg.find((x) => x.itemId === r.itemId)?.qty ?? 0;
    const open = demand.filter((d) => d.fgItemId === r.itemId && d.qty > d.shippedQty), picks = picking.filter((p) => p.itemId === r.itemId);
    const due = open.length ? { qty: open.reduce((a, d) => a + d.qty - d.shippedQty, 0), first: new Date(Math.min(...open.map((d) => d.dueDate.getTime()))) } : null;
    const pick = picks.length ? { qty: picks.reduce((a, p) => a + p.qty, 0), dcs: [...new Set(picks.map((p) => p.dispatch.dcNumber))] } : null;
    const lots = lotsByBin(r.lots, adds.has(r.itemId), passed), free = (l: ReleaseLot) => (l.hold ? 0 : Math.max(l.qty - l.boxed, 0));
    // A pick list is for orders already counted, so the two aren't added up.
    let short = Math.max(Math.max(due?.qty ?? 0, pick?.qty ?? 0) - inFg, 0);
    const need = Math.min(short, lots.reduce((a, l) => a + (l.to === "fg" ? free(l) : 0), 0));
    for (const l of lots) {
      if (l.to === "assembly") l.now = free(l) > 0;
      else if (short > 0 && free(l) > 0) { l.now = true; short -= free(l); }
    }
    return { itemId: r.itemId, code: r.code, name: r.name, qty: r.qty, inFg, adds: adds.get(r.itemId) ?? [], due, pick, need, lots };
  }).sort((a, b) => Number(b.lots.some((l) => l.now)) - Number(a.lots.some((l) => l.now)) || a.code.localeCompare(b.code));
  const count = (to: ReleaseTo) => parts.reduce((a, p) => a + p.lots.filter((l) => l.now && l.to === to).length, 0);
  const toAssembly = count("assembly"), toFg = count("fg"), back = assemblyLots(out).filter((l) => l.passed && !l.hold).length;
  return { parts, out, toAssembly, toFg, back, total: toAssembly + toFg + back };
}
