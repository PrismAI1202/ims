// Which customer PO an order line belongs to. Shared by the PO tracker, Customer demand and the machine plan.

/** Older schedules were loaded with one PO number per week ("A2607-0706/W1".."/W4"): those are one PO. */
export const basePo = (ref: string | null) => (ref ? ref.replace(/\s*\/\s*W(?:K)?\s*\d{1,2}$/i, "").trim() || ref : null);

/** Which PO an order line belongs to: the PO it was entered on, or the customer's own number on older lines. */
export const poKeyOf = (l: { customerPoId: string | null; customerId: string; customerRef: string | null }) => l.customerPoId ?? `${l.customerId}|${basePo(l.customerRef) ?? ""}`;
