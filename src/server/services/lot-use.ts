import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DAY } from "@/lib/plant-time";
import { BOM_KIND_COUNTED, forMoulding, stageFor, type BomStage } from "./bom-math";
import { suggestPicks } from "./fifo";
import { pickableLots } from "./inventory";
import { leftOnIssues } from "./issue-returns";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// Counted materials: bought-out parts moulded in, and the packing a box takes. They come as many small packs, so nobody scans each one.
// What a run used is worked out from its parts and the BOM, and comes off the lots the store gave the job, the oldest first. That link is
// what a recall follows from a supplier's lot to the customer.

export interface LotQty { lotId: string; qty: number }
/** A counted material there was not enough of. */
export interface Shortfall { code: string; uom: string; short: number }
/** Whose issues to take from: the job's, or with no job the machine's. */
export interface AtMachine { planSlotId?: string | null; machineId: string }

/** What is still out of an item, issue by issue: the job's own first, then what is left at the machine from closed jobs and loose requests. */
async function outFor(db: Db | Tx, itemId: string, at: AtMachine, now: Date): Promise<LotQty[]> {
  const issues = await db.issueLine.findMany({
    where: { lot: { itemId }, requestLine: { request: { OR: [
      ...(at.planSlotId ? [{ planSlotId: at.planSlotId }] : []),
      { machineId: at.machineId, planSlotId: null }, { machineId: at.machineId, planSlot: { closedAt: { not: null } } },
    ] } } },
    orderBy: { issuedAt: "asc" }, select: { id: true, lotId: true, issuedAt: true, lot: { select: { lotNumber: true } }, requestLine: { select: { request: { select: { planSlotId: true } } } } },
  });
  const own = (i: (typeof issues)[number]) => !!at.planSlotId && i.requestLine.request.planSlotId === at.planSlotId;
  const rows = issues.filter((i) => own(i) || i.issuedAt.getTime() >= now.getTime() - 14 * DAY)
    .sort((a, b) => Number(own(b)) - Number(own(a)) || a.issuedAt.getTime() - b.issuedAt.getTime() || a.lot.lotNumber.localeCompare(b.lot.lotNumber));
  const left = await leftOnIssues(rows.map((i) => i.lotId), db as Db);
  return rows.map((i) => ({ lotId: i.lotId, qty: left.get(i.id)?.left ?? 0 })).filter((i) => i.qty > 0);
}

/** Takes `qty` off what is out, in order. `cited` is what the operator already named in this booking and is not recorded yet. */
export function takeFrom(out: LotQty[], qty: number, cited: LotQty[] = []): { uses: LotQty[]; short: number } {
  const named = new Map<string, number>();
  for (const c of cited) named.set(c.lotId, (named.get(c.lotId) ?? 0) + c.qty);
  const uses = new Map<string, number>();
  let need = r3(qty);
  for (const o of out) {
    const skip = Math.min(named.get(o.lotId) ?? 0, o.qty), take = Math.min(need, r3(o.qty - skip));
    if (skip) named.set(o.lotId, named.get(o.lotId)! - skip);
    if (take <= 0) continue;
    uses.set(o.lotId, r3((uses.get(o.lotId) ?? 0) + take));
    need = r3(need - take);
  }
  return { uses: [...uses].map(([lotId, q]) => ({ lotId, qty: q })), short: Math.max(0, need) };
}

/** The lots of the counted materials a booking used, besides those the operator named, and what the store never gave the job. */
export async function countedUse(tx: Tx, input: { needs: { itemId: string; code: string; uom: string; qty: number }[]; cited: (LotQty & { itemId: string })[]; at: AtMachine }, now = new Date()): Promise<{ uses: LotQty[]; short: Shortfall[] }> {
  const uses: LotQty[] = [], short: Shortfall[] = [];
  for (const n of input.needs) {
    const cited = input.cited.filter((c) => c.itemId === n.itemId), need = r3(n.qty - cited.reduce((a, c) => a + c.qty, 0));
    if (need <= 0) continue;
    const got = takeFrom(await outFor(tx, n.itemId, input.at, now), need, cited);
    uses.push(...got.uses);
    if (got.short > 0) short.push({ code: n.code, uom: n.uom, short: got.short });
  }
  return { uses, short };
}

export interface BoughtPart { itemId: string; code: string; name: string; uom: string; perPart: number; atMachine: number }
/** The bought-out parts a job moulds in, and how many the store has given it that are not used yet. */
export async function boughtParts(planSlotId: string, db: Db = defaultDb, now = new Date()): Promise<BoughtPart[]> {
  const slot = await db.planSlot.findUnique({ where: { id: planSlotId }, select: { machineId: true, fgItemId: true } });
  const bom = slot?.fgItemId ? await db.bom.findUnique({ where: { fgItemId: slot.fgItemId }, include: { lines: { include: { item: true } } } }) : null;
  if (!slot || !bom) return [];
  return Promise.all(forMoulding(bom.lines).filter((l) => BOM_KIND_COUNTED.includes(l.kind) && l.qtyPerPart).map(async (l) => ({
    itemId: l.itemId, code: l.item.code, name: l.item.name, uom: l.item.uom, perPart: Number(l.qtyPerPart),
    atMachine: r3((await outFor(db, l.itemId, { planSlotId, machineId: slot.machineId }, now)).reduce((a, o) => a + o.qty, 0)),
  })));
}

