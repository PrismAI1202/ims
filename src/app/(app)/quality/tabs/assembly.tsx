import { db } from "@/server/db";
import { storeOfLocation } from "@/lib/stores";
import { atAssembly } from "@/server/services/assembly";
import { ago } from "@/server/services/home";
import { Form } from "@/components/form";
import { btnCls, inputCls } from "@/components/flash";
import { Badge, Card, Mono } from "@/components/ui";
import { checkAssembled } from "../actions";

/** Parts back from assembly: good ones go to the FG store ready to pack, bad ones leave stock. */
export async function AssemblyCheck() {
  const [rows, locations] = await Promise.all([atAssembly(), db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } })]);
  const bins = locations.filter((l) => storeOfLocation(l) === "FG"), now = new Date();
  return (
    <section id="assembly" className="scroll-mt-4 space-y-2.5">
      <h2 className="text-base font-semibold">After assembly</h2>
      <p className="max-w-3xl text-sm text-ink-2">Check the parts once they are assembled. Good parts go to the FG store, ready to pack. Bad parts are taken out of stock. You can check part of a lot now and the rest later.</p>
      {rows.length === 0 && <Card><p className="text-sm text-ink-3">Nothing is at assembly.</p></Card>}
      <div className="grid gap-2.5 md:grid-cols-2">
        {rows.map((r) => (
          <article key={r.lotNumber} className="space-y-2.5 rounded-[14px] bg-white p-3.5">
            <div className="flex items-start justify-between gap-2">
              <span className="flex flex-col"><Mono className="text-[15px] font-semibold">{r.lotNumber}</Mono><span className="text-[13px] text-ink-2">{r.code} {r.name}</span></span>
              {r.hold ? <Badge tone="danger">On hold</Badge> : <Badge tone="warn">{`${r.qty.toLocaleString("en-IN")} at assembly`}</Badge>}
            </div>
            <p className="text-xs text-ink-3">Sent {ago(r.since, now)}{r.note && `, ${r.note}`}</p>
            {!r.hold && (
              <Form action={checkAssembled} className="grid grid-cols-2 gap-2">
                <input type="hidden" name="lot" value={r.lotNumber} />
                <label className="text-[13px]">Good<input name="good" type="number" min="0" max={r.qty} step="1" required defaultValue={r.qty} className={inputCls} /></label>
                <label className="text-[13px]">Bad<input name="bad" type="number" min="0" max={r.qty} step="1" required defaultValue={0} className={inputCls} /></label>
                <label className="text-[13px]">What is wrong <span className="text-ink-3">(if any are bad)</span><input name="reason" maxLength={200} className={inputCls} /></label>
                <label className="text-[13px]">Put good parts in<select name="bin" className={inputCls}>{bins.map((b) => <option key={b.code} value={b.code}>{b.code}</option>)}</select></label>
                <div className="col-span-2"><button className={btnCls}>Save check</button></div>
              </Form>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
