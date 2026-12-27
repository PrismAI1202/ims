import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { dueChips, standingOf, type DueChip } from "@/lib/demand-standing";
import { matches } from "@/lib/url";
import { basePo, poKeyOf } from "@/lib/po-key";
import { whereKey } from "./po-tracker";

type Db = PrismaClient;
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

// Order lines for the Timeline and List on Customer demand. Everything not shipped yet is loaded, however old; what has shipped goes
// back 90 days, the same as the PO list, so old finished orders never crowd out the work that is left.

export const DEMAND_TYPES = ["FIRM", "SPOT", "FORECAST"] as const;
export const DEMAND_STATUSES = [["ship", "To send"], ["overdue", "Overdue"], ["shipped", "Shipped"], ["all", "All"]] as const;
export type DemandStatus = (typeof DEMAND_STATUSES)[number][0];
export interface DemandFilter { type?: (typeof DEMAND_TYPES)[number]; status: DemandStatus; q?: string }
/** Reads the filter from an address. Opens on what is still to ship. */
export const demandFilter = (p: { type?: string | null; status?: string | null; q?: string | null }): DemandFilter => ({
  type: DEMAND_TYPES.find((t) => t === p.type), status: DEMAND_STATUSES.find(([k]) => k === p.status)?.[0] ?? "ship", q: p.q?.trim() || undefined,
});

export interface DemandLineRow {
  id: string; customerId: string; customer: string; segment: string; poKey: string; poNumber: string | null; part: string; partName: string;
  due: string; qty: number; shipped: number; type: "FIRM" | "SPOT" | "FORECAST";
}

export async function demandLines(f: DemandFilter, db: Db = defaultDb, now = new Date(), key?: string): Promise<DemandLineRow[]> {
  const today = iso(now), since = new Date(Date.parse(`${today}T00:00:00Z`) - 90 * DAY);
  const open: Prisma.DemandLineWhereInput = { OR: [{ type: "FORECAST" }, { shippedQty: { lt: db.demandLine.fields.qty } }, ...(f.status === "ship" || f.status === "overdue" ? [] : [{ dueDate: { gte: since } }])] };
  const rows = await db.demandLine.findMany({
    where: { AND: [{ qty: { gt: 0 } }, open, f.type ? { type: f.type } : {}, key ? whereKey(key) : {}] }, orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true, customerId: true, customerPoId: true, customerRef: true, dueDate: true, qty: true, shippedQty: true, type: true,
      customer: { select: { name: true, segment: true } }, fgItem: { select: { code: true, name: true } }, customerPo: { select: { poNumber: true } },
    },
  });
  return rows.map((l): DemandLineRow => ({
    id: l.id, customerId: l.customerId, customer: l.customer.name, segment: l.customer.segment, poKey: poKeyOf(l), poNumber: l.customerPo?.poNumber ?? basePo(l.customerRef),
    part: l.fgItem.code, partName: l.fgItem.name, due: iso(l.dueDate), qty: l.qty, shipped: l.shippedQty, type: l.type,
  })).filter((l) => {
    if (key && l.poKey !== key) return false;
    const st = standingOf(l, today);
    return (f.status === "all" || (f.status === "ship" ? st !== "shipped" : st === f.status)) && matches(f.q, l.customer, l.part, l.partName, l.poNumber);
  });
}

export interface TimelinePo { key: string; poNumber: string | null; parts: number; left: number; chips: DueChip[] }
export interface TimelineCustomer { id: string; name: string; segment: string; left: number; chips: DueChip[]; pos: TimelinePo[] }

/** Customers, each with its POs, each with what is due on which day. Parts are left out: a PO's lines are fetched when it is opened. */
export function timelineTree(lines: DemandLineRow[], today: string): TimelineCustomer[] {
  const sum = (ls: DemandLineRow[]) => { const chips = dueChips(ls, today); return { chips, left: chips.reduce((a, c) => a + c.left, 0) }; };
  return [...Map.groupBy(lines, (l) => l.customerId)].map(([id, mine]) => ({
    id, name: mine[0].customer, segment: mine[0].segment, ...sum(mine),
    pos: [...Map.groupBy(mine, (l) => l.poKey)].map(([key, ls]) => ({ key, poNumber: ls[0].poNumber, parts: new Set(ls.map((l) => l.part)).size, ...sum(ls) }))
      .sort((a, b) => a.chips[0].due.localeCompare(b.chips[0].due) || String(a.poNumber).localeCompare(String(b.poNumber), "en", { numeric: true })),
  })).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}
