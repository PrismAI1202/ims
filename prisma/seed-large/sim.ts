// Runs the plant day by day in memory (events in time order) and returns the rows to insert. Nothing here touches the database.
// The rules follow the real services (inventory.ts, production.ts, fg.ts, dispatch.ts, scrap.ts, rtv.ts, stockcount.ts, pdi.ts), so every
// screen reads the data the same way it reads data entered by hand: ledger rows and bin balances move together, document numbers
// run PREFIX-YYMMDD-NNNN from a running count, and timestamps are real (backdated) instead of "now".
import type { BomLineDef, CustomerDef, ItemDef, MachineDef, Masters, MouldDef, ProductDef } from "./catalog";
import { shiftOutput } from "./catalog";
import { ceilTo, clamp, pad, round, type Rng } from "./util";

export type Row = Record<string, unknown>;
export interface Users { admin: string; store: string; qa: string; prod: string; disp: string; planner: string }

const DAY = 86_400_000;
const IST = 330 * 60_000;
export const DAYS = 184; // 17 Jun .. 17 Dec when run on 17 Dec
const HORIZON = 18; // production looks this many days ahead at customer orders
const MAX_JOB_SHIFTS = 5;

type Shift = "A" | "B" | "C";
const SHIFTS: { k: Shift; h: number }[] = [{ k: "A", h: 6 }, { k: "B", h: 14 }, { k: "C", h: 22 }];

interface LotS { id: string; number: string; item: ItemDef; qc: string; pdi: string; bal: Map<string, number>; storage: number; receivedAt: number; row: Row; inList: boolean }
interface DL { row: Row; qty: number; shipped: number; due: number; type: "FIRM" | "SPOT" | "FORECAST"; deleted: boolean }
interface BoxS { row: Row; qty: number; lot: LotS; locId: string }
interface PS { p: ProductDef; lines: DL[]; fg: number; wip: number; boxes: BoxS[]; bomId: string }
interface MouldS { m: MouldDef; busyUntil: number; shots: number; lastPm: number; pmDue: boolean; lastMachine: string | null; ranOnce: boolean; skipPm: boolean }
interface Job { ps: PS; target: number; total: number; remaining: number; stock: Map<string, { lot: LotS; q: number }[]>; startedDay: number; bookings: number }
interface MS { m: MachineDef; job: Job | null; lastMould: MouldS | null; blocked: Set<number>; ranDays: number; pmQueue: MouldS[] }
interface PoS { row: Row; supplierCode: string; lines: { row: Row; item: ItemDef; qty: number; received: number; price: number }[]; coa: boolean; id: string }

export interface SimResult { rows: Record<string, Row[]>; stats: Record<string, number | string>; bomIds: Map<string, string>; mouldLastPm: Map<string, number>; startDay: Date }

