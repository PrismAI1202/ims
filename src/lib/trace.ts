// Traceability: the one sequence every search lands on, from the customer's PO to the proof of delivery. Pure: the loader is
// server/services/trace-chain.ts.

export const STAGES = [
  { name: "Customer PO", short: "PO" }, { name: "Production plan", short: "Plan" }, { name: "Material receipt & IQC", short: "GRN · IQC" },
  { name: "Put-away", short: "Put-away" }, { name: "MR slip & issue", short: "Issue" }, { name: "Production run", short: "Run" },
  { name: "First QC", short: "First QC" }, { name: "WIP store & assembly", short: "WIP" }, { name: "Final QC & packing", short: "Pack" },
  { name: "FG store", short: "FG" }, { name: "Dispatch", short: "Dispatch" }, { name: "Proof of delivery", short: "POD" },
] as const;

/** Where each stage sits, so a search can say "You searched here". */
export const AT = { po: 0, plan: 1, receipt: 2, putaway: 3, issue: 4, run: 5, firstQc: 6, wip: 7, pack: 8, fg: 9, dispatch: 10, pod: 11 } as const;

export type RawState = "done" | "active" | "todo";
/** `gap`: later stages happened, but nothing was recorded for this one. */
export type StageState = "done" | "active" | "next" | "todo" | "gap";

/** A stage nothing was recorded for is a gap when a later one has happened; the first one after what is done is up next. */
export function resolveStages(raw: RawState[]): StageState[] {
  const last = raw.findLastIndex((s) => s !== "todo");
  const active = raw.includes("active");
  return raw.map((s, i) => (s !== "todo" ? s : i < last ? "gap" : i === last + 1 && !active ? "next" : "todo"));
}

/** "Stage 10 of 12 done · FG store" */
export function statusLine(states: StageState[]): string {
  const active = states.lastIndexOf("active"), done = states.lastIndexOf("done");
  const i = active >= 0 ? active : done;
  if (i < 0) return "Nothing has happened yet";
  return `Stage ${i + 1} of ${states.length} ${active >= 0 ? "in progress" : "done"} · ${STAGES[i].name}`;
}

export interface CreditLine { id: string; due: Date; createdAt: Date; shipped: number }
export interface Shipment { id: string; at: Date; qty: number }

/**
 * Which loads went to which order lines. A dispatch doesn't say which PO it was for: shipping credits the customer's oldest due line of
 * the part first (`allocateShipment`), so the same order is replayed here. Returns line id -> dispatch ids.
 */
export function creditShipments(lines: CreditLine[], shipments: Shipment[]): Map<string, string[]> {
  const open = lines.filter((l) => l.shipped > 0).sort((a, b) => a.due.getTime() - b.due.getTime() || a.createdAt.getTime() - b.createdAt.getTime()).map((l) => ({ id: l.id, left: l.shipped }));
  const out = new Map<string, string[]>();
  let i = 0;
  for (const s of [...shipments].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id))) {
    let qty = s.qty;
    while (qty > 0 && i < open.length) {
      const take = Math.min(open[i].left, qty);
      if (take > 0) out.set(open[i].id, [...(out.get(open[i].id) ?? []), s.id]);
      open[i].left -= take; qty -= take;
      if (open[i].left <= 0) i++;
    }
  }
  return out;
}

/** The address of a search on the Traceability screen. */
export function traceHref(q: string, extra: Record<string, string | undefined> = {}): string {
  const p = new URLSearchParams({ q });
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  return `/trace?${p}`;
}
