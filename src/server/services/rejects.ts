import type { BomLineKind, BomStage, Lot, Prisma, PrismaClient, ReturnSource } from "@prisma/client";
import { ALL_OUT, bopsInside, goodField, wrongGood, type BopInPart } from "@/lib/bop-recovery";
import { round } from "./bom-math";
import { DomainError, nextNumber } from "./inventory";
import { createItemIn } from "./masters";
import { blendKey, findRegrindItemId } from "./production";

type Tx = Prisma.TransactionClient;

// What happens to moulded parts that fail a check after moulding, after assembly or before dispatch: they leave stock as SCRAP, and
// when they are reground their weight comes back as a regrind lot in staging, where the store weighs, labels and bins it like any
// other return. Parts with bought-out parts in them (inserts, screws) are reground only once those are taken out: QA says how many came
// out good, and those go to staging as a lot of their own; the rest are scrapped with the parts.

export type PartsReject = "SCRAP" | "REGRIND";
export type RejectStage = "FIRST_QC" | "FINAL_QC" | "PDI";
/** How many of each bought-out part came out good, by item id. Giving it says that all of them are out of the parts. */
export type BopsOut = Record<string, number>;

interface Line { kind: BomLineKind; stage: BomStage; itemId: string; qtyPerPart: unknown; item: { code: string; name: string; uom: string; polymerGrade: string | null } }
interface RegrindBom { lines: Line[]; alternates: { kind: string; itemId: string | null }[] }

/** The booking a moulded lot came from: the one that made it, or the run its number carries (packs and parts split after assembly). */
export async function bookingOfLot(tx: Tx | PrismaClient, lot: Pick<Lot, "id" | "supplierLotNo">) {
  return tx.productionBooking.findFirst({
    where: { OR: [{ fgLotId: lot.id }, { bookingNumber: lot.supplierLotNo }] },
    include: { bom: { include: { lines: { include: { item: true } }, alternates: true } } },
  });
}

/** The bought-out parts in a part at a check: those moulded in, and from Final QC on also those fitted at assembly. */
export function bopsIn(lines: Line[], stage: RejectStage): BopInPart[] {
  const out = new Map<string, BopInPart>(); // the same insert can be on a BOM once per stage
  for (const l of lines) {
    if (l.kind !== "BOP" || !(l.stage === "MOULDING" || (l.stage === "ASSEMBLY" && stage !== "FIRST_QC"))) continue;
    const was = out.get(l.itemId);
    out.set(l.itemId, { itemId: l.itemId, code: l.item.code, name: l.item.name, uom: l.item.uom, perPart: round((was?.perPart ?? 0) + Number(l.qtyPerPart ?? 0), 4) });
  }
  return [...out.values()].filter((b) => b.perPart > 0);
}

const newRegrind = (lines: Line[]) => {
  const blend = (["RESIN", "MASTERBATCH"] as const).flatMap((k) => lines.filter((l) => l.kind === k));
  return { code: `RG-${blend.map((l) => l.item.code).join("-")}`.slice(0, 27), name: `Regrind of ${blend.map((l) => l.item.name).join(" + ")}`.slice(0, 120), grade: blend[0]?.item.polymerGrade ?? undefined };
};

/** The item the ground plastic of these parts is kept as. A blend reground for the first time gets one of its own, for the admin to complete. */
export async function regrindItemFor(tx: Tx, bom: RegrindBom): Promise<string> {
  const known = await findRegrindItemId(tx as PrismaClient, bom.lines, bom.alternates);
  if (known) return known;
  const at = ["regrindLoose"], regrindOf = blendKey(bom.lines);
  if (!regrindOf) throw new DomainError("The BOM has no resin, so what the regrind is made of isn't known. Scrap the parts instead.", at);
  const n = newRegrind(bom.lines), off = await tx.item.findUnique({ where: { regrindOf } });
  if (off) throw new DomainError(`The regrind item for these parts, ${off.code}, is switched off in Materials. Switch it on, or scrap the parts.`, at);
  const codes = new Set((await tx.item.findMany({ where: { code: { startsWith: n.code } }, select: { code: true } })).map((i) => i.code));
  let code = n.code;
  for (let i = 2; codes.has(code); i++) code = `${n.code}-${i}`; // taken by an item for something else
  const item = await createItemIn(tx, { code, name: n.name, category: "REGRIND", uom: "KG", polymerGrade: n.grade, minStock: 0, reorderPoint: 0, maxStock: 0, safetyStock: 0 }, null, "Added when QA first reground parts of this blend");
  await tx.item.update({ where: { id: item.id }, data: { regrindOf } });
  return item.id;
}

