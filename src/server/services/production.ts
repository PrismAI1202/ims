import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import {
  expectedConsumption, KIND_CATEGORY, regrindLimit, regrindShare, round, runnerKg, validateBomLines, validateBooking,
  type BomLineInput,
} from "./bom-math";
import { DomainError, nextNumber } from "./inventory";
import { getRule } from "./settings";
import { defaultBin } from "./store-bins";
import { hasApprovedFirstOff } from "./firstoff";
import { afterBooking, jobToBook } from "./job-run";
import { lockPlan } from "./planning";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

// ───────── BOM ─────────

export interface SaveBomInput {
  fgItemId: string;
  mouldId: string;
  partWeightG: number;
  lines: BomLineInput[];
}

// Creates or replaces the BOM for a finished part, enforcing the blend and max-regrind rules. `saveBomIn` does the work inside
// a transaction you already have, so an import can create items and BOMs together and roll all of it back on any problem.
export async function saveBomIn(db: Db | Tx, input: SaveBomInput) {
  if (!(input.partWeightG > 0)) throw new DomainError("Part weight must be greater than 0.");

  const [fg, mould] = await Promise.all([
    db.item.findUnique({ where: { id: input.fgItemId } }),
    db.mould.findUnique({ where: { id: input.mouldId } }),
  ]);
  if (!fg || fg.category !== "FG") throw new DomainError("Choose a finished-goods item for the BOM.");
  if (!mould || !mould.active) throw new DomainError("Choose a mould that is in service.");

  const items = await db.item.findMany({ where: { id: { in: input.lines.map((l) => l.itemId) } } });
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const l of input.lines) {
    const item = byId.get(l.itemId);
    if (!item) throw new DomainError("A BOM line refers to an item that does not exist.");
    if (item.category !== KIND_CATEGORY[l.kind]) {
      throw new DomainError(`${item.code} is ${item.category.replace("_", " ")}; it can't be used as a ${l.kind.toLowerCase()} line.`);
    }
  }

  const limit = regrindLimit(input.lines.map((l) => ({ kind: l.kind, maxRegrindPct: byId.get(l.itemId)?.maxRegrindPct?.toNumber() })));
  const errors = validateBomLines(input.lines, limit);
  if (errors.length) throw new DomainError(errors[0]);

  // Regrind must be the same polymer family as the resin it dilutes.
  const grades = new Set(
    input.lines.filter((l) => l.kind === "RESIN").map((l) => byId.get(l.itemId)?.polymerGrade).filter(Boolean),
  );
  for (const l of input.lines.filter((x) => x.kind === "REGRIND")) {
    const g = byId.get(l.itemId)?.polymerGrade;
    if (g && grades.size > 0 && !grades.has(g)) {
      throw new DomainError(`Regrind ${byId.get(l.itemId)?.code} is ${g}, but the resin in this BOM is ${[...grades].join("/")}.`);
    }
  }

  const lineData = input.lines.map((l) => ({
    itemId: l.itemId, kind: l.kind, pct: l.pct ?? null, qtyPerPart: l.qtyPerPart ?? null,
  }));
  // Whoever asked for this part's BOM has it now, whichever way it was made (the form or an import).
  await db.partRequest.updateMany({ where: { code: fg.code, status: "PENDING" }, data: { status: "DONE", decidedAt: new Date() } });
  const existing = await db.bom.findUnique({ where: { fgItemId: input.fgItemId } });
  if (existing) {
    await db.bomLine.deleteMany({ where: { bomId: existing.id } });
    return db.bom.update({
      where: { id: existing.id },
      data: { mouldId: input.mouldId, partWeightG: input.partWeightG, lines: { create: lineData } },
      include: { lines: true },
    });
  }
  return db.bom.create({
    data: { fgItemId: input.fgItemId, mouldId: input.mouldId, partWeightG: input.partWeightG, lines: { create: lineData } },
    include: { lines: true },
  });
}

export async function saveBom(input: SaveBomInput, db: Db = defaultDb) {
  return db.$transaction((tx) => saveBomIn(tx, input));
}

