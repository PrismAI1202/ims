import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { assemblyLots, type AssemblyLot } from "@/lib/assembly-lots";
import { assemblyState, leftWith, type AssemblyPart, type AssemblyStage, type PartMove, type PartState } from "@/lib/assembly-parts";
import { runLabel } from "@/lib/job-materials";
import { atAssembly, type AtAssembly } from "./assembly";
import { MACHINE_RETURN } from "./returns";

type Db = PrismaClient | Prisma.TransactionClient;

// A part goes through assembly when its BOM has material for assembly, and only then. Such a part can't go from WIP to FG before QA passed
// it at Final QC, and production can't say it is assembled before the store has given its assembly parts on an issue slip.

/** The material each part's BOM needs at assembly; a part that isn't in it goes from WIP straight to FG. */
export async function assemblyPartsOf(fgItemIds: string[], db: Db = defaultDb): Promise<Map<string, AssemblyPart[]>> {
  const lines = await db.bomLine.findMany({
    where: { stage: "ASSEMBLY", qtyPerPart: { gt: 0 }, bom: { fgItemId: { in: [...new Set(fgItemIds)] } } }, orderBy: { id: "asc" },
    select: { itemId: true, qtyPerPart: true, bom: { select: { fgItemId: true } }, item: { select: { code: true, name: true, uom: true, category: true, packSize: true } } },
  });
  const by = new Map<string, AssemblyPart[]>();
  for (const { itemId, qtyPerPart, bom, item } of lines) {
    const list = by.get(bom.fgItemId) ?? by.set(bom.fgItemId, []).get(bom.fgItemId)!;
    list.push({ itemId, code: item.code, name: item.name, uom: item.uom, category: item.category, perPart: Number(qtyPerPart), packSize: item.packSize === null ? null : Number(item.packSize) });
  }
  return by;
}

/** Which of these lots QA has passed after assembly. They may be kept in WIP, and go to FG from there. */
export async function passedAfterAssembly(lotIds: string[], db: Db = defaultDb): Promise<Set<string>> {
  const rows = await db.qcInspection.findMany({ where: { lotId: { in: lotIds }, stage: "FINAL_QC", reopenedAt: null, passQty: { gt: 0 } }, select: { lotId: true } });
  return new Set(rows.map((r) => r.lotId));
}

/** Why a lot can't go into the FG store yet: it still has to be assembled. Null when it can. */
export async function whyNotFg(lot: { id: string; lotNumber: string; itemId: string }, db: Db = defaultDb): Promise<string | null> {
  const parts = (await assemblyPartsOf([lot.itemId], db)).get(lot.itemId);
  if (!parts || (await passedAfterAssembly([lot.id], db)).has(lot.id)) return null;
  return `Lot ${lot.lotNumber} has to be assembled first: its BOM adds ${parts.map((p) => p.name).join(", ")}. Send it for assembly; it can go to FG once QA has passed it at Final QC.`;
}

export interface AssemblySlip { id: string; number: string; status: "OPEN" | "PARTIAL" | "ISSUED"; issueSlips: string[] }
/** The lots at assembly from one run (or, for parts booked outside the plan, of one part), which share the assembly parts the store gave for them. */
export interface AssemblyRun {
  key: string; planSlotId: string | null; run: string | null; fgItemId: string; code: string; name: string;
  /** Where MR slips for it go when there is no run. */ machineId: string | null;
  lots: AssemblyLot[]; left: number; // parts not assembled yet, lots on hold aside
  parts: PartState[]; canFinish: number; stage: AssemblyStage; slips: AssemblySlip[];
}

const runKey = (slot: string | null | undefined, itemId: string) => (slot ? `${slot}|${itemId}` : `|${itemId}`);

