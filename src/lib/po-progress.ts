// PO tracker: where each delivery week of a customer PO stands. Pure: the loader (server/services/po-tracker.ts) gathers per part
// what is shipped, packed, QC-passed, waiting QC and planned; this credits it to the delivery lines.
//
// Plan days can be linked to a PO week, and the lots moulded on them carry that link (and so do boxes packed from those lots).
// Linked quantities go to their own week first. Anything unlinked, or more than the week still needs, is credited to the
// oldest-due open line of the part, the same rule dispatch uses.

export interface LineIn { id: string; customerId: string; dueDate: Date; qty: number; shipped: number }
export interface PlannedDay { day: string; qty: number; machine: string } // a machine-day of this part on the plan, from today
export interface StagePools {
  packed: Map<string, number>; // boxed and not yet shipped, by customer
  qcPassed: number;            // final inspection passed (or not needed), not yet boxed
  waitingQc: number;           // made, waiting final inspection or on hold
  assembly?: number;           // moulded, out for assembly
  wip?: number;                // moulded, still in the WIP store
  planned: PlannedDay[];       // sorted by day
}
export interface PartPools extends StagePools {
  linked?: Map<string, StagePools>; // tagged to one delivery line by the plan; not part of the shared pools above
}
export interface LineProgress {
  delivered: number; packed: number; qcPassed: number; waitingQc: number; assembly: number; wip: number; planned: number; notPlanned: number;
  toDo: number;                // qty still to ship
  linked: number;              // of packed..planned, how much came from stock and plan days tagged to this line
  readyBy: string | null;      // last plan day this line draws on
  mouldingNow: string[];       // machines running it today
}

const iso = (x: Date) => x.toISOString().slice(0, 10);

/** Credits one part's pools to its open delivery lines, oldest due first. Lines of every customer and PO for the part go in. */
export function allocatePart(lines: LineIn[], pools: PartPools, today: Date): Map<string, LineProgress> {
  const todayIso = iso(today);
  const copy = (s: StagePools): Required<StagePools> => ({ packed: new Map(s.packed), qcPassed: s.qcPassed, waitingQc: s.waitingQc, assembly: s.assembly ?? 0, wip: s.wip ?? 0, planned: s.planned.map((d) => ({ ...d })) });
  const shared = copy(pools);
  const sorted = [...lines].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.id.localeCompare(b.id));
  const out = new Map<string, LineProgress>();
  const left = new Map<string, number>();
  for (const l of sorted) {
    const toDo = Math.max(l.qty - l.shipped, 0);
    left.set(l.id, toDo);
    out.set(l.id, { delivered: Math.min(l.shipped, l.qty), packed: 0, qcPassed: 0, waitingQc: 0, assembly: 0, wip: 0, planned: 0, notPlanned: 0, toDo, linked: 0, readyBy: null, mouldingNow: [] });
  }

  // Takes what `from` can give towards line `l`, stage by stage.
  const credit = (l: LineIn, from: Required<StagePools>) => {
    const p = out.get(l.id)!;
    let want = left.get(l.id)!;
    const take = (have: number) => Math.max(0, Math.min(want, have));
    const box = take(from.packed.get(l.customerId) ?? 0); p.packed += box; want -= box; from.packed.set(l.customerId, (from.packed.get(l.customerId) ?? 0) - box);
    const qc = take(from.qcPassed); p.qcPassed += qc; want -= qc; from.qcPassed -= qc;
    const wq = take(from.waitingQc); p.waitingQc += wq; want -= wq; from.waitingQc -= wq;
    const as = take(from.assembly); p.assembly += as; want -= as; from.assembly -= as;
    const wi = take(from.wip); p.wip += wi; want -= wi; from.wip -= wi;
    for (const day of from.planned) {
      if (want <= 0) break;
      const t = take(day.qty);
      if (t <= 0) continue;
      day.qty -= t; want -= t; p.planned += t;
      if (!p.readyBy || day.day > p.readyBy) p.readyBy = day.day;
      if (day.day === todayIso && !p.mouldingNow.includes(day.machine)) p.mouldingNow.push(day.machine);
    }
    const given = left.get(l.id)! - want;
    left.set(l.id, want);
    return given;
  };

  // 1. Each line takes what is tagged to it. What is left of a tag (or tagged to a line that is no longer open) joins the shared pools.
  for (const [lineId, tagged] of pools.linked ?? []) {
    const rest = copy(tagged);
    const l = sorted.find((x) => x.id === lineId);
    if (l) out.get(l.id)!.linked += credit(l, rest);
    for (const [c, n] of rest.packed) if (n > 0) shared.packed.set(c, (shared.packed.get(c) ?? 0) + n);
    shared.qcPassed += rest.qcPassed;
    shared.waitingQc += rest.waitingQc;
    shared.assembly += rest.assembly;
    shared.wip += rest.wip;
    shared.planned.push(...rest.planned.filter((d) => d.qty > 0));
  }
  shared.planned.sort((a, b) => a.day.localeCompare(b.day));

  // 2. The shared pools go to the oldest-due lines first.
  for (const l of sorted) credit(l, shared);
  for (const l of sorted) out.get(l.id)!.notPlanned = left.get(l.id)!;
  return out;
}

/** `delivered`: all sent, waiting for proof of delivery. `closed`: proved too (lib/pod.ts; the loader sets it, not `poStatus`). */
export type PoState = "closed" | "delivered" | "overdue" | "at-risk" | "on-track" | "not-started";

/** Where a PO stands, from its delivery weeks: the worst of them. */
export function poStatus(weeks: (Omit<LineProgress, "toDo" | "mouldingNow" | "linked"> & { dueDate: string; qty: number })[], today: Date): PoState {
  const t = iso(today);
  const soon = iso(new Date(today.getTime() + 14 * 86_400_000));
  const open = weeks.filter((w) => w.delivered < w.qty);
  if (open.length === 0) return "delivered";
  if (open.some((w) => w.dueDate < t)) return "overdue";
  if (open.some((w) => (w.readyBy && w.readyBy > w.dueDate) || (w.notPlanned > 0 && w.dueDate <= soon))) return "at-risk";
  if (weeks.every((w) => w.delivered + w.packed + w.qcPassed + w.waitingQc + w.assembly + w.wip + w.planned === 0)) return "not-started";
  return "on-track";
}
