import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { poClose, type PoClose } from "@/lib/pod";
import { basePo, poKeyOf } from "@/lib/po-key";
import { plantDay } from "@/lib/plant-time";
import { revisions, type RevisionLine } from "@/lib/po-revisions";
import { DomainError } from "./inventory";
import { fileUrl, isFileRef } from "./storage";

type Db = PrismaClient;

// Proof of delivery (POD): the paper the customer signed, uploaded against their PO. One POD can prove several deliveries, and a delivery
// that carried two POs is proved for both. When the last one is in and everything is sent, the PO is closed (lib/pod.ts).

export interface Proof { id: string; number: string | null; receivedOn: string; url: string; note: string | null; by: string | null; dcNumbers: string[] }
export interface PodDelivery { id: string; dcNumber: string; at: string | null; parts: number; proved: boolean }
export interface PodPo {
  key: string; poNumber: string | null; customerId: string; customer: string; state: PoClose; qty: number; sent: number;
  deliveries: PodDelivery[]; proofs: Proof[]; lastSent: string | null;
  /** Closed with a note before all of it was sent: what was not sent, by part. */
  short: { note: string; by: string | null; on: string; parts: number; lines: { code: string; qty: number }[] } | null;
}
interface CutLine { id: string; code: string; qty: number }

const day = (d: Date) => d.toISOString().slice(0, 10);
const lineSelect = {
  id: true, qty: true, shippedQty: true, customerId: true, customerRef: true, customerPoId: true, customer: { select: { name: true } }, customerPo: { select: { poNumber: true } },
} satisfies Prisma.DemandLineSelect;

