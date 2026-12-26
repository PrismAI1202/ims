/**
 * Which group an MR slip is worked in: 0 planned jobs (also those with no stock, as the machine will wait for them), 1 nothing issued yet,
 * 2 part issued, 3 waiting for stock, 4 issued. Within a group, by time.
 */
export const slipTurn = (r: { status: string; supply: string; startsAt: string | null }): number =>
  r.status === "ISSUED" ? 4 : r.startsAt ? 0 : r.supply === "none" ? 3 : r.status === "OPEN" ? 1 : 2;
