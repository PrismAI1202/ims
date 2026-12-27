// Lots at assembly, whole: packs of one lot together, passed and waiting parts apart. Used by the store's Release list and Production's Assembly.

interface Row { lotNumber: string; code: string; name: string; qty: number; assembled: number; since: Date; note: string | null; hold: boolean; passed: boolean; parent: string | null; packNo: number | null }
export interface AssemblyLot {
  lotNumber: string; code: string; name: string; qty: number; /** How many are assembled, so with QA. */ assembled: number; since: string; note: string | null; hold: boolean; passed: boolean;
  /** The lots posted: the lot itself, or every pack Count & label split it into. */
  packs: string[];
}

export function assemblyLots(rows: Row[]): AssemblyLot[] {
  const lots = new Map<string, AssemblyLot & { nos: { lot: string; no: number }[] }>();
  for (const r of rows) {
    const name = r.parent ?? r.lotNumber, key = `${name}:${r.passed}`;
    const lot = lots.get(key) ?? lots.set(key, { lotNumber: name, code: r.code, name: r.name, qty: 0, assembled: 0, since: r.since.toISOString().slice(0, 10), note: r.note, hold: false, passed: r.passed, packs: [], nos: [] }).get(key)!;
    lot.qty += r.qty; lot.assembled += r.assembled; lot.hold ||= r.hold;
    lot.nos.push({ lot: r.lotNumber, no: r.packNo ?? 0 });
  }
  return [...lots.values()].map(({ nos, ...l }) => ({ ...l, packs: nos.sort((a, b) => a.no - b.no).map((p) => p.lot) }));
}
