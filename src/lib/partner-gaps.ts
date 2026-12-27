export interface PartnerDetails { active: boolean; contactName: string | null; phone: string | null; email: string | null; address: string | null; gstin: string | null; /** A supplier's items with a price on file; left out for a customer. */ items?: number }

const DETAILS = [["contactName", "contact person"], ["phone", "phone"], ["email", "email"], ["address", "address"], ["gstin", "GSTIN"]] as const;

/** What an active customer or supplier still lacks: the details that go on orders, challans and e-way bills, and for a supplier the items it can be asked for. */
export function missingDetails(p: PartnerDetails): string[] {
  if (!p.active) return [];
  return [...DETAILS.filter(([k]) => !p[k]?.trim()).map(([, what]) => what), ...(p.items === 0 ? ["items they supply"] : [])];
}