// ───────── Packing ─────────

const COUNTED_UOM = new Set(["NOS", "PCS", "EA"]);
/** Packing for these boxes. Things counted in pieces are used whole: a carton that holds 2,000 parts is one carton for a box of 1,000 too. */
export function packingNeed(perPart: number, uom: string, boxes: number[]): number {
  const of = (parts: number) => (COUNTED_UOM.has(uom.toUpperCase()) ? Math.ceil(r3(perPart * parts * 1000) / 1000 - 1e-6) : perPart * parts);
  return r3(boxes.reduce((a, parts) => a + of(parts), 0));
}

export interface PackingUsed { used: { code: string; uom: string; qty: number }[]; short: Shortfall[] }
export interface PackedLot { fgItemId: string; boxes: number[]; booking: { id: string; machineId: string; planSlotId: string | null } | null; ref: string }

/**
 * Takes the packing the boxes used. What the store already issued to the job is used first (it left stock then, so only its use is
 * recorded); the rest comes out of the packing store, oldest lot first. The boxes are already packed, so too little stock never stops
 * them: it is said, because it means the packing count is wrong.
 */
export async function usePacking(tx: Tx, packed: PackedLot[], userId?: string, now = new Date()): Promise<PackingUsed> {
  const used = new Map<string, { code: string; uom: string; qty: number }>(), short = new Map<string, Shortfall>();
  if (packed.length === 0) return { used: [], short: [] };
  const fgItemId = packed[0].fgItemId; // one part is packed at a time
  const [bom, master] = await Promise.all([
    tx.bom.findUnique({ where: { fgItemId }, include: { lines: { include: { item: true } } } }),
    tx.masterBom.findUnique({ where: { fgItemId }, include: { lines: { include: { item: true } } } }),
  ]);
  const PACKING: BomStage = "PACKING";
  // An assembly's packing is on its own BOM of parts.
  const lines = [
    ...(bom?.lines ?? []).filter((l) => l.qtyPerPart && stageFor(l.kind, l.stage) === PACKING).map((l) => ({ item: l.item, perPart: Number(l.qtyPerPart) })),
    ...(master?.lines ?? []).filter((l) => l.item.category === "PACKAGING").map((l) => ({ item: l.item, perPart: Number(l.qty) })),
  ].sort((a, b) => a.item.id.localeCompare(b.item.id)); // always the same order, so two packers never wait for each other
  for (const { item, perPart } of lines) {
    // Two people packing at once take turns on the same cartons.
    await tx.$queryRaw`SELECT b."id" FROM "StockBalance" b JOIN "Lot" l ON l."id" = b."lotId" WHERE l."itemId" = ${item.id} ORDER BY b."id" FOR UPDATE OF b`;
    for (const lot of packed) {
      const need = packingNeed(perPart, item.uom, lot.boxes);
      if (need <= 0) continue;
      let rest = need;
      if (lot.booking) {
        const got = takeFrom(await outFor(tx, item.id, lot.booking, now), need);
        if (got.uses.length) await tx.productionLotUse.createMany({ data: got.uses.map((u) => ({ ...u, bookingId: lot.booking!.id })) });
        rest = got.short;
      }
      const stock = rest > 0 ? await pickableLots(item.id, tx) : [], picks = suggestPicks(stock, rest);
      for (const p of picks.picks) {
        let take = p.qty;
        for (const b of await tx.stockBalance.findMany({ where: { lotId: p.lotId, qty: { gt: 0 }, location: { type: "STORAGE" } }, orderBy: { id: "asc" } })) {
          const q = r3(Math.min(take, Number(b.qty)));
          if (q <= 0) continue;
          await tx.stockBalance.update({ where: { id: b.id }, data: { qty: { decrement: q } } });
          await tx.stockTransaction.create({ data: { type: "ISSUE", lotId: p.lotId, locationId: b.locationId, qty: -q, refType: "PACKING", refId: lot.ref, note: `Used to pack ${lot.boxes.length} box${lot.boxes.length === 1 ? "" : "es"} of ${lot.ref}`, userId } });
          take = r3(take - q);
        }
      }
      const missing = r3(picks.shortfall), was = used.get(item.id)?.qty ?? 0;
      used.set(item.id, { code: item.code, uom: item.uom, qty: r3(was + need - missing) });
      if (missing > 0) short.set(item.id, { code: item.code, uom: item.uom, short: r3((short.get(item.id)?.short ?? 0) + missing) });
    }
  }
  return { used: [...used.values()].filter((u) => u.qty > 0), short: [...short.values()] };
}