// Which stock item receives runners and crushed rejects: the BOM's own regrind item, else a REGRIND item of the resin's grade.
export async function findRegrindItemId(
  db: Db, lines: { kind: string; itemId: string; item: { polymerGrade: string | null } }[],
): Promise<string | undefined> {
  const own = lines.find((l) => l.kind === "REGRIND")?.itemId;
  if (own) return own;
  const grade = lines.find((l) => l.kind === "RESIN")?.item.polymerGrade;
  if (!grade) return undefined;
  return (await db.item.findFirst({ where: { category: "REGRIND", polymerGrade: grade, active: true } }))?.id;
}

// ───────── Production booking ─────────

export interface BookProductionInput {
  bomId: string;
  machineId: string;
  shift: "A" | "B" | "C";
  shots: number;
  goodParts: number;
  rejectParts: number;
  runnerKgActual?: number; // weighed runner/sprue; defaults to mould runner weight × shots
  regrindLocationCode?: string; // bin for the regrind lot; defaults to the first storage bin
  fgLocationCode?: string; // bin for the finished-goods lot; defaults to the first storage bin
  materialLots?: { lotNumber: string; qty: number }[]; // lots actually fed to the machine (the traceability link)
  requireMaterialLots?: boolean; // when true, every resin and masterbatch in the BOM must be covered by a cited lot
  note?: string;
  userId?: string;
  planSlotId?: string; // the planned job these parts are for; it closes by itself once its parts are made
}

/** The PO week of the job for this part on this machine: the one running now, else the last that ended in the past day. */
export async function plannedPoWeek(machineId: string, fgItemId: string, db: Db = defaultDb, now = new Date()): Promise<string | null> {
  const run = await db.planSlot.findFirst({
    where: { machineId, fgItemId, kind: "JOB", startAt: { lte: now }, endAt: { gt: new Date(now.getTime() - 86_400_000) } }, orderBy: { startAt: "desc" },
  });
  return run?.demandLineId ?? null;
}