export interface Regrindable {
  ok: boolean; why?: string;
  /** What has to come out of the parts first. */ bops: BopInPart[];
  /** The regrind item saving will add, when there is none for this blend yet. */ newItem?: string;
}
/** Whether the parts of a lot can be reground at a check, what has to come out of them first, and why not. */
export async function canRegrind(tx: Tx | PrismaClient, lot: Pick<Lot, "id" | "supplierLotNo">, stage: RejectStage): Promise<Regrindable> {
  const no = (why: string): Regrindable => ({ ok: false, why, bops: [] });
  const booking = await bookingOfLot(tx, lot);
  if (!booking) return no("No production booking was found for this lot, so its part weight isn't known.");
  const { bom } = booking;
  if (!(Number(bom.partWeightG) > 0)) return no("The BOM has no part weight, so the regrind can't be weighed.");
  if (!blendKey(bom.lines)) return no("The BOM has no resin, so what the regrind is made of isn't known.");
  const known = await findRegrindItemId(tx as PrismaClient, bom.lines, bom.alternates);
  return { ok: true, bops: bopsIn(bom.lines, stage), ...(!known && { newItem: newRegrind(bom.lines).code }) };
}

export interface TakenOut { itemId: string; goodQty: number; scrapQty: number; lotId: string | null }
/**
 * The bought-out parts taken out of `parts` rejected parts: the good ones become a lot in staging, released, for the store to count and
 * put away. Refuses when `out` doesn't say what became of every one: nothing goes to the grinder with metal in it.
 */
export async function takeOutBops(tx: Tx, input: {
  bops: BopInPart[]; parts: number; out?: BopsOut; source: ReturnSource; run: string; report: string; reason: string; madeForId?: string | null; userId?: string;
}): Promise<TakenOut[]> {
  const { bops, out } = input;
  if (bops.length === 0) return [];
  if (!out) throw new DomainError(`Take ${bops.map((b) => `${bopsInside(b, input.parts).toLocaleString("en-IN")} ${b.code}`).join(" and ")} out of these parts before they are reground, and tick that it is done. Or scrap them.`, [ALL_OUT]);
  for (const b of bops) { const wrong = wrongGood(b, input.parts, out[b.itemId]); if (wrong) throw new DomainError(wrong, [goodField(b.itemId)]); }
  const staging = await tx.location.findFirst({ where: { type: "STAGING", active: true }, orderBy: { code: "asc" } });
  if (!staging) throw new DomainError("There is no staging area set up.");
  const taken: TakenOut[] = [];
  for (const b of bops) {
    const goodQty = out[b.itemId], scrapQty = round(bopsInside(b, input.parts) - goodQty, 3);
    let lotId: string | null = null;
    if (goodQty > 0) {
      const lot = await tx.lot.create({ data: {
        lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: b.itemId, supplierLotNo: input.run, receivedQty: goodQty, qcStatus: "APPROVED",
        returnSource: input.source, returnReason: `Taken out of rejected parts: ${input.reason}`, reportRef: input.report, returnForId: input.madeForId ?? null,
      } });
      lotId = lot.id;
      await tx.stockBalance.create({ data: { lotId, locationId: staging.id, qty: goodQty } });
      await tx.stockTransaction.create({ data: { type: "RETURN", lotId, locationId: staging.id, qty: goodQty, refType: "BOP_EXTRACTION", refId: input.report, note: input.reason, userId: input.userId } });
    }
    taken.push({ itemId: b.itemId, goodQty, scrapQty, lotId });
  }
  return taken;
}