export function simulate(m: Masters, rng: Rng, users: Users, now: Date): SimResult {
  const ND = DAYS;
  const nowMs = now.getTime();
  const localToday = new Date(nowMs + IST);
  const T0 = Date.UTC(localToday.getUTCFullYear(), localToday.getUTCMonth(), localToday.getUTCDate()) - (ND - 1) * DAY;
  const tOf = (d: number, hh: number, mm = 0) => T0 + d * DAY + (hh * 60 + mm) * 60_000 - IST;
  const dayOf = (t: number) => Math.floor((t + IST - T0) / DAY);
  const dow = (d: number) => new Date(T0 + d * DAY).getUTCDay();
  const dateOnly = (d: number) => new Date(T0 + d * DAY);
  const startDate = new Date(T0);
  const monthStartDay = (k: number) => Math.round((Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + k, 1) - T0) / DAY);

  // ── ids, numbers, rows ──
  let idc = 0;
  const nid = (p: string) => `${p}${(++idc).toString(36).padStart(8, "0")}`;
  const cnt = { po: 0, ge: 0, grn: 0, mr: 0, lot: 0, pb: 0, bx: 0, dc: 0, sc: 0, rtv: 0 };
  const stamp = (t: number) => new Date(t).toISOString().slice(2, 10).replace(/-/g, "");
  const docNo = (prefix: string, key: keyof typeof cnt, t: number) => `${prefix}-${stamp(t)}-${pad(++cnt[key])}`;
  const tables = [
    "purchaseOrder", "purchaseOrderLine", "gateEntry", "grn", "grnLine", "lot", "qcInspection", "stockBalance", "stockTransaction", "materialRequest",
    "materialRequestLine", "issueLine", "productionBooking", "bookingConsumption", "productionLotUse", "scrapDisposition", "fgBox", "dispatch", "dispatchLine",
    "returnableLedger", "demandImport", "customerPo", "demandLine", "downtime", "pmRecord", "repairTicket", "planSlot", "stockCount", "stockCountLine", "returnToVendor", "firstOff",
  ] as const;
  const R: Record<string, Row[]> = Object.fromEntries(tables.map((t) => [t, [] as Row[]]));

  // ── event queue, processed in time order ──
  interface Ev { t: number; n: number; fn: () => void }
  const buckets = new Map<number, Ev[]>();
  let evSeq = 0, curT = tOf(0, 0);
  const at = (t: number, fn: () => void) => {
    if (t > nowMs) return;
    t = Math.max(t, curT);
    const d = dayOf(t);
    let b = buckets.get(d);
    if (!b) { b = []; buckets.set(d, b); }
    const ev = { t, n: evSeq++, fn };
    let lo = 0, hi = b.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (b[mid].t <= ev.t) lo = mid + 1; else hi = mid; }
    b.splice(lo, 0, ev);
  };

  // ── stock state ──
  const storageIds = new Set(m.locations.filter((l) => l.type === "STORAGE").map((l) => l.id));
  const stgFor = (it: ItemDef) => (it.category === "RM_RESIN" || it.category === "RM_MASTERBATCH" ? m.staging[0] : m.staging[1]);
  const locId = (code: string) => m.locByCode.get(code)!.id;
  const inv = new Map<string, { avail: number; pending: number; onOrder: number; ema: number; today: number; maxIssue: number }>();
  const invOf = (it: ItemDef) => {
    let v = inv.get(it.id);
    if (!v) { v = { avail: 0, pending: 0, onOrder: 0, ema: it.dailyUse, today: 0, maxIssue: 0 }; inv.set(it.id, v); }
    return v;
  };
  const lots: LotS[] = [];
  const itemLots = new Map<string, LotS[]>();
  const newLot = (it: ItemDef, t: number, o: { qty: number; qc: string; pdi?: string; supplierLotNo: string; grnLineId?: string; bags?: number; expiry?: Date }) => {
    const id = nid("lot");
    const number = docNo("LOT", "lot", t);
    const row: Row = {
      id, lotNumber: number, itemId: it.id, grnLineId: o.grnLineId ?? null, supplierLotNo: o.supplierLotNo, bags: o.bags ?? null, receivedQty: o.qty,
      receivedAt: new Date(t), expiryDate: o.expiry ?? null, qcStatus: o.qc, pdiStatus: o.pdi ?? "NOT_REQUIRED", pdiNote: null, pdiById: null, pdiAt: null,
    };
    R.lot.push(row);
    const lot: LotS = { id, number, item: it, qc: o.qc, pdi: o.pdi ?? "NOT_REQUIRED", bal: new Map(), storage: 0, receivedAt: t, row, inList: true };
    lots.push(lot);
    const list = itemLots.get(it.id);
    if (list) list.push(lot); else itemLots.set(it.id, [lot]);
    return lot;
  };
  const move = (lot: LotS, loc: string, delta: number) => {
    lot.bal.set(loc, round((lot.bal.get(loc) ?? 0) + delta, 3));
    if (storageIds.has(loc)) {
      lot.storage = round(lot.storage + delta, 3);
      if (delta > 0 && !lot.inList) { const l = itemLots.get(lot.item.id); if (l) { l.unshift(lot); lot.inList = true; } } // stock came back to a used-up lot
      if (lot.qc === "APPROVED" || lot.qc === "DEVIATED") { const v = invOf(lot.item); v.avail = round(v.avail + delta, 3); }
    }
  };
  const txn = (type: string, lot: LotS, loc: string | null, qty: number, refType: string | null, refId: string | null, t: number, userId: string, note?: string) => {
    R.stockTransaction.push({ id: nid("txn"), type, lotId: lot.id, locationId: loc, qty, refType, refId, clientUuid: null, note: note ?? null, userId, createdAt: new Date(t) });
  };
  const takeFifo = (it: ItemDef, qty: number) => {
    const list = itemLots.get(it.id);
    const picks: { lot: LotS; loc: string; q: number }[] = [];
    if (!list) return picks;
    while (list.length && list[0].storage <= 1e-9 && list[0].qc !== "PENDING_QC") list.shift()!.inList = false; // used up
    let left = qty;
    for (const lot of list) {
      if (left <= 1e-9) break;
      if ((lot.qc !== "APPROVED" && lot.qc !== "DEVIATED") || lot.storage <= 1e-9) continue;
      for (const [loc, q] of lot.bal) {
        if (!storageIds.has(loc) || q <= 1e-9) continue;
        const take = round(Math.min(q, left), 3);
        picks.push({ lot, loc, q: take });
        left = round(left - take, 3);
        if (left <= 1e-9) break;
      }
    }
    return picks;
  };

  // ── states ──
  const psOf = new Map<number, PS>();
  const PSS: PS[] = m.products.map((p) => { const ps: PS = { p, lines: [], fg: 0, wip: 0, boxes: [], bomId: "" }; psOf.set(p.idx, ps); return ps; });
  const psByCust = new Map<string, PS[]>(m.customers.map((c) => [c.id, [] as PS[]]));
  for (const ps of PSS) psByCust.get(ps.p.customer.id)!.push(ps);
  const mouldS = new Map<string, MouldS>(m.moulds.map((md) => [md.id, { m: md, busyUntil: 0, shots: md.openingShots, lastPm: Math.max(0, md.openingShots - rng.int(0, md.pmInterval)), pmDue: false, lastMachine: null, ranOnce: !md.isNew, skipPm: false }]));
  for (const ms of mouldS.values()) ms.pmDue = ms.shots - ms.lastPm >= ms.m.pmInterval;
  const machS: MS[] = m.machines.map((mc) => ({ m: mc, job: null, lastMould: null, blocked: new Set(), ranDays: 0, pmQueue: [] }));
  const cust = new Map<string, CustomerDef>(m.customers.map((c) => [c.id, c]));
  void cust;

  // bom ids are assigned here so the loader can create BOMs with the same ids
  const bomIds = new Map<string, string>();
  for (const p of m.products) { const id = nid("bom"); bomIds.set(p.item.id, id); psOf.get(p.idx)!.bomId = id; }

  // holidays (plant shut): Independence Day, Ganesh Chaturthi, Gandhi Jayanti, Dussehra, Diwali
  const holidays = new Set<number>();
  for (const [mo, dd] of [[7, 15], [8, 14], [9, 2], [9, 20], [10, 9], [10, 10]] as const) {
    const d = Math.round((Date.UTC(startDate.getUTCFullYear(), mo, dd) - T0) / DAY);
    if (d >= 0 && d < ND) holidays.add(d);
  }
  const powerCuts = new Map<number, Shift>();
  for (const d of [23, 67, 112, 150]) powerCuts.set(d, rng.pick(["A", "B", "C"] as Shift[]));

  const drivers = ["Ramesh", "Suresh", "Mahesh", "Dinesh", "Rakesh", "Ganesh", "Anil", "Sunil", "Vijay", "Sanjay", "Manoj", "Deepak", "Ajay", "Rajesh", "Santosh"];
  const plate = (c: CustomerDef) => `${c.vehiclePrefix}${String.fromCharCode(65 + rng.int(0, 25))}${String.fromCharCode(65 + rng.int(0, 25))}${rng.int(1000, 9999)}`;
  const pickTime = (d: number, h1: number, h2: number) => tOf(d, h1, 0) + Math.floor(rng.next() * (h2 - h1) * 60) * 60_000;
  const isWorking = (d: number) => dow(d) !== 0 && !holidays.has(d);

  // ───────────────────────── demand ─────────────────────────
  const dueDays = (k: number) => [5, 12, 19, 26].map((dd) => {
    let d = Math.round((Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + k, dd) - T0) / DAY);
    if (dow(d) === 0) d -= 1;
    return d;
  });
  const addLine = (ps: PS, type: DL["type"], qty: number, due: number, createdAt: number, importId: string | null, ref: string | null) => {
    const row: Row = {
      id: nid("dem"), importId, customerId: ps.p.customer.id, fgItemId: ps.p.item.id, dueDate: dateOnly(due), qty, shippedQty: 0, customerRef: ref, type, createdAt: new Date(createdAt),
    };
    R.demandLine.push(row);
    ps.lines.push({ row, qty, shipped: 0, due, type, deleted: false });
  };
  let refSeq = 0;
  const importMonth = (k: number, d: number, t: number, createdAtOverride?: number) => {
    const created = createdAtOverride ?? t;
    const monthLabel = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + k, 1)).toLocaleString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
    const yymm = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + k, 1)).toISOString().slice(2, 7).replace("-", "");
    const dues = dueDays(k);
    for (const c of m.customers) {
      const mine = psByCust.get(c.id)!;
      const importId = nid("dim");
      const rows: DL[] = [];
      let replaced = 0;
      // the tentative forecast for this month is replaced by the real schedule
      for (const ps of mine) for (const l of ps.lines) if (l.type === "FORECAST" && !l.deleted && l.due >= monthStartDay(k) && l.due < monthStartDay(k + 1)) { l.deleted = true; replaced++; }
      let n = 0;
      const before = R.demandLine.length;
      // One customer PO covers 10-30 parts (a leftover under 10 joins the last PO), each with its Wk1-Wk4 deliveries.
      const ordering = mine.filter((ps) => ps.p.monthQty[k] > 0);
      const refOf = new Map<PS, string>();
      for (let i = 0; i < ordering.length;) {
        let size = rng.int(10, 30);
        if (ordering.length - (i + size) < 10) size = ordering.length - i;
        const ref = `${c.code.slice(4)}${yymm}-${pad(++refSeq)}`;
        for (const ps of ordering.slice(i, i + size)) refOf.set(ps, ref);
        i += size;
      }
      for (const ps of mine) {
        const q = ps.p.monthQty[k];
        if (q > 0) {
          const ref = refOf.get(ps)!;
          const w = [0.2, 0.3, 0.3, 0.2].map((x) => x * rng.between(0.8, 1.2));
          const ws = w.reduce((a, b) => a + b, 0);
          dues.forEach((due, i) => {
            if (due < 2) return;
            const qty = Math.max(ps.p.boxQty, Math.round(((q * w[i]) / ws) / ps.p.boxQty) * ps.p.boxQty);
            addLine(ps, "FIRM", qty, due, created, importId, `${ref}/W${i + 1}`); n++;
          });
          // an occasional spot order on top of the schedule
          if (rng.chance(0.035)) {
            const sd = Math.max(d + 1, monthStartDay(k) + rng.int(2, 20));
            const sq = Math.max(ps.p.boxQty, Math.round((q * rng.between(0.25, 0.5)) / ps.p.boxQty) * ps.p.boxQty);
            const due = sd + rng.int(5, 10);
            at(tOf(sd, 10), () => addLine(ps, "SPOT", sq, due, tOf(sd, 10), null, `SPOT-${c.code.slice(4)}${yymm}-${pad(++refSeq)}`));
          }
        }
        // tentative next month (Wk1-Wk4)
        const nq = ps.p.monthQty[k + 1];
        if (nq > 0 && k + 1 < 8) {
          const nd = dueDays(k + 1);
          nd.forEach((due) => { addLine(ps, "FORECAST", Math.max(ps.p.boxQty, Math.round((nq * 0.25 * rng.between(0.8, 1.2)) / ps.p.boxQty) * ps.p.boxQty), due, created, importId, null); n++; });
        }
      }
      void rows;
      const added = R.demandLine.length - before;
      if (added > 0 || replaced > 0) {
        R.demandImport.push({ id: importId, fileName: `${c.name} - ${monthLabel} schedule.xlsx`, rowCount: n, replaced, userId: users.planner, createdAt: new Date(created) });
      }
    }
    // forecast rows superseded by this import leave the table
    const dead = new Set<string>();
    for (const ps of PSS) for (const l of ps.lines) if (l.deleted) dead.add(l.row.id as string);
    if (dead.size) R.demandLine = R.demandLine.filter((r) => !dead.has(r.id as string));
  };
  const needFor = (ps: PS, d: number, horizon: number) => {
    let due = Infinity, tot = 0;
    for (const l of ps.lines) {
      if (l.type === "FORECAST" || l.deleted) continue;
      const rem = l.qty - l.shipped;
      if (rem <= 0) continue;
      if (l.due <= d + horizon) { tot += rem; if (l.due < due) due = l.due; }
    }
    return { net: tot - ps.fg - ps.wip, due };
  };
  const allocateShipment = (ps: PS, qty: number) => {
    let left = qty;
    const open = ps.lines.filter((l) => l.type !== "FORECAST" && !l.deleted && l.qty - l.shipped > 0).sort((a, b) => a.due - b.due);
    for (const l of open) {
      if (left <= 0) break;
      const take = Math.min(l.qty - l.shipped, left);
      l.shipped += take; left -= take;
    }
  };

  // ───────────────────────── purchasing and receiving ─────────────────────────
  const purchasable = m.items.filter((i) => ["RM_RESIN", "RM_MASTERBATCH", "BOP", "PACKAGING"].includes(i.category) && i.dailyUse > 0);
  const openPos: PoS[] = [];
  const drift = (d: number) => 1 + 0.025 * Math.sin(d / 40) + 0.01 * Math.sin(d / 7);
  const QC_RANGE: Record<string, { mfi: [number, number]; den: [number, number]; ten: [number, number]; mois: [number, number] }> = {
    PP: { mfi: [10, 24], den: [0.895, 0.91], ten: [25, 34], mois: [0.01, 0.06] }, "PP-TD20": { mfi: [10, 20], den: [1.02, 1.06], ten: [24, 30], mois: [0.01, 0.06] },
    HDPE: { mfi: [5, 20], den: [0.94, 0.96], ten: [22, 30], mois: [0.01, 0.05] }, LDPE: { mfi: [20, 50], den: [0.915, 0.925], ten: [10, 16], mois: [0.01, 0.05] },
    ABS: { mfi: [15, 35], den: [1.03, 1.06], ten: [40, 48], mois: [0.05, 0.18] }, "PC-ABS": { mfi: [10, 25], den: [1.1, 1.15], ten: [45, 55], mois: [0.05, 0.15] },
    PC: { mfi: [8, 20], den: [1.19, 1.21], ten: [58, 66], mois: [0.05, 0.15] }, PA6: { mfi: [20, 45], den: [1.13, 1.15], ten: [70, 82], mois: [0.05, 0.2] },
    "PA6-GF30": { mfi: [10, 25], den: [1.35, 1.38], ten: [150, 175], mois: [0.05, 0.2] }, PA66: { mfi: [20, 45], den: [1.13, 1.15], ten: [75, 85], mois: [0.05, 0.2] },
    "PA66-GF30": { mfi: [10, 25], den: [1.35, 1.38], ten: [160, 185], mois: [0.05, 0.2] }, POM: { mfi: [8, 30], den: [1.40, 1.42], ten: [60, 70], mois: [0.02, 0.1] },
    PBT: { mfi: [15, 35], den: [1.30, 1.32], ten: [50, 58], mois: [0.02, 0.1] }, "PBT-GF30": { mfi: [10, 25], den: [1.52, 1.55], ten: [110, 130], mois: [0.02, 0.1] },
    PS: { mfi: [6, 18], den: [1.04, 1.06], ten: [40, 52], mois: [0.01, 0.05] }, HIPS: { mfi: [4, 14], den: [1.03, 1.05], ten: [20, 30], mois: [0.01, 0.05] },
    TPE: { mfi: [10, 30], den: [0.88, 0.95], ten: [6, 14], mois: [0.02, 0.1] },
  };
  const BAD_REMARKS: Record<string, string[]> = {
    RM_RESIN: ["Moisture above the limit; material is damp", "Black specks and contamination in the sample", "MFI far outside the COA range", "Bags torn and material wet"],
    RM_MASTERBATCH: ["Colour does not match the approved standard", "Pellets are fused together; lumps in the bag"],
    BOP: ["Thread gauge no-go on 3 of 20 samples", "Plating is peeling on the sample", "Size is out of tolerance on the sample"],
    PACKAGING: ["Carton ply is weaker than the specification", "Size is 6 mm short of the drawing", "Print is smudged on the batch"],
  };

  const procure = (d: number) => {
    const t = tOf(d, 10, 30);
    const groups = new Map<string, { sup: ItemDef["suppliers"][number]; coa: boolean; lines: { item: ItemDef; qty: number; price: number }[]; expedite: boolean }>();
    for (const it of purchasable) {
      const v = invOf(it);
      const lead = it.suppliers[0].supplier.leadTimeDays;
      const reorder = Math.max(v.ema * (lead + 10), v.maxIssue * 2, it.minStock);
      const proj = v.avail + v.pending + v.onOrder;
      if (process.env.SEED_TRACE && it.code === process.env.SEED_TRACE && d % 10 === 0) console.log(d, { avail: v.avail, pending: v.pending, onOrder: v.onOrder, ema: round(v.ema, 1), maxIssue: v.maxIssue, reorder: round(reorder, 0), proj });
      if (proj > reorder) continue;
      const max = Math.max(v.ema * (lead + 34), v.maxIssue * 4);
      const qty = Math.max(it.moq, ceilTo(max - proj, it.step));
      const sup = it.suppliers.length > 1 && rng.chance(0.25) ? it.suppliers[1] : it.suppliers[0];
      const coa = it.requiresCoa;
      const key = `${sup.supplier.code}|${coa}`;
      let g = groups.get(key);
      if (!g) { g = { sup, coa, lines: [], expedite: false }; groups.set(key, g); }
      g.lines.push({ item: it, qty, price: round(sup.price * drift(d), 4) });
      if (v.avail < v.ema * 3) g.expedite = true;
    }
    for (const g of groups.values()) {
      const poId = nid("po");
      const sup = g.sup.supplier;
      const poNumber = docNo("PO", "po", t);
      const lead = sup.leadTimeDays;
      const row: Row = {
        id: poId, poNumber, externalRef: rng.chance(0.25) ? `${sup.code.slice(4)}/${stamp(t).slice(0, 4)}/${pad(rng.int(1, 9999))}` : null, supplierId: sup.id,
        segment: g.coa ? "AUTOMOTIVE" : "NON_AUTOMOTIVE", status: "APPROVED", expedite: g.expedite,
        expediteNote: g.expedite ? "Stock is below 3 days of use; please deliver as early as you can" : null, createdAt: new Date(t), createdById: rng.chance(0.6) ? users.planner : users.store,
      };
      R.purchaseOrder.push(row);
      const po: PoS = { row, supplierCode: sup.code.slice(4), lines: [], coa: g.coa, id: poId };
      const eta = d + Math.max(2, Math.round(lead * (g.expedite ? 0.65 : 1)));
      for (const l of g.lines) {
        const lrow: Row = { id: nid("pol"), poId, itemId: l.item.id, qty: l.qty, receivedQty: 0, price: l.price, expectedDate: new Date(T0 + eta * DAY) };
        R.purchaseOrderLine.push(lrow);
        po.lines.push({ row: lrow, item: l.item, qty: l.qty, received: 0, price: l.price });
        invOf(l.item).onOrder += l.qty;
      }
      openPos.push(po);
      // deliveries: usually one, sometimes two
      const jitter = rng.chance(0.2) ? rng.int(2, 6) : rng.int(-1, 2); // some suppliers are late
      const first = eta + jitter;
      if (rng.chance(0.15)) {
        const share = rng.between(0.5, 0.7);
        at(tOf(first, 9), () => receive(po, first, share));
        const second = first + rng.int(4, 9);
        at(tOf(second, 9), () => receive(po, second, 1));
      } else at(tOf(first, 9), () => receive(po, first, 1));
    }
  };

  const receive = (po: PoS, d: number, share: number) => {
    let day = d;
    while (!isWorking(day)) day++;
    const late = day >= ND - 2 && rng.chance(0.65);
    const t = late ? tOf(day, 14, 0) + rng.int(0, 180) * 60_000 : tOf(day, 8, 40) + rng.int(0, 150) * 60_000;
    if (t > nowMs) return;
    const lines = po.lines.map((l) => ({ l, qty: share >= 1 ? round(l.qty - l.received, 3) : round(Math.floor((l.qty * share) / l.item.step) * l.item.step, 3) })).filter((x) => x.qty > 0);
    if (!lines.length) return;
    const sup = po.supplierCode;
    const geId = nid("ge");
    const geNo = docNo("GE", "ge", t);
    R.gateEntry.push({ id: geId, entryNumber: geNo, poId: po.id, vehicleNumber: `${rng.pick(["MH", "GJ", "TN", "KA", "HR", "DL"])}${rng.int(1, 40)}${String.fromCharCode(65 + rng.int(0, 25))}${String.fromCharCode(65 + rng.int(0, 25))}${rng.int(1000, 9999)}`, invoiceNumber: `${sup}/${stamp(t).slice(0, 4)}/${pad(rng.int(100, 9999))}`, arrivedAt: new Date(t) });
    const grnId = nid("grn");
    const grnNo = docNo("GRN", "grn", t + 15 * 60_000);
    R.grn.push({ id: grnId, grnNumber: grnNo, gateEntryId: geId, poId: po.id, coaUrl: po.coa ? `coa/${grnNo}.pdf` : null, createdAt: new Date(t + 15 * 60_000), createdById: users.store });
    for (const { l, qty } of lines) {
      const glId = nid("grl");
      R.grnLine.push({ id: glId, grnId, poLineId: l.row.id });
      const lot = newLot(l.item, t + 20 * 60_000, {
        qty, qc: "PENDING_QC", supplierLotNo: `${sup}${stamp(t).slice(0, 4)}-${pad(rng.int(1, 9999))}`, grnLineId: glId,
        bags: l.item.category === "RM_RESIN" || l.item.category === "RM_MASTERBATCH" ? Math.round(qty / 25) : undefined,
        expiry: l.item.shelfLifeDays ? new Date(t + l.item.shelfLifeDays * DAY) : undefined,
      });
      const stg = stgFor(l.item).id;
      move(lot, stg, qty);
      txn("GRN_IN", lot, stg, qty, "GRN", grnId, t + 20 * 60_000, users.store);
      l.received = round(l.received + qty, 3);
      l.row.receivedQty = l.received;
      const v = invOf(l.item);
      v.pending = round(v.pending + qty, 3);
      v.onOrder = round(v.onOrder - qty, 3);
      // QC: the same afternoon when it arrived in the morning, otherwise next working day
      const morning = t < tOf(day, 12);
      let qday = morning ? day : day + 1;
      while (!isWorking(qday)) qday++;
      const sameDay = morning && qday === day;
      at(pickTime(qday, sameDay ? 14 : 9, sameDay ? 17 : 12), () => qc(lot, po, l.price));
    }
    const done = po.lines.every((x) => x.received >= x.qty - 1e-6);
    po.row.status = done ? "CLOSED" : "PARTIAL";
  };

  const qc = (lot: LotS, po: PoS, price: number) => {
    const t = curT;
    const it = lot.item;
    const r = rng.next();
    const recent = dayOf(t) >= ND - 6;
    const badRate = (it.category === "RM_RESIN" ? 0.035 : it.category === "RM_MASTERBATCH" ? 0.03 : 0.02) * (recent ? 6 : 1);
    const decision = r < badRate ? "REJECTED" : r < badRate + 0.025 ? "DEVIATED" : "APPROVED";
    const range = it.polymerGrade ? QC_RANGE[it.polymerGrade] : undefined;
    const res: Row = {};
    let remarks: string;
    if (it.category === "RM_RESIN" && range) {
      res.mfi = round(rng.between(range.mfi[0], range.mfi[1]), 2);
      res.moisturePct = round(rng.between(range.mois[0], range.mois[1]), 3);
      res.density = round(rng.between(range.den[0], range.den[1]), 4);
      res.tensile = round(rng.between(range.ten[0], range.ten[1]), 1);
    }
    if (decision === "REJECTED") {
      remarks = rng.pick(BAD_REMARKS[it.category] ?? BAD_REMARKS.BOP);
      if (it.category === "RM_RESIN" && /oisture|wet|damp/.test(remarks)) res.moisturePct = round(rng.between(0.35, 0.8), 3);
      if (it.category === "RM_RESIN" && /MFI/.test(remarks) && range) res.mfi = round(range.mfi[1] * rng.between(1.4, 1.9), 2);
    } else if (decision === "DEVIATED") {
      remarks = it.category === "RM_RESIN" ? "MFI slightly above the limit; approved for non-critical parts only" : "Minor cosmetic difference; approved with QA note";
      if (it.category === "RM_RESIN" && range) res.mfi = round(range.mfi[1] * rng.between(1.03, 1.1), 2);
    } else remarks = it.category === "RM_RESIN" ? "Within specification; COA checked against the lot" : "Visual and dimension check OK";
    R.qcInspection.push({
      id: nid("qci"), lotId: lot.id, ...res, decision, remarks, coaUrl: null, countedQty: lot.row.receivedQty, inspectedAt: new Date(t), inspectedById: users.qa,
    });
    lot.qc = decision;
    lot.row.qcStatus = decision;
    const v = invOf(it);
    const qty = lot.row.receivedQty as number;
    v.pending = round(v.pending - qty, 3);
    const stg = stgFor(it).id;
    if (decision === "REJECTED") {
      at(pickTime(dayOf(t) + rng.int(1, 5), 10, 15), () => rtv(lot, po, price, remarks, res));
      return;
    }
    const bin = locId(it.homeBin!);
    move(lot, stg, -qty);
    txn("QC_RELEASE", lot, stg, -qty, "QC", null, t + 60_000, users.qa);
    move(lot, bin, qty);
    txn("QC_RELEASE", lot, bin, qty, "QC", null, t + 60_000, users.qa);
  };

  const rtv = (lot: LotS, po: PoS, price: number, reason: string, res: Row) => {
    const t = curT;
    const stg = stgFor(lot.item).id;
    const qty = lot.bal.get(stg) ?? 0;
    if (qty <= 0) return;
    const n = pad(++cnt.rtv);
    const id = nid("rtv");
    const results = [res.moisturePct !== undefined && `moisture ${res.moisturePct} %`, res.mfi !== undefined && `MFI ${res.mfi} g/10 min`].filter(Boolean).join(", ");
    const sup = m.supplierByCode.get(po.supplierCode)!;
    R.returnToVendor.push({
      id, rtvNumber: `RTV-${stamp(t)}-${n}`, debitNoteNumber: `DN-${stamp(t)}-${n}`, supplierId: sup.id, lotId: lot.id, qty, unitPrice: price,
      reason: results ? `${reason}. Results: ${results}.` : `${reason}.`, createdById: users.store, createdAt: new Date(t),
    });
    move(lot, stg, -qty);
    txn("RTV_OUT", lot, stg, -qty, "RTV", id, t, users.store, reason);
  };

  // ───────────────────────── production ─────────────────────────
  const blendKinds = ["RESIN", "MASTERBATCH", "REGRIND"];
  const needsOf = (p: ProductDef, target: number) => {
    const cav = p.mould.cavities;
    const shots = Math.ceil(target / (cav * (1 - p.rej)));
    const shotKg = (cav * p.partG + p.mould.runnerG) / 1000;
    return p.bom.map((l) => {
      let q: number;
      if (blendKinds.includes(l.kind)) q = shots * shotKg * (l.pct! / 100);
      else if (l.kind === "BOP") q = shots * cav * l.qtyPerPart!;
      else q = target * l.qtyPerPart!;
      return { line: l, qty: q };
    });
  };
  const canSupply = (needs: { line: BomLineDef; qty: number }[]) => {
    for (const n of needs) {
      const v = invOf(n.line.item);
      if (n.line.kind === "RESIN" || n.line.kind === "MASTERBATCH") { if (v.avail < n.qty * 0.85) return n.line.item; }
      else if (n.line.kind === "BOP") { if (v.avail < n.qty * 0.9) return n.line.item; }
      else if (n.line.kind === "PACKAGING") { if (v.avail < n.qty * 0.6) return n.line.item; }
    }
    return null;
  };

  let cand: { ps: PS; due: number }[] = [];
  const buildCandidates = (d: number) => {
    cand = [];
    for (const ps of PSS) {
      const { net, due } = needFor(ps, d, HORIZON);
      if (net > 0) cand.push({ ps, due });
    }
    cand.sort((a, b) => a.due - b.due);
  };

  const downRow = (ms: MS, d: number, sh: Shift, reason: string, minutes: number, mould: MouldS | null, note: string | null, t: number) => {
    R.downtime.push({ id: nid("dwn"), machineId: ms.m.id, mouldId: mould?.m.id ?? null, day: dateOnly(d), shift: sh, reason, minutes: Math.round(minutes), note, userId: users.prod, createdAt: new Date(t) });
  };

  const shortBy = new Map<string, number>();
  const diag: Record<string, number> = { calls: 0, empty: 0, wip: 0, notAllowed: 0, busy: 0, minLot: 0, noNeed: 0, short: 0, picked: 0 };
  const pickJob = (ms: MS, d: number, tNow: number, shortages: { item: ItemDef; ps: PS }[]): Job | null => {
    diag.calls++; if (!cand.length) diag.empty++;
    let best: { ps: PS; due: number } | null = null;
    let sameMould: { ps: PS; due: number } | null = null;
    let looked = 0;
    for (const c of cand) {
      const ps = c.ps;
      if (ps.wip > 0) { diag.wip++; continue; }
      const md = mouldS.get(ps.p.mould.id)!;
      if (!ps.p.mould.allowed.includes(ms.m)) { diag.notAllowed++; continue; }
      if (md.busyUntil > tNow) { diag.busy++; continue; }
      const { net, due } = needFor(ps, d, HORIZON);
      const out = shiftOutput(ps.p);
      if (net <= 0) { diag.noNeed++; continue; }
      if (net < Math.max(ps.p.boxQty, 0.3 * out) && due > d + 6) { diag.minLot++; continue; }
      const needs = needsOf(ps.p, Math.min(net, MAX_JOB_SHIFTS * out));
      const short = canSupply(needs);
      if (short) { diag.short++; shortBy.set(short.code, (shortBy.get(short.code) ?? 0) + 1); if (shortages.length < 2 && rng.chance(0.5)) shortages.push({ item: short, ps }); continue; }
      if (!best) best = { ps, due };
      if (ms.lastMould && ps.p.mould === ms.lastMould.m && (!sameMould || due < sameMould.due)) sameMould = { ps, due };
      if (++looked > 60) break;
      if (sameMould && best) break;
    }
    const chosen = sameMould && best && sameMould.due <= best.due + 5 ? sameMould : best;
    if (!chosen) return null;
    diag.picked++;
    const ps = chosen.ps;
    const out = shiftOutput(ps.p);
    const { net } = needFor(ps, d, HORIZON);
    const target = Math.round(Math.min(Math.max(net, Math.min(out * 0.6, ps.p.boxQty * 4)), MAX_JOB_SHIFTS * out));
    ps.wip += target;
    return { ps, target, total: target, remaining: target, stock: new Map(), startedDay: d, bookings: 0 };
  };

  const issueForJob = (job: Job, ms: MS, t: number, sh: Shift) => {
    const p = job.ps.p;
    const needs = needsOf(p, job.target);
    const mrId = nid("mr");
    const requests: Row[] = [];
    let short = false;
    let ratio = 1;
    const issueRows: Row[] = [];
    for (const n of needs) {
      let want = n.qty * 1.02;
      const k = n.line.kind;
      if (k === "RESIN") want = ceilTo(want, 25); else if (k === "MASTERBATCH") want = ceilTo(want, 5);
      else if (k === "REGRIND") want = Math.floor(want);
      else if (k === "BOP") want = ceilTo(want, 10); else want = Math.ceil(want);
      want = round(want, 3);
      const lineId = nid("mrl");
      const picks = takeFifo(n.line.item, want);
      const got = round(picks.reduce((s, x) => s + x.q, 0), 3);
      if (got < want - 1e-6) short = true;
      if ((k === "RESIN" || k === "MASTERBATCH") && got < n.qty) ratio = Math.min(ratio, got / n.qty);
      requests.push({ id: lineId, requestId: mrId, itemId: n.line.item.id, qty: want, issuedQty: got });
      for (const pk of picks) {
        move(pk.lot, pk.loc, -pk.q);
        txn("ISSUE", pk.lot, pk.loc, -pk.q, "ISSUE", lineId, t, users.store);
        issueRows.push({ id: nid("iss"), requestLineId: lineId, lotId: pk.lot.id, qty: pk.q, fifoOverrideReason: null, clientUuid: null, issuedById: users.store, issuedAt: new Date(t) });
        if (blendKinds.includes(k)) {
          const arr = job.stock.get(n.line.item.id) ?? [];
          arr.push({ lot: pk.lot, q: pk.q });
          job.stock.set(n.line.item.id, arr);
        }
      }
      invOf(n.line.item).today += got;
      invOf(n.line.item).maxIssue = Math.max(invOf(n.line.item).maxIssue, got);
    }
    R.materialRequest.push({ id: mrId, requestNumber: docNo("MR", "mr", t), status: short ? "PARTIAL" : "ISSUED", machineId: ms.m.id, requestedById: users.prod, createdAt: new Date(t - 20 * 60_000) });
    R.materialRequestLine.push(...requests);
    R.issueLine.push(...issueRows);
    if (ratio < 0.999) { const nt = Math.floor(job.target * ratio); job.ps.wip -= job.target - nt; job.target = nt; job.remaining = nt; job.total = nt; }
    void sh;
  };

  const draw = (job: Job, itemId: string, qty: number) => {
    const arr = job.stock.get(itemId);
    const used: { lot: LotS; q: number }[] = [];
    if (!arr) return used;
    let left = qty;
    while (left > 1e-9 && arr.length) {
      const h = arr[0];
      const take = Math.min(h.q, left);
      used.push({ lot: h.lot, q: round(take, 3) });
      h.q = round(h.q - take, 3); left = round(left - take, 3);
      if (h.q <= 1e-9) arr.shift();
    }
    return used;
  };

  const planDay = new Map<string, { kind: string; mould: MouldS | null; ps: PS | null }>();
  const machineBusy = { shifts: 0, run: 0 };
  const stats = { bookings: 0, goodParts: 0, rejectParts: 0, noMaterial: 0, idleShifts: 0, jobs: 0, shiftsRun: 0 };

  const shiftStart = (ms: MS, d: number, sh: Shift) => {
    const w = dow(d);
    if (w === 0 || holidays.has(d)) return;
    if (w === 6 && sh === "C") return;
    if (ms.blocked.has(d)) return;
    const t0 = tOf(d, SHIFTS.find((s) => s.k === sh)!.h);
    let clock = 0; // minutes into the shift
    let minLeft = 480;
    const shortages: { item: ItemDef; ps: PS }[] = [];
    // power cut hits every machine in the same shift
    if (powerCuts.get(d) === sh) { const mins = rng.int(35, 90); downRow(ms, d, sh, "POWER_CUT", mins, null, "Grid supply failure; generator not run for the machines", t0 + 30 * 60_000); clock += mins; minLeft -= mins; }
    if (!ms.job && rng.chance(0.004)) { const mins = rng.int(60, 240); downRow(ms, d, sh, "NO_OPERATOR", mins, null, "Operator absent; shift started late", t0); clock += mins; minLeft -= mins; }
    if (rng.chance(0.006)) {
      const mins = rng.int(60, 300);
      downRow(ms, d, sh, "MACHINE_BREAKDOWN", mins, null, rng.pick(["Hydraulic oil leak at the cylinder", "Heater band replaced on the barrel", "Nozzle blocked; cleaned and restarted", "Servo drive fault cleared", "Cooling water pump tripped", "Toggle lubrication line blocked"]), t0 + clock * 60_000);
      clock += mins; minLeft -= mins;
    }
    let segs = 0;
    while (minLeft >= 75 && segs < 3) {
      let job = ms.job;
      let startedNew = false;
      if (!job) {
        const tNow = t0 + clock * 60_000;
        job = pickJob(ms, d, tNow, shortages);
        if (!job) break;
        startedNew = true;
        ms.job = job;
        const md = mouldS.get(job.ps.p.mould.id)!;
        md.busyUntil = Infinity;
        stats.jobs++;
        const same = ms.lastMould === md;
        ms.lastMould = md;
        const co = same ? rng.int(25, 50) : Math.round(rng.int(60, 100) * (1 + job.ps.p.mould.minTon / 900));
        downRow(ms, d, sh, same ? "COLOUR_CHANGE" : "MOULD_CHANGE", co, md, same ? `Colour change to ${job.ps.p.variant}` : `Changeover to ${md.m.code}${ms.lastMould ? ` from ${ms.lastMould.m.code}` : ""}`, t0 + (clock + co) * 60_000);
        clock += co; minLeft -= co;
        const tIssue = t0 + Math.max(0, clock - co - 10) * 60_000;
        issueForJob(job, ms, tIssue, sh);
        if (job.target < Math.max(1, job.ps.p.boxQty * 0.5)) { // nothing could be issued: give the machine back
          job.ps.wip = Math.max(0, job.ps.wip - job.target);
          md.busyUntil = 0; ms.job = null; job = null;
          break;
        }
        // first-off after the set-up
        const fo = (status: string, extra: number, note: string | null) => {
          const decideAt = t0 + (clock + extra) * 60_000;
          const waiting = decideAt > nowMs; // QA has not got to it yet
          R.firstOff.push({
            id: nid("fo"), machineId: ms.m.id, bomId: job!.ps.bomId, shift: sh, status: waiting ? "PENDING" : status, note: same ? "Colour change" : "New set-up", requestedById: users.prod,
            decidedById: waiting ? null : users.qa, decidedAt: waiting ? null : new Date(decideAt), decisionNote: waiting ? null : note, createdAt: new Date(t0 + clock * 60_000),
          });
        };
        if (rng.chance(0.04)) { fo("REJECTED", 18, "Flash on the parting line; adjust clamp and re-submit"); clock += 40; minLeft -= 40; fo("APPROVED", 15, null); }
        else { fo("APPROVED", rng.int(12, 30), null); clock += 15; minLeft -= 15; }
        if (md.m.isNew && !md.ranOnce) {
          const mins = rng.int(120, 240);
          downRow(ms, d, sh, "TRIAL", mins, md, "T1 trial of the new mould", t0 + clock * 60_000);
          R.repairTicket.push({ id: nid("rep"), mouldId: md.m.id, kind: "TRIAL", summary: "T1 trial; short shots at the far cavity corrected by raising melt temperature", downtimeMin: mins, photoRef: `trial-${md.m.code}.jpg`, note: null, userId: users.prod, createdAt: new Date(t0 + clock * 60_000) });
          planDay.set(`${ms.m.id}|${d}`, { kind: "TRIAL", mould: md, ps: job.ps });
          clock += mins; minLeft -= mins; md.ranOnce = true;
        }
        if (minLeft < 45) break;
      }
      // a mould repair now and then
      const md = mouldS.get(job.ps.p.mould.id)!;
      if (!startedNew && rng.chance(0.004)) {
        const mins = rng.int(90, 300);
        const what = rng.pick(["Cooling line leak sealed", "Ejector pin replaced", "Parting line polished to remove flash", "Vent cleaned and re-polished", "Gate insert replaced", "Bent core pin replaced", "Hot sprue bush heater replaced"]);
        downRow(ms, d, sh, "MOULD_REPAIR", mins, md, what, t0 + clock * 60_000);
        R.repairTicket.push({ id: nid("rep"), mouldId: md.m.id, kind: "REPAIR", summary: what, downtimeMin: mins, photoRef: `repair-${md.m.code}-${d}.jpg`, note: null, userId: users.prod, createdAt: new Date(t0 + (clock + mins) * 60_000) });
        clock += mins; minLeft -= mins;
        if (minLeft < 45) break;
      }
      const p = job.ps.p;
      const cav = p.mould.cavities;
      const slow = 1 + rng.between(0, 0.1);
      const maxShots = Math.floor((minLeft * 60) / (p.mould.cycle * slow));
      const need = Math.ceil(job.remaining / (cav * (1 - p.rej)));
      const shots = Math.min(maxShots, need);
      if (shots <= 0) break;
      const mins = (shots * p.mould.cycle * slow) / 60;
      const parts = shots * cav;
      const reject = Math.min(parts, Math.round(parts * p.rej * rng.between(0.6, 1.5)));
      const good = parts - reject;
      clock += mins; minLeft -= mins;
      const end = t0 + Math.min(clock, 478) * 60_000;
      const done = good >= job.remaining * 0.97 || job.remaining - good < p.boxQty * 0.5;
      job.remaining -= good;
      const jobRef = job;
      if (done) { ms.job = null; md.busyUntil = end + 15 * 60_000; }
      segs++;
      const key = `${ms.m.id}|${d}`;
      if (!planDay.has(key)) planDay.set(key, { kind: "JOB", mould: md, ps: job.ps });
      const wasDone = done;
      at(end, () => bookShift(ms, jobRef, d, sh, shots, good, reject, wasDone, end));
    }
    if (segs > 0 && minLeft >= 25 && !ms.job && !shortages.length) {
      // the job finished with time left and nothing else was ready
      downRow(ms, d, sh, "NO_PLAN", minLeft, null, "Job finished; next order not ready for this machine", t0 + Math.min(clock, 470) * 60_000);
    }
    if (segs === 0 && minLeft >= 75) {
      stats.idleShifts++;
      if (shortages.length) {
        const s = shortages[0];
        const mins = rng.int(60, 180);
        downRow(ms, d, sh, "NO_MATERIAL", mins, null, `Waiting for ${s.item.code} (${s.item.name.replace(/^\S+ /, "")}) for ${s.ps.p.item.code}`, t0 + 60 * 60_000);
        stats.noMaterial++;
      } else if (rng.chance(0.3) && w !== 6) downRow(ms, d, sh, "NO_PLAN", 480, null, "No production order for this machine", t0 + 60 * 60_000);
    } else if (segs > 0) { stats.shiftsRun++; machineBusy.shifts++; }
  };

  const bookShift = (ms: MS, job: Job, d: number, sh: Shift, shots: number, good: number, reject: number, done: boolean, t: number) => {
    const ps = job.ps, p = ps.p, md = mouldS.get(p.mould.id)!;
    const cav = p.mould.cavities;
    const bookingNumber = docNo("PB", "pb", t);
    const bookingId = nid("pbk");
    const runner = p.mould.runnerG > 0 ? round(((shots * p.mould.runnerG) / 1000) * rng.between(0.97, 1.03), 3) : 0;
    const fgBin = locId(p.fgBin);
    // finished goods lot
    let fgLot: LotS | null = null;
    if (good > 0) {
      fgLot = newLot(p.item, t, { qty: good, qc: "APPROVED", pdi: "PENDING", supplierLotNo: bookingNumber });
      move(fgLot, fgBin, good);
      txn("PRODUCTION_IN", fgLot, fgBin, good, "PRODUCTION", bookingNumber, t, users.prod);
      ps.fg += good;
    }
    // regrind from the runner
    let rgLot: LotS | null = null;
    const rgItem = m.rg.get(p.bom[0].item.polymerGrade!);
    if (runner > 0 && rgItem) {
      rgLot = newLot(rgItem, t, { qty: runner, qc: "APPROVED", supplierLotNo: bookingNumber });
      const bin = locId(rgItem.homeBin!);
      move(rgLot, bin, runner);
      txn("REGRIND_IN", rgLot, bin, runner, "PRODUCTION", bookingNumber, t, users.prod);
    }
    // expected use, and which lots were actually fed
    const shotKg = (cav * p.partG + p.mould.runnerG) / 1000;
    const consumption: Row[] = [];
    const uses = new Map<string, number>();
    for (const l of p.bom) {
      let q: number;
      if (blendKinds.includes(l.kind)) q = (shots * shotKg * l.pct!) / 100;
      else if (l.kind === "BOP") q = l.qtyPerPart! * (good + reject);
      else q = l.qtyPerPart! * good;
      consumption.push({ id: nid("bco"), bookingId, itemId: l.item.id, expectedQty: round(q, 4) });
      if (blendKinds.includes(l.kind)) for (const u of draw(job, l.item.id, round(q, 3))) uses.set(u.lot.id, round((uses.get(u.lot.id) ?? 0) + u.q, 3));
    }
    R.productionBooking.push({
      id: bookingId, bookingNumber, bomId: ps.bomId, machineId: ms.m.id, shift: sh, shots, goodParts: good, rejectParts: reject, runnerKg: runner,
      regrindLotId: rgLot?.id ?? null, fgLotId: fgLot?.id ?? null, producedAt: new Date(t), userId: users.prod, note: rng.chance(0.03) ? rng.pick(["Short shots at start; corrected", "Colour streaks, purged material", "Mould sprayed with release agent", "Slow cycle: cooling water temperature high"]) : null,
    });
    R.bookingConsumption.push(...consumption);
    for (const [lotId, q] of uses) R.productionLotUse.push({ id: nid("plu"), bookingId, lotId, qty: q });
    stats.bookings++; stats.goodParts += good; stats.rejectParts += reject;
    job.bookings++;
    ps.wip = Math.max(0, ps.wip - good);
    md.shots += shots; md.lastMachine = ms.m.id; ms.lastMould = md;
    if (md.shots - md.lastPm >= md.m.pmInterval && !md.pmDue) { md.pmDue = true; }
    if (md.pmDue && !ms.pmQueue.includes(md)) ms.pmQueue.push(md);

    if (fgLot) {
      const lot = fgLot;
      at(t + 75 * 60_000, () => pack(ps, lot, ms, sh, bookingNumber, t));
      // final inspection: same afternoon for morning output, otherwise next morning
      const pd = dayOf(t) + (new Date(t + IST).getUTCHours() < 11 ? 0 : 1);
      let pday = pd; while (!isWorking(pday)) pday++;
      at(pickTime(pday, new Date(t + IST).getUTCHours() < 11 && pd === dayOf(t) ? 14 : 9, new Date(t + IST).getUTCHours() < 11 && pd === dayOf(t) ? 17 : 12), () => pdi(lot, ps));
    }
    if (reject > 0) at(pickTime(dayOf(t) + 1 + (dow(dayOf(t) + 1) === 0 ? 1 : 0), 10, 13), () => scrap(bookingId, bookingNumber, ps, reject));
    if (done) {
      ps.wip = 0;
      md.busyUntil = t + 10 * 60_000;
      // leftover material at the machine: sometimes returned to the store
      for (const [itemId, arr] of job.stock) {
        const left = round(arr.reduce((s, x) => s + x.q, 0), 3);
        if (left >= 2 && rng.chance(0.4)) {
          const ret = Math.floor(left * 0.9);
          const lot = arr[arr.length - 1].lot;
          const bin = locId(lot.item.homeBin!);
          move(lot, bin, ret);
          txn("RETURN", lot, bin, ret, "MACHINE_RETURN", null, t + 20 * 60_000, users.store, "Leftover returned from the machine");
        }
        void itemId;
      }
      if (job.ps.p.mould === ms.lastMould?.m) { /* keep lastMould for colour-change decisions */ }
    }
  };

  const pack = (ps: PS, lot: LotS, ms: MS, sh: Shift, bookingNumber: string, producedAt: number) => {
    const total = lot.row.receivedQty as number;
    const n = Math.floor(total / ps.p.boxQty);
    const rest = total - n * ps.p.boxQty;
    const loc = locId(ps.p.fgBin);
    for (let i = 0; i < n + (rest >= ps.p.boxQty * 0.1 ? 1 : 0); i++) {
      const q = i < n ? ps.p.boxQty : rest;
      const code = docNo("BX", "bx", curT);
      const row: Row = {
        id: nid("box"), boxCode: code, lotId: lot.id, customerId: ps.p.customer.id, locationId: loc, qty: q, shift: sh, machineCode: ms.m.code, batchCode: bookingNumber,
        producedDate: new Date(producedAt), status: "IN_STOCK", dispatchId: null, createdAt: new Date(curT),
      };
      R.fgBox.push(row);
      ps.boxes.push({ row, qty: q, lot, locId: loc });
    }
  };

  const pdi = (lot: LotS, ps: PS) => {
    const hold = rng.chance(0.015);
    if (hold) {
      lot.pdi = "HOLD"; lot.row.pdiStatus = "HOLD"; lot.row.pdiNote = rng.pick(["Dimensional check: boss height 0.15 mm over the limit", "Flash found on 3 of 20 samples", "Colour mismatch against the master sample", "Sink marks at the rib on 2 samples"]);
      lot.row.pdiById = users.qa; lot.row.pdiAt = new Date(curT);
      if (rng.chance(0.8)) at(curT + rng.int(2, 5) * DAY, () => {
        lot.pdi = "RELEASED"; lot.row.pdiStatus = "RELEASED"; lot.row.pdiNote = "Sorted 100%; rejected pieces removed, lot released"; lot.row.pdiAt = new Date(curT); lot.row.pdiById = users.qa;
      });
    } else { lot.pdi = "RELEASED"; lot.row.pdiStatus = "RELEASED"; lot.row.pdiById = users.qa; lot.row.pdiAt = new Date(curT); }
    void ps;
  };

  const scrap = (bookingId: string, bookingNumber: string, ps: PS, reject: number) => {
    const t = curT;
    const weight = round((reject * ps.p.partG) / 1000, 3);
    const hasBop = ps.p.bom.some((l) => l.kind === "BOP");
    const rgItem = m.rg.get(ps.p.bom[0].item.polymerGrade!);
    const regrind = !hasBop && rgItem && weight >= 0.2 && rng.chance(0.7);
    let lotId: string | null = null;
    if (regrind && rgItem) {
      const lot = newLot(rgItem, t, { qty: weight, qc: "APPROVED", supplierLotNo: bookingNumber });
      const bin = locId(rgItem.homeBin!);
      move(lot, bin, weight);
      txn("REGRIND_IN", lot, bin, weight, "SCRAP", bookingNumber, t, users.qa);
      lotId = lot.id;
    }
    R.scrapDisposition.push({ id: nid("scr"), bookingId, parts: reject, weightKg: weight, kind: regrind ? "REGRIND" : "WASTE", regrindLotId: lotId, note: regrind ? null : hasBop ? "Moulded-in inserts; cannot be reground" : "Degraded or contaminated; scrapped", approvedById: users.qa, createdAt: new Date(t) });
  };

  // ───────────────────────── dispatch ─────────────────────────
  const crateFor = (c: CustomerDef) => (c.segment === "AUTOMOTIVE" ? [m.crt[0], m.crt[3]] : [m.crt[1], m.crt[2]]);
  const dispatchDay = (c: CustomerDef, d: number) => {
    const t = tOf(d, 9, rng.int(0, 40));
    const chosen: { ps: PS; boxes: BoxS[]; qty: number; due: number }[] = [];
    for (const ps of psByCust.get(c.id)!) {
      if (!ps.boxes.length) continue;
      let wanted = 0, due = Infinity;
      for (const l of ps.lines) if (!l.deleted && l.type !== "FORECAST") { const rem = l.qty - l.shipped; if (rem > 0 && l.due <= d + 2) { wanted += rem; due = Math.min(due, l.due); } }
      if (wanted <= 0) continue;
      let acc = 0;
      const boxes: BoxS[] = [];
      for (const b of ps.boxes) {
        if (b.lot.pdi !== "RELEASED") continue;
        if (acc >= wanted) break;
        if (acc + b.qty > wanted + b.qty * 0.6) continue; // would overshoot the order by more than half a box
        boxes.push(b); acc += b.qty;
      }
      if (boxes.length) chosen.push({ ps, boxes, qty: acc, due });
    }
    if (!chosen.length) return;
    chosen.sort((a, b) => a.due - b.due);
    const take = chosen.slice(0, 35);
    const dispId = nid("dsp");
    const dcNo = docNo("DC", "dc", t);
    const doneAt = t + rng.int(100, 300) * 60_000;
    const completed = doneAt <= nowMs;
    const totalBoxes = take.reduce((s, x) => s + x.boxes.length, 0);
    R.dispatch.push({
      id: dispId, dcNumber: dcNo, customerId: c.id, vehicleNumber: plate(c), driverName: rng.pick(drivers), status: completed ? "DISPATCHED" : "LOADING", createdAt: new Date(t),
      dispatchedAt: completed ? new Date(doneAt) : null, createdById: users.disp,
    });
    for (const x of take) {
      R.dispatchLine.push({ id: nid("dsl"), dispatchId: dispId, itemId: x.ps.p.item.id, qty: x.qty });
      for (const b of x.boxes) {
        b.row.dispatchId = dispId;
        if (completed) {
          b.row.status = "DISPATCHED";
          move(b.lot, b.locId, -b.qty);
          txn("DISPATCH", b.lot, b.locId, -b.qty, "DISPATCH", dcNo, doneAt, users.disp);
        }
      }
      x.ps.boxes = x.ps.boxes.filter((b) => !x.boxes.includes(b));
      if (completed) { x.ps.fg -= x.qty; allocateShipment(x.ps, x.qty); }
    }
    if (completed) {
      // returnable crates go out with the load and come back later
      const crate = rng.pick(crateFor(c));
      const qty = Math.max(1, Math.ceil(totalBoxes / (crate.code === "CRT-3" ? 24 : crate.code === "CRT-4" ? 12 : 5)));
      R.returnableLedger.push({ id: nid("rtl"), customerId: c.id, itemId: crate.id, move: "ISSUED", qty, dispatchId: dispId, note: null, userId: users.disp, createdAt: new Date(doneAt) });
      if (rng.chance(0.85)) {
        const back = Math.max(1, qty - (rng.chance(0.25) ? rng.int(1, Math.max(1, Math.floor(qty * 0.2))) : 0));
        at(pickTime(d + rng.int(6, 16), 10, 16), () => R.returnableLedger.push({ id: nid("rtl"), customerId: c.id, itemId: crate.id, move: "RETURNED", qty: back, dispatchId: null, note: "Returned empty with the next visit", userId: users.disp, createdAt: new Date(curT) }));
      }
    }
  };

  // ───────────────────────── stock counts ─────────────────────────
  const stockCount = (d: number, decide: boolean, leaveOpen = false) => {
    const t = tOf(d, 14, 0);
    const racks = ["R1", "R2", "R3", "B1", "B2", "P1", "P2"];
    const taken = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const rack = rng.pick(racks);
      const bins = m.locations.filter((l) => l.rack === rack).filter((l) => lots.some((x) => (x.bal.get(l.id) ?? 0) > 0));
      if (!bins.length) continue;
      const bin = rng.pick(bins);
      if (taken.has(bin.id)) continue;
      taken.add(bin.id);
      const inBin = lots.filter((x) => (x.bal.get(bin.id) ?? 0) > 0.001 && (x.qc === "APPROVED" || x.qc === "DEVIATED")).slice(0, 8);
      if (!inBin.length) continue;
      const id = nid("scn");
      const number = docNo("SC", "sc", t);
      const status = leaveOpen ? "OPEN" : decide ? "APPROVED" : "SUBMITTED";
      const lines: Row[] = [];
      const diffs: { lot: LotS; delta: number }[] = [];
      for (const lot of inBin) {
        const sys = lot.bal.get(bin.id)!;
        const isKg = lot.item.uom === "KG";
        const delta = rng.chance(0.3) ? (isKg ? round(rng.between(-4, 2.5), 1) : Math.round(rng.between(-30, 15))) : 0;
        const counted = Math.max(0, round(sys + delta, 3));
        lines.push({ id: nid("scl"), countId: id, lotId: lot.id, systemQty: sys, countedQty: leaveOpen ? null : counted });
        if (!leaveOpen && Math.abs(counted - sys) > 1e-9) diffs.push({ lot, delta: round(counted - sys, 3) });
      }
      R.stockCount.push({
        id, countNumber: number, locationId: bin.id, status, countedById: users.store, submittedAt: leaveOpen ? null : new Date(t + 90 * 60_000),
        decidedById: decide ? users.admin : null, decidedAt: decide ? new Date(tOf(d + 1, 10, 30)) : null, note: decide && diffs.length ? "Differences accepted after a recount" : null, createdAt: new Date(t),
      });
      R.stockCountLine.push(...lines);
      if (decide) for (const x of diffs) { move(x.lot, bin.id, x.delta); txn("ADJUST", x.lot, bin.id, x.delta, "STOCK_COUNT", id, tOf(d + 1, 10, 30), users.admin, "Physical count"); }
    }
  };

  // ───────────────────────── plan, PM, daily loop ─────────────────────────
  const dayStart = (d: number) => {
    // today's issues and averages feed the reorder points
    if (d > 0) for (const v of inv.values()) { v.ema = v.ema * 0.93 + v.today * 0.07; v.today = 0; }
    at(tOf(d, 5, 55), () => buildCandidates(d));
    if (isWorking(d)) {
      at(tOf(d, 10, 30), () => procure(d));
      for (const c of m.customers) if (c.shipDays.includes(dow(d))) at(tOf(d, 9, 0), () => dispatchDay(c, d));
    }
    // preventive maintenance: a machine without a job loses the day
    for (const ms of machS) {
      if (ms.job || !isWorking(d) || ms.pmQueue.length === 0) continue;
      const md = ms.pmQueue[0];
      if (md.busyUntil > tOf(d, 6)) continue;
      if (md.skipPm || (d > ND - 30 && Number(md.m.code.slice(3)) % 7 === 0)) { ms.pmQueue.shift(); continue; } // a few left overdue on purpose
      ms.pmQueue.shift();
      ms.blocked.add(d);
      planDay.set(`${ms.m.id}|${d}`, { kind: "PM", mould: md, ps: null });
      at(tOf(d, 10, 0), () => {
        R.pmRecord.push({ id: nid("pmr"), mouldId: md.m.id, shotsAtPm: md.shots, checks: ["Clean vents and parting line", "Check ejector pins and return springs", "Flush cooling lines, check leaks", "Inspect gate and runner wear", "Grease guide pillars and bushes"].slice(0, rng.chance(0.8) ? 5 : 4).join("\n"), photoRef: `pm-${md.m.code}-${d}.jpg`, note: `PM at ${md.shots.toLocaleString("en-IN")} shots`, userId: users.prod, createdAt: new Date(curT) });
        md.lastPm = md.shots; md.pmDue = false;
      });
    }
    for (const ms of machS) for (const s of SHIFTS) at(tOf(d, s.h) + machS.indexOf(ms) * 1000, () => shiftStart(ms, d, s.k));
  };

  // opening balances at the start of day 0
  const opening = () => {
    const t = tOf(0, 0, 5);
    for (const it of purchasable) {
      const cover = it.suppliers[0].supplier.leadTimeDays + rng.int(16, 30);
      const qty = Math.max(it.step, ceilTo(it.dailyUse * cover, it.step));
      const lot = newLot(it, tOf(-6, 11), { qty, qc: "APPROVED", supplierLotNo: `OPENING-${it.code}`, bags: it.uom === "KG" ? Math.round(qty / 25) : undefined, expiry: it.shelfLifeDays ? new Date(tOf(-6, 11) + (it.shelfLifeDays - 60) * DAY) : undefined });
      const bin = locId(it.homeBin!);
      move(lot, bin, qty);
      txn("ADJUST", lot, bin, qty, "OPENING", null, t, users.admin, "Opening balance at go-live");
    }
    for (const rg of m.rg.values()) {
      const qty = rng.int(60, 400);
      const lot = newLot(rg, tOf(-6, 11), { qty, qc: "APPROVED", supplierLotNo: "OPENING-REGRIND" });
      const bin = locId(rg.homeBin!);
      move(lot, bin, qty);
      txn("ADJUST", lot, bin, qty, "OPENING", null, t, users.admin, "Opening balance at go-live");
    }
    // finished goods already on the shelf, boxed and released
    for (const ps of PSS) {
      const { net } = needFor(ps, 0, 21);
      void net;
      let want = 0;
      for (const l of ps.lines) if (l.type !== "FORECAST" && l.due <= 18) want += l.qty - l.shipped;
      if (want <= 0) continue;
      const qty = Math.round((want * rng.between(0.5, 1.1)) / ps.p.boxQty) * ps.p.boxQty;
      if (qty < ps.p.boxQty) continue;
      const lot = newLot(ps.p.item, tOf(-3, 15), { qty, qc: "APPROVED", pdi: "RELEASED", supplierLotNo: "OPENING-FG" });
      lot.row.pdiById = users.qa; lot.row.pdiAt = new Date(tOf(-2, 10));
      const bin = locId(ps.p.fgBin);
      move(lot, bin, qty);
      txn("ADJUST", lot, bin, qty, "OPENING", null, t + 15 * 60_000, users.admin, "Opening balance at go-live");
      ps.fg += qty;
      for (let i = 0; i < qty / ps.p.boxQty; i++) {
        const row: Row = { id: nid("box"), boxCode: docNo("BX", "bx", t + 20 * 60_000), lotId: lot.id, customerId: ps.p.customer.id, locationId: bin, qty: ps.p.boxQty, shift: null, machineCode: null, batchCode: "OPENING", producedDate: new Date(tOf(-3, 15)), status: "IN_STOCK", dispatchId: null, createdAt: new Date(t + 20 * 60_000) };
        R.fgBox.push(row);
        ps.boxes.push({ row, qty: ps.p.boxQty, lot, locId: bin });
      }
    }
    // crates already at the customers at go-live
    for (const c of m.customers) for (const crate of crateFor(c)) R.returnableLedger.push({ id: nid("rtl"), customerId: c.id, itemId: crate.id, move: "ISSUED", qty: rng.int(60, 400), dispatchId: null, note: "Opening balance", userId: users.admin, createdAt: new Date(t) });
  };

  // schedule the monthly customer schedules (25th of the month before) and the opening balances
  for (let k = 0; k <= 6; k++) {
    const d = k === 0 ? 0 : Math.max(0, monthStartDay(k) - 6);
    const dd = dow(d) === 0 ? d - 1 : d;
    at(tOf(Math.max(0, dd), 0, 10 + k), () => importMonth(k, Math.max(0, dd), curT, k === 0 ? tOf(-6, 11) : undefined));
  }
  at(tOf(0, 0, 20), opening); // runs after the first schedule is loaded
  // monthly stock counts: the last Saturday of each month decided Monday; the final one waits for approval
  const countDays: number[] = [];
  for (let k = 0; k <= 6; k++) { let d = monthStartDay(k + 1) - 2; while (dow(d) !== 6) d--; if (d > 5 && d < ND - 1) countDays.push(d); }
  countDays.forEach((d, i) => at(tOf(d, 14), () => stockCount(d, i < countDays.length - 1)));
  at(tOf(ND - 2, 14, 30), () => stockCount(ND - 2, false, false));

  // ── run ──
  for (let d = 0; d < ND; d++) {
    dayStart(d);
    const b = buckets.get(d);
    if (!b) continue;
    for (let i = 0; i < b.length; i++) { curT = b[i].t; b[i].fn(); }
    buckets.delete(d);
  }

  // ── plan slots: what ran each day, plus the next two weeks ──
  const slotRows = new Map<string, Row>();
  for (const [key, v] of planDay) {
    const [machineId, ds] = key.split("|");
    const d = Number(ds);
    if (d >= ND) continue;
    slotRows.set(key, { id: nid("pls"), machineId, startAt: new Date(tOf(d, 0)), endAt: new Date(tOf(d + 1, 0)), qty: v.ps ? Math.round(shiftOutput(v.ps.p) * 3) : null, kind: v.kind, mouldId: v.mould?.m.id ?? null, fgItemId: v.ps?.p.item.id ?? null, note: v.kind === "PM" ? "Preventive maintenance" : v.kind === "TRIAL" ? "New mould trial" : null, userId: users.planner, createdAt: new Date(tOf(Math.max(0, d - 3), 16)) });
  }
  // the coming two weeks: running jobs continue, then the most urgent parts
  buildCandidates(ND - 1);
  const planned = new Set<number>();
  const mouldPlanned = new Set<string>();
  for (const ms of machS) {
    let jobPs: PS | null = ms.job?.ps ?? null;
    let daysLeft = jobPs ? Math.max(1, Math.ceil(ms.job!.remaining / (shiftOutput(jobPs.p) * 3))) : 0;
    for (let d = ND; d < ND + 14; d++) {
      if (dow(d) === 0) continue;
      if (!jobPs || daysLeft <= 0) {
        const c = cand.find((x) => !planned.has(x.ps.p.idx) && x.ps.p.mould.allowed.includes(ms.m) && !mouldPlanned.has(x.ps.p.mould.id));
        if (!c) { jobPs = null; continue; }
        jobPs = c.ps; planned.add(c.ps.p.idx); mouldPlanned.add(c.ps.p.mould.id);
        daysLeft = Math.max(1, Math.ceil(Math.min(c.ps.p.monthQty[6] || 20_000, 5 * shiftOutput(c.ps.p)) / (shiftOutput(c.ps.p) * 3)));
      }
      const key = `${ms.m.id}|${d}`;
      slotRows.set(key, { id: nid("pls"), machineId: ms.m.id, startAt: new Date(tOf(d, 0)), endAt: new Date(tOf(d + 1, 0)), qty: Math.round(shiftOutput(jobPs.p) * 3), kind: "JOB", mouldId: jobPs.p.mould.id, fgItemId: jobPs.p.item.id, note: null, userId: users.planner, createdAt: new Date(nowMs - rng.int(1, 40) * 3_600_000) });
      daysLeft--;
      if (daysLeft <= 0) { mouldPlanned.delete(jobPs.p.mould.id); jobPs = null; }
    }
  }
  R.planSlot.push(...slotRows.values());

  // nothing may be stamped after "now": the shift that is running right now has its rows stamped at this moment
  const STAMPS = ["createdAt", "issuedAt", "producedAt", "dispatchedAt", "decidedAt", "arrivedAt", "inspectedAt", "submittedAt", "receivedAt", "pdiAt", "approvedAt"];
  for (const rows of Object.values(R)) for (const row of rows) for (const k of STAMPS) { const v = row[k]; if (v instanceof Date && v.getTime() > nowMs) row[k] = new Date(nowMs); }

  // ── balances come from where every lot's stock ended up ──
  for (const lot of lots) for (const [loc, qty] of lot.bal) R.stockBalance.push({ id: nid("bal"), lotId: lot.id, locationId: loc, qty });
  // demand shipped quantities
  for (const ps of PSS) for (const l of ps.lines) if (!l.deleted) l.row.shippedQty = l.shipped;

  // Customer POs: one per customer per monthly schedule import (every PO therefore carries 15+ parts); spot orders join the PO of the month they fall due.
  {
    const impAt = new Map(R.demandImport.map((i) => [i.id as string, (i.createdAt as Date).getTime()]));
    const groups = new Map<string, { customerId: string; importId: string; lines: Row[] }>();
    for (const r of R.demandLine) if (r.importId) {
      const k = `${r.importId}|${r.customerId}`;
      (groups.get(k) ?? groups.set(k, { customerId: r.customerId as string, importId: r.importId as string, lines: [] }).get(k)!).lines.push(r);
    }
    const code = new Map(m.customers.map((c) => [c.id as string, String(c.code).slice(-1)]));
    const byMonth = new Map<string, Row>();
    for (const g of groups.values()) {
      const firm = g.lines.filter((l) => l.type === "FIRM");
      const first = Math.min(...(firm.length ? firm : g.lines).map((l) => (l.dueDate as Date).getTime()));
      const d = new Date(first), mo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
      const ym = `${String(mo.getUTCFullYear()).slice(2)}${String(mo.getUTCMonth() + 1).padStart(2, "0")}`;
      const at = new Date(impAt.get(g.importId) ?? first);
      const po: Row = {
        id: nid("cpo"), customerId: g.customerId, poNumber: `PO-${code.get(g.customerId)}-${ym}`, poDate: new Date(Math.floor((at.getTime() + IST) / DAY) * DAY),
        month: mo, notes: "Monthly schedule: Wk1-Wk4 firm, next month tentative", status: "CONFIRMED", confirmedAt: at, createdAt: at, updatedAt: at,
      };
      R.customerPo.push(po);
      byMonth.set(`${g.customerId}|${mo.getTime()}`, po);
      for (const l of g.lines) { l.customerPoId = po.id; l.customerRef = po.poNumber; }
    }
    for (const r of R.demandLine) if (!r.customerPoId) {
      const d = r.dueDate as Date, mo = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
      const po = byMonth.get(`${r.customerId}|${mo}`);
      if (po) { r.customerPoId = po.id; r.customerRef = po.poNumber; }
    }
  }

  const open = R.demandLine.filter((r) => (r.type as string) !== "FORECAST");
  const late = open.filter((r) => dayOf((r.dueDate as Date).getTime() + IST) < ND - 8 && (r.shippedQty as number) < (r.qty as number));
  const shippedFull = open.filter((r) => (r.shippedQty as number) >= (r.qty as number)).length;
  const outStats: Record<string, number | string> = {
    ...stats, machineShiftsRun: machineBusy.shifts, firmSpotLines: open.length, linesShippedFull: shippedFull, linesMoreThan7DaysLate: late.length,
    ...Object.fromEntries(Object.entries(diag).map(([k, v]) => [`diag_${k}`, v])),
    purchaseOrders: cnt.po, lots: cnt.lot, boxes: cnt.bx, dispatches: cnt.dc, rtvs: cnt.rtv, stockCounts: cnt.sc, requests: cnt.mr,
  };
  void clamp;
  if (process.env.SEED_DEBUG) {
    console.log('short by item', [...shortBy].sort((a, b) => b[1] - a[1]).slice(0, 15));
    const lowest = [...inv].map(([id, v]) => ({ code: m.items.find((i) => i.id === id)!.code, ...v })).filter((x) => x.avail < x.ema * 2).slice(0, 15);
    console.log('items under 2 days', lowest);
    let stockButUnshipped = 0, noStock = 0, remTot = 0, looseTot = 0; const byCust = new Map<string, number>();
    for (const ps of PSS) {
      let rem = 0; for (const l of ps.lines) if (!l.deleted && l.type !== 'FORECAST' && l.due < ND - 1) rem += Math.max(0, l.qty - l.shipped);
      if (rem <= 0) continue; remTot += rem; byCust.set(ps.p.customer.code, (byCust.get(ps.p.customer.code) ?? 0) + rem);
      const boxed = ps.boxes.reduce((a, b) => a + b.qty, 0); looseTot += Math.max(0, ps.fg - boxed);
      if (ps.fg >= rem) stockButUnshipped++; else noStock++;
    }
    console.log({ overdueProducts_withStock: stockButUnshipped, overdueProducts_noStock: noStock, overdueRemainingParts: remTot, looseParts: looseTot }, [...byCust]);
    console.log('jobs open at end', machS.filter((x) => x.job).map((x) => `${x.m.code}:${x.job!.ps.p.item.code} since d${x.job!.startedDay} rem ${Math.round(x.job!.remaining)}/${Math.round(x.job!.total)} bk${x.job!.bookings}`).join(' | '));
    const byMachine = machS.map((x) => `${x.m.code}:${R.productionBooking.filter((b) => b.machineId === x.m.id).length}`);
    console.log(byMachine.join(' '));
  }
  return { rows: R, stats: outStats, bomIds, mouldLastPm: new Map([...mouldS].map(([id, v]) => [id, v.lastPm])), startDay: startDate };
}