export async function bookProduction(input: BookProductionInput, db: Db = defaultDb) {
  const bom = await db.bom.findUnique({
    where: { id: input.bomId },
    include: { mould: true, fgItem: true, lines: { include: { item: true } } },
  });
  if (!bom) throw new DomainError("Unknown BOM.");
  const machine = await db.machine.findUnique({ where: { id: input.machineId } });
  if (!machine || !machine.active) throw new DomainError("Choose a machine that is in service.");
  const job = input.planSlotId ? await jobToBook(input.planSlotId, { machineId: machine.id, fgItemId: bom.fgItemId }, db) : null;

  if (await getRule("requireFirstOff", db)) {
    if (!(await hasApprovedFirstOff(machine.id, bom.id, input.shift, db))) {
      throw new DomainError(`No approved first-off for ${machine.code} · ${bom.fgItem.code} · shift ${input.shift} in the last 24 hours. Ask QA on the First-off screen.`);
    }
  }

  const errors = validateBooking({ ...input, cavities: bom.mould.cavities });
  if (errors.length) throw new DomainError(errors[0]);
  if (input.runnerKgActual !== undefined && !(input.runnerKgActual >= 0)) {
    throw new DomainError("Runner weight can't be negative.");
  }

  // Traceability: validate the lots the operator says went into the machine.
  const cited = input.materialLots ?? [];
  const citedLots = cited.length
    ? await db.lot.findMany({ where: { lotNumber: { in: cited.map((c) => c.lotNumber.trim()) } }, include: { item: true } })
    : [];
  const lotByNumber = new Map(citedLots.map((l) => [l.lotNumber, l]));
  const bomItemIds = new Set(bom.lines.map((l) => l.itemId));
  for (const c of cited) {
    const lot = lotByNumber.get(c.lotNumber.trim());
    if (!lot) throw new DomainError(`Unknown material lot ${c.lotNumber}.`);
    if (!(c.qty > 0)) throw new DomainError(`Enter the quantity used from ${lot.lotNumber}.`);
    if (lot.qcStatus !== "APPROVED" && lot.qcStatus !== "DEVIATED") throw new DomainError(`Lot ${lot.lotNumber} is ${lot.qcStatus} and can't be used in production.`);
    if (!bomItemIds.has(lot.itemId)) throw new DomainError(`${lot.item.code} (lot ${lot.lotNumber}) is not part of this part's BOM.`);
  }
  if (input.requireMaterialLots) {
    const covered = new Set(cited.map((c) => lotByNumber.get(c.lotNumber.trim())!.itemId));
    for (const l of bom.lines.filter((x) => x.kind === "RESIN" || x.kind === "MASTERBATCH")) {
      if (!covered.has(l.itemId)) throw new DomainError(`Scan the lot of ${l.item.code} used for this run. Traceability needs it.`);
    }
  }
  // The BOM keeps regrind within the grade's limit on paper; hold what was actually fed to the same limit.
  const kindOf = new Map(bom.lines.map((l) => [l.itemId, l.kind]));
  const limit = regrindLimit(bom.lines.map((l) => ({ kind: l.kind, maxRegrindPct: l.item.maxRegrindPct?.toNumber() })));
  const share = regrindShare(cited.map((c) => ({ kind: kindOf.get(lotByNumber.get(c.lotNumber.trim())!.itemId)!, qty: c.qty })));
  if (limit !== undefined && share !== null && share > limit + 1e-9) {
    throw new DomainError(`The regrind lots fed are ${round(share, 1)}% of the material used, but this grade allows at most ${limit}% regrind. Use less regrind or more virgin resin.`);
  }

  const runnerWeightG = Number(bom.mould.runnerWeightG ?? 0);
  const runner = input.runnerKgActual ?? runnerKg(input.shots, runnerWeightG);

  const expected = expectedConsumption({
    lines: bom.lines.map((l) => ({
      itemId: l.itemId, kind: l.kind, pct: l.pct === null ? undefined : Number(l.pct),
      qtyPerPart: l.qtyPerPart === null ? undefined : Number(l.qtyPerPart),
    })),
    cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG,
    shots: input.shots, goodParts: input.goodParts, rejectParts: input.rejectParts,
  });

  const regrindItemId = await findRegrindItemId(db, bom.lines);
  const bin = runner > 0 && regrindItemId
    ? input.regrindLocationCode
      ? await db.location.findFirst({ where: { code: input.regrindLocationCode, active: true } })
      : await defaultBin(db, ["REGRIND"])
    : null;
  if (runner > 0 && regrindItemId && !bin) throw new DomainError("Regrind bin not found.");
  if (bin && bin.type !== "STORAGE") throw new DomainError("Regrind must be stored in a storage bin.");

  // Good parts become a finished-goods lot. With First QC on (the default) it waits in staging for QA, who passes the parts (the store
  // then counts, labels and bins them) or sends failed ones to regrind or scrap. With it off, the parts count as inspected at the press.
  const firstQc = input.goodParts > 0 && await getRule("requireFirstQc", db);
  const fgBin = input.goodParts > 0
    ? firstQc
      ? await db.location.findFirst({ where: { type: "STAGING", active: true }, orderBy: { code: "asc" } })
      : input.fgLocationCode
      ? await db.location.findFirst({ where: { code: input.fgLocationCode, active: true } })
      : await defaultBin(db, ["WIP", "FG"]) // moulded parts go to the WIP store; the store moves them to FG
    : null;
  if (input.goodParts > 0 && !fgBin) throw new DomainError("Finished-goods bin not found.");
  if (fgBin && !firstQc && fgBin.type !== "STORAGE") throw new DomainError("Finished goods must be stored in a storage bin.");

  const requirePdi = await getRule("requirePdi", db);
  const demandLineId = !fgBin ? null : job ? job.demandLineId : await plannedPoWeek(machine.id, bom.fgItemId, db);
  return db.$transaction(async (tx) => {
    if (job) await lockPlan(tx); // before the numbers, so two bookings for one job can't both miss that it is finished
    const bookingNumber = await nextNumber(tx, "PB", "productionBooking");

    let fgLotId: string | undefined;
    if (fgBin) {
      const fgLot = await tx.lot.create({
        data: {
          lotNumber: await nextNumber(tx, "LOT", "lot"),
          itemId: bom.fgItemId, supplierLotNo: bookingNumber, receivedQty: input.goodParts,
          qcStatus: firstQc ? "PENDING_QC" : "APPROVED", // First QC, or inspected at the press; rejects are booked separately
          pdiStatus: requirePdi ? "PENDING" : "NOT_REQUIRED", // final inspection before it may ship
          demandLineId, // the PO week the plan made this run for
        },
      });
      await tx.stockBalance.create({ data: { lotId: fgLot.id, locationId: fgBin.id, qty: input.goodParts } });
      await tx.stockTransaction.create({
        data: { type: "PRODUCTION_IN", lotId: fgLot.id, locationId: fgBin.id, qty: input.goodParts, refType: "PRODUCTION", refId: bookingNumber, userId: input.userId },
      });
      fgLotId = fgLot.id;
    }

    let regrindLotId: string | undefined;
    if (runner > 0 && regrindItemId && bin) {
      const lot = await tx.lot.create({
        data: {
          lotNumber: await nextNumber(tx, "LOT", "lot"),
          itemId: regrindItemId, supplierLotNo: bookingNumber, receivedQty: runner,
          qcStatus: "APPROVED", // in-house regrind from approved virgin material
          returnSource: "RUNNER", returnReason: "Runner and sprue from moulding", reportRef: bookingNumber,
        },
      });
      await tx.stockBalance.create({ data: { lotId: lot.id, locationId: bin.id, qty: runner } });
      await tx.stockTransaction.create({
        data: { type: "REGRIND_IN", lotId: lot.id, locationId: bin.id, qty: runner, refType: "PRODUCTION", refId: bookingNumber, userId: input.userId },
      });
      regrindLotId = lot.id;
    }

    const booking = await tx.productionBooking.create({
      data: {
        bookingNumber, bomId: bom.id, machineId: machine.id, shift: input.shift,
        shots: input.shots, goodParts: input.goodParts, rejectParts: input.rejectParts,
        runnerKg: runner, regrindLotId, fgLotId, note: input.note, userId: input.userId, planSlotId: job?.id,
        consumption: { create: expected.map((e) => ({ itemId: e.itemId, expectedQty: e.expectedQty })) },
        lotUses: { create: cited.map((c) => ({ lotId: lotByNumber.get(c.lotNumber.trim())!.id, qty: c.qty })) },
      },
      include: { consumption: true },
    });
    const jobDone = job ? await afterBooking(tx, job.id, input.userId) : false;
    return { booking, regrindLotId, fgLotId, regrindSkipped: runner > 0 && !regrindItemId, jobDone };
  }, { timeout: 30_000 });
}

