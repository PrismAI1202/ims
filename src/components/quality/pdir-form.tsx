"use client";

import { useState } from "react";
import { btnCls, btnWarnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Card } from "@/components/ui";
import type { FormAction } from "@/lib/action-result";
import { PDIR_CHECKS, pdirResult, type PdirChecks } from "@/lib/pdir";

/** QA's check of one lot before loading: the answers decide the result, so the button says what will happen. */
export function PdirForm({ id, qty, action }: { id: string; qty: number; action: FormAction }) {
  const [answers, setAnswers] = useState<PdirChecks["answers"]>({});
  const result = pdirResult(answers), bad = PDIR_CHECKS.some((c) => answers[c.key] === false);
  const option = "flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-border-strong px-3 text-sm font-semibold sm:flex-none";
  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <Card className="space-y-3">
        <label className="block max-w-56 text-[13px]">Parts checked
          <input name="sampleQty" type="number" inputMode="numeric" min="1" max={qty} step="1" required className={inputCls} />
        </label>
        <label className="block text-[13px]">Sizes measured
          <textarea name="sizes" rows={2} maxLength={500} required placeholder="For example: length 42.1, 42.0, 42.2 mm" className={inputCls} />
        </label>
      </Card>
      <Card>
        <h3 className="font-semibold">Checks</h3>
        <ul className="divide-y divide-line">
          {PDIR_CHECKS.map((c) => (
            <li key={c.key} className="py-3">
              <fieldset className="flex flex-wrap items-center justify-between gap-3">
                <legend className="sr-only">{c.ask}</legend>
                <span aria-hidden className="min-w-40 flex-1 text-sm">{c.ask}</span>
                <span className="flex w-full gap-2 sm:w-auto">
                  <label className={`${option} has-checked:border-ok has-checked:bg-ok-bg`}><input type="radio" name={c.key} value="ok" required checked={answers[c.key] === true} onChange={() => setAnswers({ ...answers, [c.key]: true })} className="size-4 accent-primary" />OK</label>
                  <label className={`${option} has-checked:border-danger has-checked:bg-danger-bg`}><input type="radio" name={c.key} value="bad" checked={answers[c.key] === false} onChange={() => setAnswers({ ...answers, [c.key]: false })} className="size-4 accent-primary" />Not OK</label>
                </span>
              </fieldset>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <label className="block text-[13px]">{bad ? "What is wrong?" : <>Remarks <span className="text-ink-3">(optional)</span></>}
          <textarea name="remarks" rows={2} maxLength={300} required={bad} className={inputCls} />
        </label>
        {bad && <p className="mt-2 text-[13px] text-danger-ink">The lot will go on hold, and the Dispatch Officer will be asked to send another lot.</p>}
      </Card>
      <button disabled={!result} className={`${bad ? btnWarnCls : btnCls} w-full disabled:opacity-50 sm:w-auto`}>{!result ? "Answer every check" : bad ? "Fail and put on hold" : "Pass this lot"}</button>
    </Form>
  );
}
