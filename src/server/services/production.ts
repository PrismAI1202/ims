import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import {
  expectedConsumption, isBlend, KIND_CATEGORY, regrindLimit, regrindShare, round, runnerKg, splitRegrind, stageFor, forMoulding, validateAlternates, validateBomLines, validateBooking,
  gradeLimit, type BomAltInput, type BomLineInput,
} from "./bom-math";
import { finishDrafts } from "./bom-drafts";
import { gradeItemsOf } from "./equivalents";
import { DomainError, nextNumber } from "./inventory";
import { getRule } from "./settings";
import { defaultBin } from "./store-bins";
import { hasApprovedFirstOff } from "./firstoff";
import { afterBooking, jobToBook } from "./job-run";
import { countedUse } from "./lot-use";
import { lockPlan, planRates, recalculatePlan } from "./planning";
import { bomSecPerPart } from "@/lib/machine-plan";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

// ───────── BOM ─────────

export interface SaveBomInput {
  fgItemId: string;
  mouldId: string;
  partWeightG: number;
  lines: BomLineInput[];
  /** What the BOM allows in place of its materials. Left out, an existing BOM keeps the alternates whose material it still has. */
  alternates?: BomAltInput[];
  /** The customer's model or project; left out, an existing BOM keeps its own. */
  model?: string | null;
  /** Parts to make the BOM page opens with; left out, an existing BOM keeps its own. */
  defaultQty?: number | null;
  /** Seconds to make one part, which the machine plan uses; left out, an existing BOM keeps its own and a new one goes by its mould. */
  secPerPart?: number;
  /** Who the part is made for; left out, an existing BOM keeps its customers. */
  customerIds?: string[];
}