// ───────── BOM vs actual variance ─────────

export interface VarianceRow {
  itemId: string; code: string; name: string; uom: string;
  expected: number; issued: number; variance: number; variancePct: number | null;
}

// Expected = what the BOM says the bookings should have used. Issued = what the store actually
// handed to the floor in the same window, less anything returned from the machines. A big positive variance points at over-use or scrap.
export async function varianceReport(from: Date, to: Date, db: Db = defaultDb) {
  const [consumption, issues, bookings, returns] = await Promise.all([
    db.bookingConsumption.groupBy({
      by: ["itemId"], _sum: { expectedQty: true },
      where: { booking: { producedAt: { gte: from, lt: to } } },
    }),
    db.issueLine.groupBy({
      by: ["requestLineId"], _sum: { qty: true }, where: { issuedAt: { gte: from, lt: to } },
    }),
    db.productionBooking.aggregate({
      _sum: { goodParts: true, rejectParts: true, runnerKg: true, shots: true }, _count: true,
      where: { producedAt: { gte: from, lt: to } },
    }),
    // Material sent back from the machines in the same window comes off what was issued.
    db.stockTransaction.findMany({
      where: { type: "RETURN", refType: "MACHINE_RETURN", createdAt: { gte: from, lt: to } },
      select: { qty: true, lot: { select: { itemId: true } } },
    }),
  ]);

  // Issues are stored per request line; roll them up to items.
  const lineItems = await db.materialRequestLine.findMany({
    where: { id: { in: issues.map((i) => i.requestLineId) } }, select: { id: true, itemId: true },
  });
  const itemOfLine = new Map(lineItems.map((l) => [l.id, l.itemId]));
  const issuedByItem = new Map<string, number>();
  for (const i of issues) {
    const itemId = itemOfLine.get(i.requestLineId);
    if (itemId) issuedByItem.set(itemId, (issuedByItem.get(itemId) ?? 0) + Number(i._sum.qty ?? 0));
  }
  for (const r of returns) issuedByItem.set(r.lot.itemId, (issuedByItem.get(r.lot.itemId) ?? 0) - Number(r.qty));
  const expectedByItem = new Map(consumption.map((c) => [c.itemId, Number(c._sum.expectedQty ?? 0)]));

  const ids = [...new Set([...expectedByItem.keys(), ...issuedByItem.keys()])];
  const items = await db.item.findMany({ where: { id: { in: ids } }, orderBy: { code: "asc" } });
  const rows: VarianceRow[] = items.map((it) => {
    const expected = expectedByItem.get(it.id) ?? 0;
    const issued = issuedByItem.get(it.id) ?? 0;
    return {
      itemId: it.id, code: it.code, name: it.name, uom: it.uom,
      expected: round(expected, 3), issued: round(issued, 3), variance: round(issued - expected, 3),
      variancePct: expected > 0 ? round(((issued - expected) / expected) * 100, 1) : null,
    };
  });

  return {
    rows,
    totals: {
      bookings: bookings._count,
      shots: bookings._sum.shots ?? 0,
      goodParts: bookings._sum.goodParts ?? 0,
      rejectParts: bookings._sum.rejectParts ?? 0,
      runnerKg: Number(bookings._sum.runnerKg ?? 0),
    },
  };
}

