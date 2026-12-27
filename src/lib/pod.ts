// Closing a customer PO: it is closed once all of it is sent and the customer's signed proof (POD) is in for every delivery. Worked out,
// never stored, so a POD taken off, or parts added to the PO, open it again. Pure; the loader is server/services/pod.ts.

export type PoClose = "sending" | "waiting" | "closed";

/** `deliveries` say whether each has a POD; goods sent before dispatches were recorded have none, and then one POD for the PO is enough. */
export function poClose(po: { lines: { qty: number; sent: number }[]; deliveries: { proved: boolean }[]; proofs: number }): PoClose {
  if (po.lines.length === 0 || po.lines.some((l) => l.sent < l.qty)) return "sending";
  return (po.deliveries.length ? po.deliveries.every((d) => d.proved) : po.proofs > 0) ? "closed" : "waiting";
}