// Creates or replaces the BOM for a finished part, enforcing the blend and max-regrind rules. `saveBomIn` does the work inside
// a transaction you already have, so an import can create items and BOMs together and roll all of it back on any problem.
export async function saveBomIn(db: Db | Tx, input: SaveBomInput) {
  if (!(input.partWeightG > 0)) throw new DomainError("Part weight must be greater than 0.");
  if (input.defaultQty !== undefined && input.defaultQty !== null && !(Number.isInteger(input.defaultQty) && input.defaultQty > 0 && input.defaultQty <= 1e8)) {
    throw new DomainError("Parts to make must be a whole number above 0.", ["defaultQty"]);
  }

  if (input.secPerPart !== undefined && !(input.secPerPart >= 0.001 && input.secPerPart <= 3600)) {
    throw new DomainError("Time to make 1 part must be above 0 and no more than 3,600 seconds.", ["secPerPart"]);
  }

  const [fg, mould] = await Promise.all([
    db.item.findUnique({ where: { id: input.fgItemId } }),
    db.mould.findUnique({ where: { id: input.mouldId } }),
  ]);
  if (!fg || fg.category !== "FG") throw new DomainError("Choose a finished-goods item for the BOM.");
  if (await db.masterBom.findUnique({ where: { fgItemId: fg.id } })) throw new DomainError(`${fg.code} is an assembly with a master BOM, so it isn't moulded. Change its master BOM instead.`, ["fgItemId"]);
  if (!mould || !mould.active) throw new DomainError("Choose a mould that is in service.");

  // Old files and fixtures still carry regrind as a blend line: it becomes an alternate of the main resin.
  const split = splitRegrind(input.lines);
  const lines = split.lines;
  const existing = await db.bom.findUnique({ where: { fgItemId: input.fgItemId }, include: { alternates: true, lines: { select: { itemId: true, supplierId: true, stage: true } } } });
  const kept: BomAltInput[] = input.alternates ?? (existing?.alternates ?? []).flatMap((a): BomAltInput[] =>
    a.kind === "GRADE" && a.gradeId ? [{ kind: "GRADE", forItemId: a.forItemId, gradeId: a.gradeId, maxPct: a.maxPct === null ? null : Number(a.maxPct) }]
      : a.kind === "REGRIND" && a.itemId ? [{ kind: "REGRIND", forItemId: a.forItemId, itemId: a.itemId, maxPct: Number(a.maxPct ?? 0) }] : [])
    .filter((a) => lines.some((l) => l.itemId === a.forItemId));
  const alternates = [...kept, ...split.alternates.filter((a) => a.kind === "REGRIND" && !kept.some((k) => k.kind === "REGRIND" && k.itemId === a.itemId))];

  const altItems = alternates.flatMap((a) => (a.kind === "REGRIND" ? [a.itemId] : []));
  const items = await db.item.findMany({ where: { id: { in: [...lines.map((l) => l.itemId), ...altItems] } } });
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const l of lines) {
    const item = byId.get(l.itemId);
    if (!item) throw new DomainError("A BOM line refers to an item that does not exist.");
    if (item.category !== KIND_CATEGORY[l.kind]) {
      throw new DomainError(`${item.code} is ${item.category.replace("_", " ")}; it can't be used as a ${l.kind.toLowerCase()} line.`);
    }
  }
  const errors = validateBomLines(lines);
  if (errors.length) throw new DomainError(errors[0]);
  const limitOf = (itemId: string) => { const v = byId.get(itemId)?.maxRegrindPct; return v === null || v === undefined ? undefined : Number(v); };
  const altErrors = validateAlternates(lines, alternates, limitOf);
  if (altErrors.length) throw new DomainError(altErrors[0]);

  // Regrind must be the same polymer family as the resin it stands in for, and a grade must be one QA approved for that material.
  for (const a of alternates) {
    if (a.kind !== "REGRIND") continue;
    const rg = byId.get(a.itemId), resin = byId.get(a.forItemId);
    if (!rg || rg.category !== "REGRIND") throw new DomainError("Only a regrind item can be allowed as regrind.");
    if (rg.polymerGrade && resin?.polymerGrade && rg.polymerGrade !== resin.polymerGrade) {
      throw new DomainError(`Regrind ${rg.code} is ${rg.polymerGrade}, but ${resin.code} is ${resin.polymerGrade}.`);
    }
  }
  const gradeIds = alternates.flatMap((a) => (a.kind === "GRADE" ? [a.gradeId] : []));
  const grades = gradeIds.length ? await db.equivalentGrade.findMany({ where: { id: { in: gradeIds } }, include: { group: { select: { itemId: true } } } }) : [];
  for (const a of alternates) {
    if (a.kind !== "GRADE") continue;
    const g = grades.find((x) => x.id === a.gradeId);
    if (!g || g.group.itemId !== a.forItemId) throw new DomainError("An alternate grade isn't a grade of the material it is listed under.");
    if (g.status !== "APPROVED") throw new DomainError(`Grade ${g.gradeName} isn't approved by QA yet, so it can't be allowed in a BOM.`);
  }

  // A first-choice supplier must be one in service; customers must exist.
  const supplierIds = [...new Set(lines.flatMap((l) => (l.supplierId ? [l.supplierId] : [])))];
  if (supplierIds.length) {
    const found = await db.supplier.count({ where: { id: { in: supplierIds }, active: true } });
    if (found !== supplierIds.length) throw new DomainError("A material's supplier isn't an active supplier.", ["supplierId"]);
  }
  const customerIds = input.customerIds && [...new Set(input.customerIds.filter(Boolean))];
  if (customerIds?.length && (await db.customer.count({ where: { id: { in: customerIds } } })) !== customerIds.length) {
    throw new DomainError("One of the customers doesn't exist.", ["customerId"]);
  }
  const model = input.model === undefined ? undefined : input.model?.trim() || null;
  const head = { ...(model !== undefined && { model }), ...(input.defaultQty !== undefined && { defaultQty: input.defaultQty }), ...(input.secPerPart !== undefined && { secPerPart: input.secPerPart }) };
  const customerData = customerIds && { create: customerIds.map((customerId) => ({ customerId })) };

  const lineData = lines.map((l) => {
    // A material can be on the BOM once per stage: what it had is the old line of the same item at the same stage, else of the same item.
    const before = existing?.lines.filter((x) => x.itemId === l.itemId) ?? [];
    const twin = lines.some((x) => x !== l && x.itemId === l.itemId); // on two lines here: each says its stage, or takes its kind's
    const stage = stageFor(l.kind, l.stage ?? (twin ? undefined : before[0]?.stage)); // as chosen, else what the material had, else its kind's usual step
    const had = before.find((x) => x.stage === stage) ?? before[0];
    return {
      itemId: l.itemId, kind: l.kind, pct: l.pct ?? null, qtyPerPart: l.qtyPerPart ?? null, stage,
      // Left out (files, fixtures), a material keeps the supplier it had; an empty choice clears it.
      supplierId: l.supplierId === undefined ? (had?.supplierId ?? null) : l.supplierId || null,
    };
  });
  const altData = alternates.map((a) => a.kind === "GRADE"
    ? { kind: "GRADE" as const, forItemId: a.forItemId, gradeId: a.gradeId, maxPct: gradeLimit(alternates, a.forItemId) }
    : { kind: "REGRIND" as const, forItemId: a.forItemId, itemId: a.itemId, maxPct: a.maxPct });
  // Whoever asked for this part's BOM has it now, whichever way it was made (the form or an import).
  await db.partRequest.updateMany({ where: { code: fg.code, status: "PENDING" }, data: { status: "DONE", decidedAt: new Date() } });
  await finishDrafts(db, "PART", fg.id);
  if (existing) {
    await db.bomLine.deleteMany({ where: { bomId: existing.id } });
    await db.bomAlternate.deleteMany({ where: { bomId: existing.id } });
    if (customerIds) await db.bomCustomer.deleteMany({ where: { bomId: existing.id } });
    return db.bom.update({
      where: { id: existing.id },
      data: { mouldId: input.mouldId, partWeightG: input.partWeightG, ...head, lines: { create: lineData }, alternates: { create: altData }, ...(customerData && { customers: customerData }) },
      include: { lines: true, alternates: true },
    });
  }
  return db.bom.create({
    data: { fgItemId: input.fgItemId, mouldId: input.mouldId, partWeightG: input.partWeightG, ...head, lines: { create: lineData }, alternates: { create: altData }, ...(customerData && { customers: customerData }) },
    include: { lines: true, alternates: true },
  });
}