export interface BomVarianceRow {
  itemId: string; code: string; name: string; uom: string;
  forPart: number;      // what this part's bookings should have used, by the BOM
  plantExpected: number; // what every part's bookings should have used of this material
  issued: number;       // issued to the floor in the window, less returns (counted per material, not per part)
  variance: number; variancePct: number | null;
  shared: boolean;      // other parts use this material too, so issued and variance cover them all
}

/** One BOM's view of the variance report: its own expected use per material beside the plant-wide issue figures. */
export async function bomVariance(bomId: string, from: Date, to: Date, db: Db = defaultDb) {
  const [report, own, bookings, lines] = await Promise.all([
    varianceReport(from, to, db),
    db.bookingConsumption.groupBy({ by: ["itemId"], _sum: { expectedQty: true }, where: { booking: { bomId, producedAt: { gte: from, lt: to } } } }),
    db.productionBooking.aggregate({ _sum: { goodParts: true, rejectParts: true, shots: true }, _count: true, where: { bomId, producedAt: { gte: from, lt: to } } }),
    db.bomLine.findMany({ where: { bomId }, include: { item: true }, orderBy: { item: { code: "asc" } } }),
  ]);
  const ownBy = new Map(own.map((o) => [o.itemId, Number(o._sum.expectedQty ?? 0)]));
  const plant = new Map(report.rows.map((r) => [r.itemId, r]));
  const rows: BomVarianceRow[] = lines.map((l) => {
    const r = plant.get(l.itemId);
    const forPart = round(ownBy.get(l.itemId) ?? 0, 3);
    const plantExpected = r?.expected ?? 0;
    return {
      itemId: l.itemId, code: l.item.code, name: l.item.name, uom: l.item.uom, forPart, plantExpected,
      issued: r?.issued ?? 0, variance: r?.variance ?? 0, variancePct: r?.variancePct ?? null,
      shared: plantExpected - forPart > 1e-6,
    };
  });
  return {
    rows,
    totals: { bookings: bookings._count, goodParts: bookings._sum.goodParts ?? 0, rejectParts: bookings._sum.rejectParts ?? 0, shots: bookings._sum.shots ?? 0 },
  };
}
