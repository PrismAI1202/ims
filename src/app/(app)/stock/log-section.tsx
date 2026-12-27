import { storeLog } from "@/server/services/stores";
import type { StoreDef } from "@/lib/stores";
import { matches } from "@/lib/url";
import { SearchBar } from "@/components/search-bar";
import { Card, DataTable, Mono } from "@/components/ui";

const DAY = 86_400_000;
const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const WHAT: Record<string, string> = {
  TRANSFER: "Moved", PRODUCTION_IN: "Moulded in", DISPATCH: "Dispatched", ADJUST: "Count adjustment", ISSUE: "Issued", RETURN: "Returned",
  QC_RELEASE: "Released from QC", GRN_IN: "Received", REGRIND_IN: "Regrind in", SCRAP: "Scrapped", RTV_OUT: "Back to supplier",
};

/**
 * The FG store's log: what came in (from WIP, or straight from moulding) and what went out (dispatches), newest first. The dispatch
 * team picks, counts and labels; the store keeps this record of the flow.
 */
export async function LogSection({ store, q }: { store: StoreDef; q?: string }) {
  const moves = await storeLog(store.kind, undefined, 300);
  const week = new Date().getTime() - 7 * DAY;
  const inWeek = moves.filter((m) => m.at.getTime() >= week);
  const sum = (xs: typeof moves) => xs.reduce((a, m) => a + Math.abs(m.qty), 0);
  // Bin-to-bin moves inside the store show on both sides; everything else is flow in (from WIP, moulding) or out (dispatch).
  const ins = inWeek.filter((m) => m.qty > 0), outs = inWeek.filter((m) => m.qty < 0);
  const shown = moves.filter((m) => matches(q, m.lotNumber, m.itemCode, m.bin, m.refId, WHAT[m.type] ?? m.type));
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card><div className="text-xs text-ink-3">In, last 7 days</div><div className="font-display text-2xl font-extrabold">{n(sum(ins))}</div><div className="text-xs text-ink-3">{ins.length} movements</div></Card>
        <Card><div className="text-xs text-ink-3">Out, last 7 days</div><div className="font-display text-2xl font-extrabold">{n(sum(outs))}</div><div className="text-xs text-ink-3">{outs.length} movements</div></Card>
      </div>
      <SearchBar q={q} placeholder="Search lot, part, bin or DC" keep={{ store: store.key, view: "log" }} clearHref={`/stock?store=${store.key}&view=log`} />
      <DataTable scroll>
        <thead><tr><th data-sort-default="desc">When</th><th>What</th><th>Lot · part</th><th>Bin</th><th>Ref</th><th className="text-right">Qty</th></tr></thead>
        <tbody>
          {shown.map((m) => (
            <tr key={m.id}>
              <td className="whitespace-nowrap text-ink-3">{m.at.toISOString().slice(0, 16).replace("T", " ")}</td>
              <td>{WHAT[m.type] ?? m.type}{m.refType === "ASSEMBLY" ? " (assembly)" : ""}</td>
              <td><Mono className="font-semibold">{m.lotNumber}</Mono> {m.itemCode}</td>
              <td><Mono>{m.bin}</Mono></td>
              <td><Mono className="text-xs">{m.refId ?? ""}</Mono></td>
              <td className={`text-right font-mono ${m.qty < 0 ? "text-danger-ink" : "text-ok-ink"}`}>{m.qty > 0 ? "+" : ""}{n(m.qty)}</td>
            </tr>
          ))}
          {shown.length === 0 && <tr><td colSpan={6} className="text-ink-3">No movements yet.</td></tr>}
        </tbody>
      </DataTable>
    </div>
  );
}
