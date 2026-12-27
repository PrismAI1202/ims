import Link from "next/link";
import { Printer } from "lucide-react";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { num, plural } from "@/components/partners/format";
import { Badge, Card, headerBtnCls } from "@/components/ui";
import type { FormAction } from "@/lib/action-result";
import type { LoadCheck } from "@/server/services/pdir";

const STATUS = { PENDING: ["warn", "With QA"], PASSED: ["ok", "Passed"], FAILED: ["danger", "Failed, on hold"] } as const;

/** QA's check before loading (PDIR), on a load's own screen: which lots to lay out, how each one stands, and sending more to QA. */
export function DispatchCheck({ id, check: c, loading, action }: { id: string; check: LoadCheck; loading: boolean; action: FormAction }) {
  const failed = c.lots.some((l) => l.status === "FAILED"), waiting = c.lots.some((l) => l.status === "PENDING"), short = c.toSend.length > 0;
  const state = !c.lots.length ? (["neutral", "Not sent to QA yet"] as const) : short ? (["warn", "More lots needed"] as const) : waiting ? (["warn", "With QA"] as const) : (["ok", "Passed"] as const);
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold">QA check before loading</h2>
        <span className="flex flex-wrap items-center gap-2">{loading && <Badge tone={state[0]}>{state[1]}</Badge>}
          {c.lots.some((l) => l.status !== "PENDING") && <Link target="_blank" href={`/dispatch/${id}/pdir`} className={headerBtnCls}><Printer size={16} aria-hidden />Print report</Link>}</span>
      </div>
      {c.lots.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {c.lots.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
              <span className="min-w-0"><b className="font-semibold">{l.lotNumber}</b>, {l.name}
                <span className="block text-[13px] text-ink-2">{num(l.qty)} parts{loading && l.boxes > 0 && `, ${plural(l.boxes, "box", "boxes")} in ${l.bins.join(", ")}`}</span>
                {l.remarks && <span className="block text-[13px] text-ink-2">QA: {l.remarks}</span>}</span>
              <Badge tone={STATUS[l.status][0]}>{STATUS[l.status][1]}</Badge>
            </li>
          ))}
        </ul>
      )}
      {loading && short && (
        <>
          <p className="text-sm text-ink-2">{c.lots.length === 0 ? "This customer's loads are checked by QA before they go on the truck. The app picks the oldest lots that cover the pick list." : `${failed ? "A lot failed, so another one is needed. " : ""}Still to send to QA: ${c.toSend.map((s) => `${num(s.qty)} of ${s.code}`).join(", ")}.`}</p>
          <Form action={action}><input type="hidden" name="dispatchId" value={id} /><button className={btnCls}>{c.lots.length === 0 ? "Send to QA" : "Send another lot to QA"}</button></Form>
        </>
      )}
      {loading && (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">Use a different lot</summary>
          <Form action={action} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="dispatchId" value={id} />
            <label className="min-w-52 flex-1 text-[13px]">Scan one of its boxes<input name="scan" required autoComplete="off" autoCapitalize="characters" spellCheck={false} className={inputCls} /></label>
            <button className={btnSecondaryCls}>Send this lot to QA</button>
          </Form>
        </details>
      )}
    </Card>
  );
}