/** Every PO with something sent on it, or only the ones named. Forecast lines are not an order, so they never hold a PO open. */
export async function podPos(db: Db = defaultDb, keys?: string[]): Promise<PodPo[]> {
  if (keys?.length === 0) return [];
  const ids = keys?.filter((k) => !k.includes("|")), older = [...new Set(keys?.filter((k) => k.includes("|")).map((k) => k.slice(0, k.indexOf("|"))))];
  const which: Prisma.DemandLineWhereInput = keys ? { OR: [{ customerPoId: { in: ids } }, { customerPoId: null, customerId: { in: older } }] } : {};
  const firm: Prisma.DemandLineWhereInput = { AND: [which, { type: { not: "FORECAST" } }] };
  const lines = (await db.demandLine.findMany({ where: firm, select: lineSelect })).filter((l) => !keys || keys.includes(poKeyOf(l)));
  const byPo = Map.groupBy(lines, poKeyOf);
  for (const [k, ls] of byPo) if (!ls.some((l) => l.shippedQty > 0)) byPo.delete(k);
  if (byPo.size === 0) return [];

  const [boxes, proofs, shorts] = await Promise.all([
    db.fgBox.findMany({
      where: { status: "DISPATCHED", dispatch: { status: "DISPATCHED" }, demandLine: firm },
      select: { qty: true, demandLineId: true, dispatch: { select: { id: true, dcNumber: true, dispatchedAt: true, proofs: { where: { removedAt: null }, select: { id: true } } } } },
    }),
    db.proofOfDelivery.findMany({
      where: { removedAt: null, ...(keys && { OR: [{ poKey: { in: keys } }, { dispatches: { some: { boxes: { some: { demandLine: firm } } } } }] }) },
      orderBy: { createdAt: "asc" }, include: { dispatches: { select: { id: true, dcNumber: true } } },
    }),
    db.poShortClose.findMany({ where: { reopenedAt: null, poKey: { in: [...byPo.keys()] } } }),
  ]);
  const who = [...new Set([...proofs, ...shorts].flatMap((p) => p.createdById ?? []))];
  const users = new Map((who.length ? await db.user.findMany({ where: { id: { in: who } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
  const boxesOf = Map.groupBy(boxes, (b) => b.demandLineId!);

  return [...byPo].map(([key, ls]): PodPo => {
    const sent = new Map<string, PodDelivery>();
    for (const b of ls.flatMap((l) => boxesOf.get(l.id) ?? [])) {
      const d = b.dispatch!, at = sent.get(d.id) ?? { id: d.id, dcNumber: d.dcNumber, at: d.dispatchedAt ? plantDay(d.dispatchedAt.getTime()) : null, parts: 0, proved: d.proofs.length > 0 };
      sent.set(d.id, { ...at, parts: at.parts + b.qty });
    }
    const deliveries = [...sent.values()].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "") || a.dcNumber.localeCompare(b.dcNumber));
    const mine = proofs.filter((p) => p.poKey === key || p.dispatches.some((d) => sent.has(d.id)));
    const cut = shorts.find((x) => x.poKey === key), parts = new Map<string, number>();
    for (const l of (cut?.lines ?? []) as unknown as CutLine[]) parts.set(l.code, (parts.get(l.code) ?? 0) + l.qty);
    return {
      key, customerId: ls[0].customerId, customer: ls[0].customer.name, poNumber: ls[0].customerPo?.poNumber ?? basePo(ls[0].customerRef),
      state: poClose({ lines: ls.map((l) => ({ qty: l.qty, sent: l.shippedQty })), deliveries, proofs: mine.length }),
      qty: ls.reduce((a, l) => a + l.qty, 0), sent: ls.reduce((a, l) => a + Math.min(l.shippedQty, l.qty), 0), deliveries, lastSent: deliveries.at(-1)?.at ?? null,
      short: cut ? { note: cut.note, by: users.get(cut.createdById ?? "") ?? null, on: plantDay(cut.createdAt.getTime()), parts: [...parts.values()].reduce((a, q) => a + q, 0), lines: [...parts].map(([code, qty]) => ({ code, qty })) } : null,
      proofs: mine.map((p) => ({ id: p.id, number: p.number, receivedOn: day(p.receivedOn), url: fileUrl(p.fileRef), note: p.note, by: users.get(p.createdById ?? "") ?? null, dcNumbers: p.dispatches.map((d) => d.dcNumber) })),
    };
  });
}

/** POs that need a POD now: some delivery has none, or all of it was sent and nothing proves it. */
export const needsPod = (p: PodPo) => p.deliveries.some((d) => !d.proved) || p.state === "waiting";

export interface NewProof { poKey: string; dispatchIds: string[]; number?: string; receivedOn: string; fileRef?: string; note?: string; userId?: string }

/** What is wrong with a POD, before its file is stored. */
export async function checkProof(input: Omit<NewProof, "fileRef">, db: Db = defaultDb, now = new Date()): Promise<PodPo> {
  const [po] = await podPos(db, [input.poKey]);
  if (!po) throw new DomainError("Nothing has been sent on this PO yet, so there is no delivery to prove.");
  const ids = [...new Set(input.dispatchIds)], picked = po.deliveries.filter((d) => ids.includes(d.id));
  if (picked.length !== ids.length) throw new DomainError("One of these deliveries is not on this PO. Refresh the page.");
  if (po.deliveries.length && picked.length === 0) throw new DomainError("Tick the deliveries this proof is for.", ["dispatchId"]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn) || Number.isNaN(Date.parse(input.receivedOn))) throw new DomainError("Choose the day the customer received the goods.", ["receivedOn"]);
  if (input.receivedOn > plantDay(now.getTime())) throw new DomainError("The day received can't be in the future.", ["receivedOn"]);
  const later = picked.find((d) => d.at && d.at > input.receivedOn);
  if (later) throw new DomainError(`${later.dcNumber} left on ${later.at}, so the customer can't have received it before then.`, ["receivedOn"]);
  return po;
}

/** Keeps the POD on the PO. Returns how the PO stands with it. */
export async function addProof(input: NewProof, db: Db = defaultDb, now = new Date()): Promise<PodPo> {
  await checkProof(input, db, now);
  if (!isFileRef(input.fileRef)) throw new DomainError("Add the signed proof of delivery: a photo or a PDF.", ["file"]);
  await db.$transaction(async (tx) => {
    const line = await tx.demandLine.findFirstOrThrow({ where: input.poKey.includes("|") ? { customerId: input.poKey.slice(0, input.poKey.indexOf("|")) } : { customerPoId: input.poKey }, select: { customerId: true } });
    await tx.proofOfDelivery.create({ data: {
      poKey: input.poKey, customerId: line.customerId, number: input.number?.trim().slice(0, 60) || null, receivedOn: new Date(`${input.receivedOn}T00:00:00Z`), fileRef: input.fileRef!,
      note: input.note?.trim().slice(0, 300) || null, createdById: input.userId, createdAt: now, dispatches: { connect: [...new Set(input.dispatchIds)].map((id) => ({ id })) },
    } });
  });
  return (await podPos(db, [input.poKey]))[0];
}

/** Takes off a POD uploaded by mistake. Its file and who removed it are kept; the PO opens again if it needed this one. */
export async function removeProof(id: string, userId?: string, db: Db = defaultDb): Promise<void> {
  const done = await db.proofOfDelivery.updateMany({ where: { id, removedAt: null }, data: { removedAt: new Date(), removedById: userId } });
  if (done.count !== 1) throw new DomainError("That proof was already removed. Refresh the page.");
}

/**
 * Ends a PO at what was sent, with a note saying why. The rest is no longer ordered: its lines are cut to what went out, and boxes packed
 * for them become stock. It still needs the proof of delivery for what was sent. `jobs` counts the machine jobs still planned for it.
 */
export async function closeShort(input: { poKey: string; note: string; userId?: string }, db: Db = defaultDb): Promise<{ po: PodPo; jobs: number }> {
  const note = input.note.trim().slice(0, 300);
  if (note.length < 3) throw new DomainError("Write a note: why the rest won't be sent.", ["note"]);
  const [before] = await podPos(db, [input.poKey]);
  if (!before) throw new DomainError("Nothing has been sent on this PO yet, so it can't be closed.");
  const jobs = await db.$transaction(async (tx) => {
    const older = input.poKey.includes("|");
    const lines = (await tx.demandLine.findMany({
      where: { type: { not: "FORECAST" }, ...(older ? { customerPoId: null, customerId: input.poKey.slice(0, input.poKey.indexOf("|")) } : { customerPoId: input.poKey }) },
      select: { id: true, qty: true, shippedQty: true, customerId: true, customerRef: true, customerPoId: true, fgItem: { select: { code: true } } },
    })).filter((l) => poKeyOf(l) === input.poKey && l.shippedQty < l.qty);
    if (lines.length === 0) throw new DomainError("All of this PO is already sent. Upload its proof of delivery to close it.");
    const ids = lines.map((l) => l.id);
    const load = await tx.fgBox.findFirst({ where: { demandLineId: { in: ids }, dispatch: { status: "LOADING" } }, select: { dispatch: { select: { dcNumber: true } } } });
    if (load) throw new DomainError(`${load.dispatch!.dcNumber} is being loaded for this PO. Send or cancel it first.`);
    for (const l of lines) await tx.demandLine.update({ where: { id: l.id }, data: { qty: l.shippedQty } });
    await tx.fgBox.updateMany({ where: { demandLineId: { in: ids }, status: "IN_STOCK", dispatchId: null }, data: { demandLineId: null } });
    const cut: CutLine[] = lines.map((l) => ({ id: l.id, code: l.fgItem.code, qty: l.qty - l.shippedQty }));
    await tx.poShortClose.create({ data: { poKey: input.poKey, note, lines: cut as unknown as Prisma.InputJsonValue, createdById: input.userId } });
    return tx.planSlot.count({ where: { kind: "JOB", result: null, demandLineId: { in: ids }, endAt: { gt: new Date() } } });
  });
  return { po: (await podPos(db, [input.poKey]))[0], jobs };
}

/** Takes back a close with a note: what was cut is ordered again. */
export async function reopenShort(poKey: string, userId?: string, db: Db = defaultDb): Promise<void> {
  await db.$transaction(async (tx) => {
    const open = await tx.poShortClose.findMany({ where: { poKey, reopenedAt: null } });
    if (open.length === 0) throw new DomainError("This PO is already open again. Refresh the page.");
    for (const c of open) for (const l of c.lines as unknown as CutLine[]) await tx.demandLine.updateMany({ where: { id: l.id }, data: { qty: { increment: l.qty } } });
    await tx.poShortClose.updateMany({ where: { id: { in: open.map((c) => c.id) } }, data: { reopenedAt: new Date(), reopenedById: userId } });
  });
}

export interface PoChange { id: string; what: "closed" | "reopened"; note: string | null; by: string | null; at: number; lines: RevisionLine[] }
/** Every time a customer PO was closed with a note or opened again, newest first, with the whole order after it. */
export async function poChanges(poKey: string, db: Db = defaultDb): Promise<PoChange[]> {
  const closes = await db.poShortClose.findMany({ where: { poKey }, orderBy: { createdAt: "desc" } });
  if (closes.length === 0) return [];
  const older = poKey.includes("|");
  const [lines, users] = await Promise.all([
    db.demandLine.findMany({
      where: { type: { not: "FORECAST" }, ...(older ? { customerPoId: null, customerId: poKey.slice(0, poKey.indexOf("|")) } : { customerPoId: poKey }) },
      select: { qty: true, customerId: true, customerRef: true, customerPoId: true, fgItem: { select: { code: true, name: true, uom: true } } },
    }),
    db.user.findMany({ where: { id: { in: closes.flatMap((c) => [c.createdById, c.reopenedById].filter((x) => x !== null)) } }, select: { id: true, name: true } }),
  ]);
  const who = (id: string | null) => users.find((u) => u.id === id)?.name ?? null;
  // By part, not by delivery week: a week that was cut to nothing is not a line anyone looks for.
  const parts = Map.groupBy(lines.filter((l) => poKeyOf(l) === poKey), (l) => l.fgItem.code);
  const now = [...parts].map(([code, ls]) => ({ itemId: code, code, name: ls[0].fgItem.name, uom: ls[0].fgItem.uom, qty: ls.reduce((a, l) => a + l.qty, 0), price: null, date: null }));
  const events = closes.flatMap((c) => [
    ...(c.reopenedAt ? [{ id: `${c.id}-reopened`, what: "reopened" as const, note: null, by: who(c.reopenedById), at: c.reopenedAt.getTime(), sign: 1, cut: c.lines as unknown as CutLine[] }] : []),
    { id: c.id, what: "closed" as const, note: c.note, by: who(c.createdById), at: c.createdAt.getTime(), sign: -1, cut: c.lines as unknown as CutLine[] },
  ]).sort((a, b) => b.at - a.at);
  const at = new Map(now.map((l) => [l.code, l.qty]));
  const changes = events.map((e) => [...Map.groupBy(e.cut, (l) => l.code)].map(([code, ls]) => {
    const after = at.get(code) ?? 0, before = after - e.sign * ls.reduce((a, l) => a + l.qty, 0);
    at.set(code, before);
    return { itemId: code, code, before: { qty: before, price: null, date: null }, after: { qty: after, price: null, date: null } };
  }));
  const tables = revisions(now, changes, new Map());
  return events.map(({ id, what, note, by, at: t }, i) => ({ id, what, note, by, at: t, lines: tables[i] }));
}