/** The single action of a report whose failed parts all went one way; null when they were split. */
export const actionOf = (regrind: number, scrap: number): PartsReject | null => (regrind > 0 && scrap > 0 ? null : regrind > 0 ? "REGRIND" : scrap > 0 ? "SCRAP" : null);

/**
 * Takes failed parts of a lot out of stock, as SCRAP ledger rows, from one or more bins. The reground ones come back by weight as one
 * regrind lot in staging, and the bought-out parts taken out of them (`bopsOut`) as theirs. Returns both, for the report.
 */
export async function rejectParts(tx: Tx, input: {
  lot: Pick<Lot, "id" | "lotNumber" | "supplierLotNo" | "demandLineId">; from: { locationId: string; regrind: number; scrap: number }[];
  stage: RejectStage; reason: string; report: string; refType?: string; bopsOut?: BopsOut; userId?: string;
}): Promise<{ regrindLotId: string | null; taken: TakenOut[] }> {
  const { lot } = input, refType = input.refType ?? "QC";
  for (const f of input.from) {
    const qty = f.regrind + f.scrap;
    if (qty <= 0) continue;
    const took = await tx.stockBalance.updateMany({ where: { lotId: lot.id, locationId: f.locationId, qty: { gte: qty } }, data: { qty: { decrement: qty } } });
    if (took.count !== 1) throw new DomainError(`Not enough of ${lot.lotNumber} left there. Someone may have just moved it; refresh the page.`);
    for (const [part, to] of [[f.regrind, "To regrind"], [f.scrap, "Scrapped"]] as const) {
      if (part > 0) await tx.stockTransaction.create({ data: { type: "SCRAP", lotId: lot.id, locationId: f.locationId, qty: -part, refType, refId: input.report, note: `${to}: ${input.reason}`, userId: input.userId } });
    }
  }
  const regrindParts = input.from.reduce((a, f) => a + f.regrind, 0);
  if (regrindParts <= 0) return { regrindLotId: null, taken: [] };

  const at = ["regrindLoose"];
  const booking = await bookingOfLot(tx, lot);
  if (!booking) throw new DomainError(`No production booking was found for ${lot.lotNumber}, so its weight isn't known. Scrap the parts instead.`, at);
  const taken = await takeOutBops(tx, {
    bops: bopsIn(booking.bom.lines, input.stage), parts: regrindParts, out: input.bopsOut, source: input.stage, run: booking.bookingNumber, report: input.report, reason: input.reason,
    madeForId: lot.demandLineId, userId: input.userId,
  });
  const staging = await tx.location.findFirst({ where: { type: "STAGING", active: true }, orderBy: { code: "asc" } });
  if (!staging) throw new DomainError("There is no staging area set up.");
  // The part weight on the BOM is plastic only: what was taken out isn't in it.
  const kg = round((regrindParts * Number(booking.bom.partWeightG)) / 1000, 3);
  if (!(kg > 0)) throw new DomainError("The BOM has no part weight, so the regrind can't be weighed. Scrap the parts instead.", at);
  const regrindItemId = await regrindItemFor(tx, booking.bom);
  const regrind = await tx.lot.create({
    data: {
      lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: regrindItemId, supplierLotNo: booking.bookingNumber, receivedQty: kg, qcStatus: "APPROVED",
      returnSource: input.stage, returnReason: input.reason, reportRef: input.report,
    },
  });
  await tx.stockBalance.create({ data: { lotId: regrind.id, locationId: staging.id, qty: kg } });
  await tx.stockTransaction.create({ data: { type: "REGRIND_IN", lotId: regrind.id, locationId: staging.id, qty: kg, refType, refId: input.report, note: `${regrindParts} parts of ${lot.lotNumber}`, userId: input.userId } });
  return { regrindLotId: regrind.id, taken };
}
