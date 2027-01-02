/** What `lotQty` needs of a lot. The part that failed IQC is under it too, but isn't a pack of it. */
export const lotQtySelect = { balances: { select: { qty: true } }, packs: { where: { packNo: { not: null } }, select: { balances: { select: { qty: true } } } } } as const;

/** The quantity a lot's label shows: what is held now, in it or in the packs split off it (so after QC's count, samples and issues), or what was received once none is left in stock. */
export function lotQty(lot: { receivedQty: unknown; balances: { qty: unknown }[]; packs: { balances: { qty: unknown }[] }[] }): number {
  const held = [lot, ...lot.packs].flatMap((l) => l.balances).reduce((a, b) => a + Number(b.qty), 0);
  return Math.round((held > 0 ? held : Number(lot.receivedQty)) * 1000) / 1000;
}
