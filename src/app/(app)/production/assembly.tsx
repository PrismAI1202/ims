import { atAssembly } from "@/server/services/assembly";
import { assemblyLots, type AssemblyLot } from "@/lib/assembly-lots";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Badge, Card, Mono } from "@/components/ui";
import { assemblyFinishedAction, assemblyNotFinishedAction } from "./actions";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** Parts the store sent for assembly. The production lead says when they are assembled, all or part of a lot; QA checks them next. */
export async function Assembly() {
  const lots = assemblyLots((await atAssembly()).filter((r) => !r.passed)).sort((a, b) => Number(b.qty > b.assembled) - Number(a.qty > a.assembled));
  if (lots.length === 0) return <Card><p className="text-sm text-ink-3">Nothing is at assembly. The store sends moulded parts here from WIP.</p></Card>;
  return <ul className="space-y-3">{lots.map((l) => <Lot key={`${l.lotNumber}:${l.assembled}`} lot={l} />)}</ul>;
}

function Lot({ lot }: { lot: AssemblyLot }) {
  const left = lot.qty - lot.assembled;
  const hidden = <><input type="hidden" name="lotLabel" value={lot.lotNumber} />{lot.packs.map((p) => <input key={p} type="hidden" name="lotNumber" value={p} />)}</>;
  return (
    <li>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold">{lot.code}</span><span className="text-sm text-ink-2">{lot.name}</span>
          <Badge tone={lot.hold ? "danger" : left > 0 ? "info" : "warn"}>{lot.hold ? "On hold" : left === 0 ? "Waiting for QA" : lot.assembled > 0 ? `${n(lot.assembled)} of ${n(lot.qty)} assembled` : "Being assembled"}</Badge>
          <span className="ml-auto tabular-nums"><b className="font-semibold">{n(lot.qty)}</b> parts</span>
        </div>
        <p className="text-[13px] text-ink-3"><Mono>{lot.lotNumber}</Mono>, sent {lot.since}{lot.note && `, ${lot.note}`}</p>
        {left > 0 && !lot.hold && (
          <Form action={assemblyFinishedAction} className="flex flex-wrap items-end gap-3">
            {hidden}
            <label className="text-[13px] font-semibold">Parts assembled<input name="qty" type="number" inputMode="numeric" min="1" max={left} step="1" required defaultValue={left} className={`${inputCls} w-36`} /></label>
            <button className={btnCls}>Assembly finished</button>
            <span className="pb-3 text-[13px] text-ink-3">QA is told to check them.</span>
          </Form>
        )}
        {lot.assembled > 0 && <Form action={assemblyNotFinishedAction}>{hidden}<button className="min-h-10 cursor-pointer text-[13px] font-semibold text-accent">Not finished after all? Take it back from QA</button></Form>}
      </Card>
    </li>
  );
}
