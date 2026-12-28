import { roundToPacks } from "./stores";

// What assembly takes of the parts a BOM adds after moulding (screws, clips), and whether production has them. Pure.

export interface AssemblyPart { itemId: string; code: string; name: string; uom: string; category: string; perPart: number; packSize: number | null }
/** Something given to production for assembly (+), given back, or used by parts that were assembled (-). */
export interface PartMove { at: number; qty: number }
export interface PartState {
  part: AssemblyPart;
  need: number;    // for the parts still to assemble
  have: number;    // with production now, for them
  missing: number;
  pending: number; // asked for, and not given yet
  ask: number;     // still to ask for, in whole packs
}
/** ready: every part is there. waiting: all that is missing is asked for. ask: something has to be asked for. */
export type AssemblyStage = "ready" | "waiting" | "ask";

const EPS = 1e-6;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** What is left with production. It never goes below nothing: parts assembled before their material was tracked don't use up what is given later. */
export function leftWith(moves: PartMove[]): number {
  return r3([...moves].sort((a, b) => a.at - b.at || b.qty - a.qty).reduce((have, m) => Math.max(0, have + m.qty), 0));
}

export function assemblyState(parts: { part: AssemblyPart; have: number; pending: number }[], left: number): { parts: PartState[]; canFinish: number; stage: AssemblyStage } {
  const rows = parts.map(({ part, have, pending }): PartState => {
    const need = r3(left * part.perPart), missing = Math.max(0, r3(need - have));
    return { part, need, have, missing, pending, ask: roundToPacks(Math.max(0, r3(missing - pending)), part.packSize).give };
  });
  const canFinish = Math.max(0, Math.min(left, ...rows.map((r) => Math.floor(r.have / r.part.perPart + EPS))));
  return { parts: rows, canFinish, stage: rows.some((r) => r.ask > 0) ? "ask" : rows.some((r) => r.missing > 0) ? "waiting" : "ready" };
}