export async function saveBom(input: SaveBomInput, db: Db = defaultDb) {
  const timeOf = async () => { const b = await db.bom.findUnique({ where: { fgItemId: input.fgItemId }, include: { mould: true } }); return b && bomSecPerPart(b); };
  const before = await timeOf(), was = before === null ? null : await planRates(db);
  const saved = await db.$transaction((tx) => saveBomIn(tx, input));
  if (was && before !== (await timeOf())) await recalculatePlan(was, db); // its planned jobs get their new length
  return saved;
}

/** What a part's plastic is made of: the ids of its resins and masterbatches. Regrind of two blends must never share an item. */
export const blendKey = (lines: { kind: string; itemId: string }[]) =>
  [...new Set(lines.filter((l) => l.kind === "RESIN" || l.kind === "MASTERBATCH").map((l) => l.itemId))].sort().join("+");

// Which stock item receives runners and crushed rejects: the regrind the BOM allows, else the one the app added for this blend, else a
// REGRIND item of the resin's grade (never one kept for another blend).
export async function findRegrindItemId(
  db: Db, lines: { kind: string; itemId: string; item: { polymerGrade: string | null } }[], alternates: { kind: string; itemId: string | null }[] = [],
): Promise<string | undefined> {
  const own = alternates.find((a) => a.kind === "REGRIND" && a.itemId)?.itemId ?? lines.find((l) => l.kind === "REGRIND")?.itemId;
  if (own) return own;
  const ofBlend = await db.item.findFirst({ where: { category: "REGRIND", regrindOf: blendKey(lines), active: true } });
  if (ofBlend) return ofBlend.id;
  const grade = lines.find((l) => l.kind === "RESIN")?.item.polymerGrade;
  if (!grade) return undefined;
  return (await db.item.findFirst({ where: { category: "REGRIND", polymerGrade: grade, regrindOf: null, active: true } }))?.id;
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
    include: { mould: true, fgItem: true, lines: { include: { item: true } }, alternates: true },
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
  // Approved grades are lots of the BOM's own items, or a Materials item of their own standing in for one; regrind the BOM allows is an item of its own.
  const regrindAlts = bom.alternates.filter((a) => a.kind === "REGRIND" && a.itemId);
  const gradeItems = await gradeItemsOf(db, bom.alternates.flatMap((a) => (a.kind === "GRADE" && a.gradeId ? [a.gradeId] : [])));
  /** The BOM material a cited item counts as: itself, or the default an alternate-grade item replaces. */
  const asBom = (itemId: string) => gradeItems.get(itemId)?.forItemId ?? itemId;
  const bomItemIds = new Set([...bom.lines.map((l) => l.itemId), ...regrindAlts.map((a) => a.itemId!), ...gradeItems.keys()]);
  for (const c of cited) {
    const lot = lotByNumber.get(c.lotNumber.trim());
    if (!lot) throw new DomainError(`Unknown material lot ${c.lotNumber}.`);
    if (!(c.qty > 0)) throw new DomainError(`Enter the quantity used from ${lot.lotNumber}.`);
    if (lot.qcStatus !== "APPROVED" && lot.qcStatus !== "DEVIATED") throw new DomainError(`Lot ${lot.lotNumber} is ${lot.qcStatus} and can't be used in production.`);
    if (!bomItemIds.has(lot.itemId)) throw new DomainError(`${lot.item.code} (lot ${lot.lotNumber}) is not part of this part's BOM.`);
  }
  if (input.requireMaterialLots) {
    const covered = new Set(cited.map((c) => asBom(lotByNumber.get(c.lotNumber.trim())!.itemId)));
    for (const l of bom.lines.filter((x) => x.kind === "RESIN" || x.kind === "MASTERBATCH")) {
      if (!covered.has(l.itemId)) throw new DomainError(`Scan the lot of ${l.item.code} used for this run. Traceability needs it.`);
    }
  }
  // The BOM keeps regrind within the grade's limit on paper; hold what was actually fed to the same limit.
  const kindOf = new Map<string, BomLineInput["kind"]>([...bom.lines.map((l) => [l.itemId, l.kind] as const), ...regrindAlts.map((a) => [a.itemId!, "REGRIND"] as const)]);
  // As before: what was fed is held to the resin grade's own max-regrind (the BOM's share is checked when the store issues it).
  const limit = regrindLimit(bom.lines.map((l) => ({ kind: l.kind, maxRegrindPct: l.item.maxRegrindPct?.toNumber() })));
  const share = regrindShare(cited.map((c) => ({ kind: kindOf.get(asBom(lotByNumber.get(c.lotNumber.trim())!.itemId))!, qty: c.qty })));
  if (limit !== undefined && share !== null && share > limit + 1e-9) {
    throw new DomainError(`The regrind lots fed are ${round(share, 1)}% of the material used, but this grade allows at most ${limit}% regrind. Use less regrind or more virgin resin.`);
  }

  const runnerWeightG = Number(bom.mould.runnerWeightG ?? 0);
  const runner = input.runnerKgActual ?? runnerKg(input.shots, runnerWeightG);

  // What moulding uses: materials for assembly and packing are used later, not at the press.
  const expected = expectedConsumption({
    lines: forMoulding(bom.lines).map((l) => ({
      itemId: l.itemId, kind: l.kind, pct: l.pct === null ? undefined : Number(l.pct),
      qtyPerPart: l.qtyPerPart === null ? undefined : Number(l.qtyPerPart),
    })),
    cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG,
    shots: input.shots, goodParts: input.goodParts, rejectParts: input.rejectParts,
  });

  const regrindItemId = await findRegrindItemId(db, bom.lines, bom.alternates);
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
    const counted = expected.filter((e) => !isBlend(e.kind) && e.expectedQty > 0);
    if (job || counted.length) await lockPlan(tx); // before the numbers, so two bookings for one job can't both miss that it is finished, or use the same lot
    // Bought-out parts come in many packs, so nobody scans them: they come off the lots the store gave the job.
    const citedUses = cited.map((c) => { const lot = lotByNumber.get(c.lotNumber.trim())!; return { lotId: lot.id, itemId: lot.itemId, qty: c.qty }; });
    const parts = await countedUse(tx, {
      needs: counted.map((e) => { const { code, uom } = bom.lines.find((l) => l.itemId === e.itemId)!.item; return { itemId: e.itemId, code, uom, qty: e.expectedQty }; }),
      cited: citedUses, at: { planSlotId: job?.id, machineId: machine.id },
    });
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
        lotUses: { create: [...citedUses.map(({ lotId, qty }) => ({ lotId, qty })), ...parts.uses] },
      },
      include: { consumption: true },
    });
    const jobDone = job ? await afterBooking(tx, job.id, input.userId) : false;
    return { booking, regrindLotId, fgLotId, regrindSkipped: runner > 0 && !regrindItemId, jobDone, partsShort: parts.short };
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
