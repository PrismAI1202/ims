import Link from "next/link";
import { assemblyRuns, type AssemblyRun } from "@/server/services/assembly-parts";
import type { AssemblyLot } from "@/lib/assembly-lots";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { plural } from "@/components/partners/format";
import { amount } from "@/components/requests/wording";
import { Badge, Card, DataTable, Mono } from "@/components/ui";
import type { Tone } from "@/components/ui/tones";
import { askForAssemblyParts } from "../requests/actions";
import { assemblyFinishedAction, assemblyNotFinishedAction } from "./actions";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/**
 * Parts the store sent for assembly, run by run. What the BOM adds at assembly has to be with production first: given on one of the run's
 * MR slips, or asked for from here. Then the production lead says how many are assembled, and QA checks them.
 */
export async function Assembly({ canAsk }: { canAsk: boolean }) {
  const runs = (await assemblyRuns()).sort((a, b) => Number(b.left > 0) - Number(a.left > 0));
  if (runs.length === 0) return <Card><p className="text-sm text-ink-3">Nothing is at assembly. The store sends moulded parts here from WIP, when their BOM adds something to them.</p></Card>;
  return <ul className="space-y-3">{runs.map((r) => <li key={r.key}><Run run={r} canAsk={canAsk} /></li>)}</ul>;
}

const STATE: Record<AssemblyRun["stage"], { tone: Tone; label: string }> = {
  ready: { tone: "ok", label: "Assembly parts are here" }, waiting: { tone: "info", label: "Waiting for the store" }, ask: { tone: "warn", label: "Assembly parts missing" },
};

function Run({ run, canAsk }: { run: AssemblyRun; canAsk: boolean }) {
  const lots = run.lots.flatMap((l) => l.packs), open = run.slips.filter((s) => s.status !== "ISSUED"), given = run.slips.filter((s) => s.issueSlips.length > 0);
  const total = run.lots.reduce((a, l) => a + l.qty, 0);
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold">{run.code}</span><span className="text-sm text-ink-2">{run.name}</span>
        {run.left > 0 && run.parts.length > 0 && <Badge tone={STATE[run.stage].tone}>{STATE[run.stage].label}</Badge>}
        <span className="ml-auto text-sm">{run.run && <><Mono>{run.run}</Mono>, </>}<b className="font-semibold tabular-nums">{plural(total, "part")}</b></span>
      </div>

      {run.left > 0 && run.parts.length > 0 && (
        <section aria-label="Parts added at assembly" className="space-y-3">
          <DataTable>
            <thead><tr><th>Added at assembly</th><th className="text-right">Needed</th><th className="text-right">With production</th><th className="text-right">Asked for</th><th className="text-right">Missing</th></tr></thead>
            <tbody>
              {run.parts.map(({ part, need, have, pending, missing }) => (
                <tr key={part.itemId}>
                  <td><span className="font-semibold">{part.name}</span> <span className="text-ink-3">{part.code}, {n(part.perPart)} on each</span></td>
                  <td className="text-right tabular-nums" data-sort={need}>{amount(need, part.uom)}</td>
                  <td className="text-right tabular-nums" data-sort={have}>{amount(have, part.uom)}</td>
                  <td className="text-right tabular-nums" data-sort={pending}>{pending > 0 ? amount(pending, part.uom) : "—"}</td>
                  <td className={`text-right tabular-nums ${missing > 0 ? "font-semibold text-danger-ink" : ""}`} data-sort={missing}>{missing > 0 ? amount(missing, part.uom) : "None"}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <p className="text-[13px] text-ink-2">
            {given.length > 0 ? `Given on ${given.map((s) => `${s.number} (${s.issueSlips.join(", ")})`).join(" and ")}. ` : run.slips.length === 0 ? "They weren't on any MR slip of this run. " : ""}
            {run.stage === "ask" ? "Ask the store for what is missing; assembly can be finished once it is issued." + run.parts.filter((p) => p.ask > p.missing - p.pending + 1e-6).map((p) => ` ${p.part.name} comes in packs of ${n(p.part.packSize!)}.`).join("")
              : run.stage === "waiting" ? `${open.map((s) => s.number).join(" and ")} ${open.length === 1 ? "is" : "are"} with the store. Assembly can be finished once the parts are issued.` : ""}
          </p>
          {canAsk && (run.stage === "ask" || run.planSlotId) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {run.stage === "ask" && (
                <Form action={askForAssemblyParts}>
                  {lots.map((p) => <input key={p} type="hidden" name="lotNumber" value={p} />)}
                  <button className={btnCls}>Request {run.parts.filter((p) => p.ask > 0).map((p) => `${amount(p.ask, p.part.uom)} of ${p.part.name}`).join(" and ")}</button>
                </Form>
              )}
              {run.planSlotId && run.stage !== "ready" && <Link href={`/production?view=assembly&mr=${run.planSlotId}`} scroll={false} className="flex min-h-11 items-center text-[13px] font-semibold text-accent">{run.stage === "ask" ? "Ask for another quantity" : "See the MR slips"}</Link>}
            </div>
          )}
        </section>
      )}

      <ul className="divide-y divide-line border-t border-line">{run.lots.map((l) => <Lot key={`${l.lotNumber}:${l.assembled}:${run.canFinish}`} lot={l} canFinish={run.canFinish} />)}</ul>
    </Card>
  );
}

function Lot({ lot, canFinish }: { lot: AssemblyLot; canFinish: number }) {
  const left = lot.qty - lot.assembled, now = Math.min(left, canFinish);
  const hidden = <><input type="hidden" name="lotLabel" value={lot.lotNumber} />{lot.packs.map((p) => <input key={p} type="hidden" name="lotNumber" value={p} />)}</>;
  return (
    <li className="space-y-3 pt-3 not-last:pb-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <Mono className="font-semibold">{lot.lotNumber}</Mono><span className="text-ink-3">{plural(lot.qty, "part")}, sent {lot.since}{lot.note && `, ${lot.note}`}</span>
        <Badge tone={lot.hold ? "danger" : left > 0 ? "info" : "warn"}>{lot.hold ? "On hold" : left === 0 ? "Waiting for QC" : lot.assembled > 0 ? `${n(lot.assembled)} of ${n(lot.qty)} assembled` : "Being assembled"}</Badge>
      </div>
      {left > 0 && !lot.hold && now > 0 && (
        <Form action={assemblyFinishedAction} className="flex flex-wrap items-end gap-3">
          {hidden}
          <label className="text-[13px] font-semibold">Parts assembled<input name="qty" type="number" inputMode="numeric" min="1" max={now} step="1" required defaultValue={now} className={`${inputCls} w-36`} /></label>
          <button className={btnCls}>Assembly finished</button>
          <span className="pb-3 text-[13px] text-ink-3">{now < left ? `The parts given are enough for ${n(now)}. ` : ""}QA is told to check them.</span>
        </Form>
      )}
      {lot.assembled > 0 && <Form action={assemblyNotFinishedAction}>{hidden}<button className="min-h-10 cursor-pointer text-[13px] font-semibold text-accent">Not finished after all? Take it back from QA</button></Form>}
    </li>
  );
}
