import type { BomLineKind, BomStage, Lot, Prisma, PrismaClient, ReturnSource } from "@prisma/client";
import { bopsInside, goodField, STUCK_PARTS, wrongGood, wrongStuckParts, type BopInPart, type Stuck } from "@/lib/bop-recovery";
import { round } from "./bom-math";
import { DomainError, nextNumber } from "./inventory";
import { createItemIn } from "./masters";
import { blendKey, findRegrindItemId } from "./production";

type Tx = Prisma.TransactionClient;

// What happens to moulded parts that fail a check after moulding, after assembly or before dispatch: they leave stock as SCRAP, and
// when they are reground their weight comes back as a regrind lot in staging, where the store weighs, labels and bins it like any
// other return. Parts with bought-out parts in them (inserts, screws) are reground only once those are taken out: QA says how many came
// out good, and those go to staging as a lot of their own; the rest are scrapped. A part something couldn't be taken out of isn't reground:
// it is scrapped whole.

export type PartsReject = "SCRAP" | "REGRIND";
export type RejectStage = "FIRST_QC" | "FINAL_QC" | "PDI";
/** How many of each bought-out part came out good, by item id. What isn't in it or in `Stuck` came out damaged. */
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
  bops: BopInPart[]; parts: number; out?: BopsOut; stuck?: Stuck; source: ReturnSource; run: string; report: string; reason: string; madeForId?: string | null; userId?: string;
}): Promise<TakenOut[]> {
  const { bops, out } = input;
  if (bops.length === 0) return [];
  if (!out) throw new DomainError(`Take ${bops.map((b) => `${bopsInside(b, input.parts).toLocaleString("en-IN")} ${b.code}`).join(" and ")} out of these parts before they are reground, and enter how many were extracted. Or scrap them.`, bops.map((b) => goodField(b.itemId)));
  for (const b of bops) { const wrong = wrongGood(b, input.parts, out[b.itemId], input.stuck?.items[b.itemId]); if (wrong) throw new DomainError(wrong, [goodField(b.itemId)]); }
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

/** The parts something couldn't be taken out of: how many are scrapped instead of reground, and the words for the report. */
export function stuckParts(bops: BopInPart[], parts: number, stuck: Stuck | undefined): { parts: number; note: string | null } {
  if (!stuck || bops.length === 0) return { parts: 0, note: null };
  const wrong = wrongStuckParts(bops, parts, stuck);
  if (wrong) throw new DomainError(wrong, [STUCK_PARTS]);
  if (stuck.parts === 0) return { parts: 0, note: null };
  const what = bops.filter((b) => stuck.items[b.itemId] > 0).map((b) => `${stuck.items[b.itemId].toLocaleString("en-IN")} ${b.code}`).join(" and ");
  return { parts: stuck.parts, note: `${stuck.parts.toLocaleString("en-IN")} part${stuck.parts === 1 ? "" : "s"} scrapped whole: ${what} couldn't be taken out` };
}

/** Passed parts that aren't perfect but usable: how many, and what is off about them. */
export interface Deviation { deviated?: number; deviationNote?: string }
/** Checks the parts accepted on deviation: with the failed ones they can't be more than were `checked`, and they need a word of why. */
export function checkDeviation(input: Deviation, checked: number, fail: number): { deviatedQty: number; deviationNote: string | null } {
  const qty = input.deviated ?? 0, note = input.deviationNote?.trim() ?? "", fmt = (x: number) => x.toLocaleString("en-IN");
  if (!Number.isInteger(qty) || qty < 0) throw new DomainError("Enter the parts accepted with deviation as a whole number.", ["deviated"]);
  if (qty > 0 && qty + fail > checked) throw new DomainError(`Only ${fmt(checked)} parts are being checked; ${fmt(qty)} accepted with deviation and ${fmt(fail)} failed is more than that.`, ["deviated"]);
  if (qty > 0 && note.length < 3) throw new DomainError("Say what is off about the parts accepted with deviation.", ["deviationNote"]);
  return { deviatedQty: qty, deviationNote: qty > 0 ? note : null };
}
/** What a report of parts says: rejected when nothing passed, else whether some did on deviation. */
export const decisionOf = (pass: number, deviated: number) => (pass <= 0 ? "REJECTED" : deviated > 0 ? "DEVIATED" : "APPROVED") as "REJECTED" | "DEVIATED" | "APPROVED";

/** The single action of a report whose failed parts all went one way; null when they were split. */
export const actionOf = (regrind: number, scrap: number): PartsReject | null => (regrind > 0 && scrap > 0 ? null : regrind > 0 ? "REGRIND" : scrap > 0 ? "SCRAP" : null);

/**
 * Takes failed parts of a lot out of stock, as SCRAP ledger rows, from one or more bins. The reground ones come back by weight as one
 * regrind lot in staging, and the bought-out parts taken out of them (`bopsOut`) as theirs. Parts something is `stuck` in move from regrind to
 * scrap. Returns what came back, and the split and reason as they turned out, for the report.
 */
export async function rejectParts(tx: Tx, input: {
  lot: Pick<Lot, "id" | "lotNumber" | "supplierLotNo" | "demandLineId">; from: { locationId: string; regrind: number; scrap: number }[];
  stage: RejectStage; reason: string; report: string; refType?: string; bopsOut?: BopsOut; stuck?: Stuck; userId?: string;
}): Promise<{ regrindLotId: string | null; taken: TakenOut[]; regrind: number; scrap: number; reason: string }> {
  const { lot } = input, refType = input.refType ?? "QC", at = ["regrindLoose"], tried = input.from.reduce((a, f) => a + f.regrind, 0);
  const booking = tried > 0 ? await bookingOfLot(tx, lot) : null;
  if (tried > 0 && !booking) throw new DomainError(`No production booking was found for ${lot.lotNumber}, so its weight isn't known. Scrap the parts instead.`, at);
  const bops = booking ? bopsIn(booking.bom.lines, input.stage) : [], held = stuckParts(bops, tried, input.stuck);
  const reason = [input.reason, held.note].filter(Boolean).join(". ");
  let move = held.parts;
  const from = input.from.map((f) => { const m = Math.min(move, f.regrind); move -= m; return { ...f, regrind: f.regrind - m, scrap: f.scrap + m }; });
  const regrindParts = tried - held.parts, scrap = from.reduce((a, f) => a + f.scrap, 0);
  for (const f of from) {
    const qty = f.regrind + f.scrap;
    if (qty <= 0) continue;
    const took = await tx.stockBalance.updateMany({ where: { lotId: lot.id, locationId: f.locationId, qty: { gte: qty } }, data: { qty: { decrement: qty } } });
    if (took.count !== 1) throw new DomainError(`Not enough of ${lot.lotNumber} left there. Someone may have just moved it; refresh the page.`);
    for (const [part, to] of [[f.regrind, "To regrind"], [f.scrap, "Scrapped"]] as const) {
      if (part > 0) await tx.stockTransaction.create({ data: { type: "SCRAP", lotId: lot.id, locationId: f.locationId, qty: -part, refType, refId: input.report, note: `${to}: ${reason}`, userId: input.userId } });
    }
  }
  if (!booking) return { regrindLotId: null, taken: [], regrind: 0, scrap, reason };

  const taken = await takeOutBops(tx, {
    bops, parts: tried, out: input.bopsOut, stuck: input.stuck, source: input.stage, run: booking.bookingNumber, report: input.report, reason: input.reason,
    madeForId: lot.demandLineId, userId: input.userId,
  });
  if (regrindParts === 0) return { regrindLotId: null, taken, regrind: 0, scrap, reason };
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
  return { regrindLotId: regrind.id, taken, regrind: regrindParts, scrap, reason };
}
