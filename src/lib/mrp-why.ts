import { basePo } from "@/lib/po-key";

// Why a material is needed: the customer orders behind its "Need", one line per product and PO. The lines always add up to Need.
// Pure: used by Materials to buy: the suggestions and the planner's requests.

export interface WhyUse {
  code: string; name: string;     // the product it goes into
  customer: string | null; po: string | null;
  kind: "job" | "order" | "estimate" | "stock"; // job: already on the machine plan, its material still in the stores. stock: parts made to refill the product's own stock, for no order
  run?: string;                   // the job, for kind "job": RUN-5
  due: string | null;             // the first delivery it is for, or the day the job takes it (YYYY-MM-DD)
  parts: number;                  // parts still to make for it
  qty: number;                    // of this material
}
export interface WhyDemand { customer: string; po: string | null; estimate: boolean; due: string; qty: number }
/** A product that is short: how many to make in all, what is covered already, and its orders. */
export interface WhyProduct { code: string; name: string; make: number; covered: number; demand: WhyDemand[] }

/**
 * Shares a material's need over the orders. Stock and planned output go to the earliest deliveries first; only the parts nothing covers
 * have to be made, so only they use material. What is made beyond the orders refills the product's stock. Jobs already planned come first.
 */
export function whyNeeded(drivers: { fgItemId: string; qty: number }[], products: Map<string, WhyProduct>, jobs: { run: string; code: string; name: string; at: string; parts: number; qty: number }[] = []): WhyUse[] {
  const out = jobs.map((j): WhyUse => ({ code: j.code, name: j.name, customer: null, po: null, kind: "job", run: j.run, due: j.at, parts: j.parts, qty: j.qty }));
  for (const d of drivers) {
    const p = products.get(d.fgItemId);
    if (!p || !(p.make > 0)) continue;
    const by = new Map<string, WhyUse>(), each = d.qty / p.make;
    let covered = Math.max(p.covered, 0), left = p.make;
    for (const o of [...p.demand].sort((a, b) => a.due.localeCompare(b.due))) {
      const got = Math.min(covered, o.qty), parts = Math.min(o.qty - got, left);
      covered -= got;
      if (parts <= 0) continue;
      left -= parts;
      const po = basePo(o.po), key = `${o.customer}|${po ?? ""}|${o.estimate}`, u = by.get(key);
      if (u) { u.parts += parts; u.qty += parts * each; }
      else by.set(key, { code: p.code, name: p.name, customer: o.customer, po, kind: o.estimate ? "estimate" : "order", due: o.due, parts, qty: parts * each });
    }
    out.push(...by.values());
    if (left > 1e-6) out.push({ code: p.code, name: p.name, customer: null, po: null, kind: "stock", due: null, parts: left, qty: left * each });
  }
  // Planned jobs, then orders by the day they are due, then estimates, then stock.
  const rank = { job: 0, order: 1, estimate: 2, stock: 3 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.due ?? "").localeCompare(b.due ?? "") || b.qty - a.qty);
}

/** One line of the list in words: what it is for. */
export const whyFor = (u: Pick<WhyUse, "kind" | "po" | "customer" | "run">) =>
  u.kind === "job" ? `${u.run}, on the machine plan` : u.kind === "stock" ? "To refill its stock" : u.kind === "estimate" ? `${u.customer}, estimate` : u.po ? [u.po, u.customer].filter(Boolean).join(", ") : u.customer ? `${u.customer}, no PO number` : "No PO named on the request";

/** How many customer POs (or orders without a number) are behind it. */
export const poCount = (uses: readonly WhyUse[]) => new Set(uses.filter((u) => u.kind === "order").map((u) => `${u.customer}|${u.po}`)).size;