/** What production has at assembly, run by run, longest out first, with the assembly parts each still misses. */
export async function assemblyRuns(db: Db = defaultDb, all?: AtAssembly[]): Promise<AssemblyRun[]> {
  const out = (all ?? await atAssembly(db)).filter((r) => !r.passed);
  if (out.length === 0) return [];
  const items = [...new Set(out.map((r) => r.itemId))], parts = await assemblyPartsOf(items, db);
  // Parts already checked used their share too.
  const checked = await db.qcInspection.findMany({ where: { stage: "FINAL_QC", reopenedAt: null, lot: { itemId: { in: [...parts.keys()] } } }, select: { passQty: true, failQty: true, inspectedAt: true, lot: { select: { itemId: true, supplierLotNo: true } } } });
  const bookings = await db.productionBooking.findMany({
    where: { bookingNumber: { in: [...new Set([...out.map((r) => r.madeOn), ...checked.map((c) => c.lot.supplierLotNo)])] } },
    select: { bookingNumber: true, machineId: true, planSlotId: true, planSlot: { select: { runNo: true } } },
  });
  const made = new Map(bookings.map((b) => [b.bookingNumber, b]));
  const keyOf = (bookingNo: string, itemId: string) => runKey(made.get(bookingNo)?.planSlotId, itemId);
  const slotIds = [...new Set(out.flatMap((r) => made.get(r.madeOn)?.planSlotId ?? []))];
  const requests = await db.materialRequest.findMany({
    where: { status: { not: "CANCELLED" }, OR: [{ planSlotId: { in: slotIds } }, { planSlotId: null, fgItemId: { in: items } }], lines: { some: { stage: "ASSEMBLY" } } }, orderBy: { createdAt: "asc" },
    select: { id: true, requestNumber: true, planSlotId: true, fgItemId: true, lines: { select: { itemId: true, stage: true, qty: true, issuedQty: true, issues: { select: { lotId: true, qty: true, slipNumber: true, issuedAt: true } } } } },
  });
  const slipNos = requests.flatMap((r) => r.lines.flatMap((l) => l.issues.flatMap((i) => i.slipNumber ?? [])));
  const returns = slipNos.length ? await db.stockTransaction.findMany({ where: { refType: MACHINE_RETURN, refId: { in: slipNos } }, select: { refId: true, lotId: true, qty: true, createdAt: true } }) : [];

  const groups = new Map<string, AtAssembly[]>();
  for (const r of out) { const k = keyOf(r.madeOn, r.itemId), g = groups.get(k); if (g) g.push(r); else groups.set(k, [r]); }
  return [...groups].map(([key, rows]): AssemblyRun => {
    const { itemId } = rows[0], booking = made.get(rows[0].madeOn), planSlotId = booking?.planSlotId ?? null;
    const lots = assemblyLots(rows), left = Math.round(rows.reduce((a, r) => a + (r.hold ? 0 : r.qty - r.assembled), 0) * 1000) / 1000;
    const mine = requests.filter((r) => runKey(r.planSlotId, r.planSlotId ? itemId : r.fgItemId ?? "") === key);
    const finished: PartMove[] = [
      ...checked.filter((c) => keyOf(c.lot.supplierLotNo, c.lot.itemId) === key).map((c) => ({ at: c.inspectedAt.getTime(), qty: Number(c.passQty ?? 0) + Number(c.failQty ?? 0) })),
      ...rows.filter((r) => r.assembled > 0).map((r) => ({ at: r.assembledAt?.getTime() ?? 0, qty: r.assembled })),
    ];
    const state = assemblyState((parts.get(itemId) ?? []).map((part) => {
      const lines = mine.flatMap((r) => r.lines.filter((l) => l.itemId === part.itemId)), own = lines.filter((l) => l.stage === "ASSEMBLY");
      const given: PartMove[] = own.flatMap((l) => l.issues.map((i) => ({ at: i.issuedAt.getTime(), qty: Number(i.qty) })));
      // What came back on a slip: off what it gave for another stage first, then off the assembly parts.
      const back = new Map<string, number>();
      const brought: PartMove[] = returns.flatMap((t) => {
        const k = `${t.refId}|${t.lotId}`, on = (of: typeof lines) => of.reduce((a, l) => a + l.issues.filter((i) => `${i.slipNumber}|${i.lotId}` === k).reduce((x, i) => x + Number(i.qty), 0), 0);
        if (on(own) === 0) return [];
        const other = on(lines) - on(own), before = back.get(k) ?? 0, now = before + Number(t.qty);
        back.set(k, now);
        return [{ at: t.createdAt.getTime(), qty: -(Math.max(0, now - other) - Math.max(0, before - other)) }];
      });
      return { part, pending: own.reduce((a, l) => a + Math.max(0, Number(l.qty) - Number(l.issuedQty)), 0), have: leftWith([...given, ...brought, ...finished.map((f) => ({ at: f.at, qty: -f.qty * part.perPart }))]) };
    }), left);
    return {
      key, planSlotId, run: booking?.planSlot ? runLabel(booking.planSlot.runNo) : null, fgItemId: itemId, code: rows[0].code, name: rows[0].name, machineId: booking?.machineId ?? null, lots, left, ...state,
      slips: mine.map((r) => {
        const own = r.lines.filter((l) => l.stage === "ASSEMBLY");
        return { id: r.id, number: r.requestNumber, status: own.every((l) => Number(l.issuedQty) >= Number(l.qty)) ? "ISSUED" as const : own.some((l) => Number(l.issuedQty) > 0) ? "PARTIAL" as const : "OPEN" as const, issueSlips: [...new Set(own.flatMap((l) => l.issues.flatMap((i) => i.slipNumber ?? [])))] };
      }),
    };
  });
}

/** Lots at assembly production can do something about now: finish some of it, or ask the store for its parts. Not those only waiting for the store. */
export const assemblyToDo = (runs: AssemblyRun[]) => runs.filter((r) => r.left > 0 && (r.canFinish > 0 || r.stage === "ask")).reduce((a, r) => a + r.lots.filter((l) => !l.hold && l.qty > l.assembled).length, 0);
