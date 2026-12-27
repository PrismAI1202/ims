import { can } from "@/server/auth/permissions";
import { consumableRows } from "@/server/services/consumables";
import { ConsumablesTable } from "@/components/consumables-table";
import { Form } from "@/components/form";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { Badge, Card, DataTable, Mono } from "@/components/ui";
import type { HomeUser } from "@/components/home/types";
import { dayCountAction } from "./actions";

type Props = { user: HomeUser; error?: string; ok?: string };
const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** The end of the day: count what is left. What is missing since the last count was used. */
export async function DayCountSection({ user, error, ok }: Props) {
  const rows = await consumableRows();
  const left = rows.filter((r) => !r.countedToday).length, counting = can(user, "stock.count");
  return (
    <div className="space-y-4">
      <Flash error={error} ok={ok} />
      <p className="max-w-3xl text-sm text-ink-2">Count what is left at the end of the day. Anything missing is taken as used. Leave a box empty if you didn&apos;t count that item.{rows.length > 0 && <b> {left === 0 ? "All counted today." : `${left} of ${rows.length} still to count today.`}</b>}</p>
      {rows.length === 0 ? <Card><p className="text-sm text-ink-3">No consumables yet. Add them under Materials with the type Consumable.</p></Card> : (
        <Form action={dayCountAction} className="space-y-3">
          <DataTable>
            <thead><tr><th data-sort-default="asc">Item</th><th className="text-right">In the system</th><th className="w-44">Counted now</th><th>Last counted</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.itemId}>
                  <td><span className="block font-semibold">{r.code}</span><span className="block text-xs text-ink-3">{r.name}</span></td>
                  <td className="text-right" data-sort={r.inBins}><Mono>{n(r.inBins)}</Mono> {r.uom}</td>
                  <td>
                    <input type="hidden" name="item" value={r.itemId} /><input type="hidden" name={`seen_${r.itemId}`} value={r.inBins} />
                    {counting && <input name={`count_${r.itemId}`} type="number" min="0" step="any" inputMode="decimal" aria-label={`Counted ${r.code}`} className={`${inputCls} text-right`} />}
                  </td>
                  <td data-sort={r.lastCount ?? ""}>{r.countedToday ? <Badge tone="ok">Today</Badge> : r.lastCount ? r.lastCount.slice(0, 10) : <span className="text-ink-3">Never</span>}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          {counting && <button className={btnCls}>Save count</button>}
        </Form>
      )}
    </div>
  );
}

/** What to order again, from how fast it is used. */
export async function RestockSection({ user, error, ok }: Props) {
  return (
    <div className="space-y-4">
      <Flash error={error} ok={ok} />
      <p className="max-w-3xl text-sm text-ink-2">Use a day comes from the day-end counts and issues of the last 30 days. An item is due when its stock won&apos;t last until a delivery arrives, or is at its reorder point.</p>
      <ConsumablesTable rows={await consumableRows()} canOrder={can(user, "po.manage")} initialSort="lasts" />
    </div>
  );
}
