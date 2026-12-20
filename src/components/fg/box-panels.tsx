import Link from "next/link";
import { Printer } from "lucide-react";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { num, plural } from "@/components/partners/format";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, headerBtnCls } from "@/components/ui";
import type { FormAction } from "@/lib/action-result";
import { fmtDate } from "@/lib/plant-time";
import { boxState, poName, type BoxRow, type FgOrder, type StockPart } from "@/server/services/fg-view";

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const boxPo = (b: Pick<BoxRow, "demandLine" | "status">) => (b.demandLine ? poName(b.demandLine) : b.status === "IN_STOCK" ? "For stock" : "Not recorded");
const orderOption = (o: FgOrder) => `${o.po}, due ${fmtDate(o.due)}, ${num(o.open)} to send`;

/** One box: what is in it, which PO it is for, its label, and moving it to another PO while it is in the store. */
export function BoxPanel({ box: b, orders, closeHref, action }: { box: BoxRow; orders: FgOrder[]; closeHref: string; action: FormAction | null }) {
  const state = boxState(b);
  const rows: [string, React.ReactNode][] = [
    ["Customer PO", <b key="po" className="font-semibold">{boxPo(b)}</b>], ["Customer", b.customer.name], ["Product", `${b.lot.item.name} (${b.lot.item.code})`], ["Parts", num(b.qty)],
    ["Made", `${fmtDate(iso(b.producedDate))}${b.machineCode ? ` on ${b.machineCode}` : ""}${b.shift ? `, shift ${b.shift}` : ""}`], ["Batch", b.batchCode ?? "Not recorded"], ["Lot", b.lot.lotNumber],
    b.status === "IN_STOCK" ? ["Bin", b.location.code] : ["Sent on", `${b.dispatch?.dcNumber ?? "Not recorded"}${b.dispatch?.dispatchedAt ? `, ${fmtDate(iso(b.dispatch.dispatchedAt))}` : ""}`],
  ];
  return (
    <SidePanel narrow title={b.boxCode} subtitle={b.lot.item.name} closeHref={closeHref}>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><Badge tone={state.tone}>{state.label}</Badge><Link href={`/fg/labels?boxes=${b.boxCode}`} target="_blank" className={headerBtnCls}><Printer size={16} aria-hidden />Print label</Link></div>
        {b.lot.pdiStatus === "HOLD" && b.lot.pdiNote && <p className="rounded-[10px] bg-danger-bg px-3 py-2.5 text-sm text-danger-ink">QA&apos;s reason: {b.lot.pdiNote}</p>}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink-3">{k}</dt><dd className="break-words">{v}</dd></div>)}</dl>
      </Card>
      {b.status === "IN_STOCK" && action && (
        <Card className="space-y-3">
          <h3 className="font-semibold">{b.demandLine ? "Use this box for another PO" : "Use this box for a PO"}</h3>
          <Form key={b.demandLineId ?? "stock"} action={action} className="space-y-3">
            <input type="hidden" name="box" value={b.boxCode} />
            <label className="block text-[13px]">PO
              <select name="demandLineId" defaultValue={orders.some((o) => o.id === b.demandLineId) ? b.demandLineId! : ""} className={inputCls}>
                {orders.map((o) => <option key={o.id} value={o.id}>{orderOption(o)}</option>)}
                <option value="">For stock (no PO)</option>
              </select>
            </label>
            <button className={btnSecondaryCls}>Save</button>
          </Form>
        </Card>
      )}
    </SidePanel>
  );
}

/** Boxes packed for stock, given to a PO that now needs them. */
export function UseStockPanel({ part, orders, first, closeHref, action }: { part: StockPart; orders: FgOrder[]; first?: string; closeHref: string; action: FormAction }) {
  const chosen = orders.find((o) => o.id === first) ?? orders.find((o) => o.stock > 0) ?? orders[0];
  const each = part.boxes ? part.qty / part.boxes : 0, want = chosen && each ? Math.min(part.boxes, Math.max(1, Math.ceil(chosen.stock / each))) : 1;
  return (
    <SidePanel narrow title={`Use stock: ${part.name}`} subtitle={`${plural(part.boxes, "box", "boxes")} for stock, ${num(part.qty)} parts`} closeHref={closeHref}>
      <Card className="space-y-3">
        {orders.length === 0 ? <p className="text-sm text-ink-2">No open PO needs this part yet. The boxes stay for stock.</p> : (
          <Form action={action} className="space-y-3">
            <input type="hidden" name="fgItemId" value={part.fgItemId} />
            <label className="block text-[13px]">For which PO?<select name="demandLineId" required defaultValue={chosen?.id} className={inputCls}>{orders.map((o) => <option key={o.id} value={o.id}>{orderOption(o)}</option>)}</select></label>
            <label className="block text-[13px]">How many boxes?<input name="count" type="number" min="1" max={part.boxes} step="1" required defaultValue={want} className={inputCls} /></label>
            <p className="text-[13px] text-ink-3">The oldest boxes go first.</p>
            <button className={btnCls}>Use for this PO</button>
          </Form>
        )}
      </Card>
    </SidePanel>
  );
}
