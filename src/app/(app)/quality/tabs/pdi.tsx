import { Form } from "@/components/form";
import { pdiQueue } from "@/server/services/pdi";
import { fgOverview } from "@/server/services/fg-view";
import { fmtDate } from "@/lib/plant-time";
import { ago } from "@/server/services/home";
import { btnCls, btnWarnCls } from "@/components/flash";
import { Badge, Card, Mono, ScrollArea } from "@/components/ui";
import { decideFinal } from "../actions";
import { AssemblyCheck } from "./assembly";

export async function PdiTab() {
  const [queue, fg] = await Promise.all([pdiQueue(), fgOverview()]);
  const now = new Date(), orders = new Map([...fg.waiting, ...fg.held].map((l) => [l.lot, l]));
  // Lots for the orders due first are at the top; what is already on hold comes last.
  const due = (n: string) => orders.get(n)?.due ?? "9";
  const lots = [...queue].sort((a, b) => Number(a.status === "HOLD") - Number(b.status === "HOLD") || due(a.lotNumber).localeCompare(due(b.lotNumber)));
  return (
    <div className="space-y-4">
      <AssemblyCheck />
      <h2 className="text-base font-semibold">Final inspection</h2>
      <p className="max-w-3xl text-sm text-ink-2">
        Parts can only be packed after you release their lot. Lots for the orders due first are at the top. Put a lot on hold if the sample fails.
      </p>
      {lots.length === 0 && <Card><p className="text-sm text-ink-3">No lots are waiting for final inspection.</p></Card>}
      <ScrollArea label="Lots waiting for final inspection">
      <div className="grid gap-2.5 md:grid-cols-2">
        {lots.map((l) => (
          <article key={l.lotNumber} className="space-y-2.5 rounded-[14px] bg-white p-3.5">
            <div className="flex items-start justify-between gap-2">
              <span className="flex flex-col">
                <Mono className="text-[15px] font-semibold">{l.lotNumber}</Mono>
                <span className="text-[13px] text-ink-2">{l.item} · {l.itemName}</span>
              </span>
              <Badge tone={l.status === "HOLD" ? "danger" : "warn"}>{l.status === "HOLD" ? "On hold" : "Waiting"}</Badge>
            </div>
            {orders.has(l.lotNumber) && (
              <p className="text-[13px]">For <b className="font-semibold">{orders.get(l.lotNumber)!.pos.join(", ")}</b>{orders.get(l.lotNumber)!.due && <span className={orders.get(l.lotNumber)!.due! < fg.today ? "font-semibold text-danger-ink" : ""}>, {orders.get(l.lotNumber)!.due! < fg.today ? "was due" : "due"} {fmtDate(orders.get(l.lotNumber)!.due!)}</span>}</p>
            )}
            <div className="text-xs text-ink-3">
              {l.qty.toLocaleString()} parts · {l.boxes} boxed · booking {l.booking} · {ago(l.since, now)}
              {l.note && <span className="block text-ink-2">Hold reason: {l.note}</span>}
            </div>
            <Form action={decideFinal} className="space-y-2">
              <input type="hidden" name="lot" value={l.lotNumber} />
              <label className="block text-[13px]">Remarks <span className="text-ink-3">(needed to hold)</span>
                <input name="remarks" className="mt-1 w-full min-h-12 rounded-xl border border-border bg-white px-3.5 text-base" />
              </label>
              <div className="flex gap-2">
                <button name="decision" value="release" className={btnCls}>Release</button>
                {l.status !== "HOLD" && <button name="decision" value="hold" className={btnWarnCls}>Hold</button>}
              </div>
            </Form>
          </article>
        ))}
      </div>
      </ScrollArea>
    </div>
  );
}
