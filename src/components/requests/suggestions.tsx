import { CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { plural } from "@/components/partners/format";
import { askTotals, type Suggestion, type SuggestionKey } from "@/lib/ask-plan";
import type { JobRow } from "@/server/services/job-materials";
import { amount, LOOK, suggestionText } from "./wording";

const EDGE: Record<SuggestionKey, string> = { now: LOOK.now.edge, soon: LOOK.soon.edge, changed: LOOK.soon.edge, ahead: LOOK.later.edge };
const SHOWN = 3;

/** Requests worked out from the plan, ready to check and send. Nothing is sent from here. */
export function Suggestions({ suggestions, now, onReview }: { suggestions: Suggestion<JobRow>[]; now: number; onReview: (s: Suggestion<JobRow>) => void }) {
  return (
    <section className="space-y-3" aria-labelledby="suggested">
      <div>
        <h2 id="suggested" className="font-display text-lg font-bold">Suggested requests</h2>
        <p className="text-sm text-ink-2">Worked out from the machine plan and the BOMs. Nothing goes to the store until you send it.</p>
      </div>
      {suggestions.length === 0 && <p className="flex items-center gap-2 rounded-[10px] border border-line bg-surface p-4 text-sm"><CheckCircle2 size={18} aria-hidden className="flex-none text-ok-ink" />Every job for the next 2 days has its material asked for.</p>}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {suggestions.map((s) => {
          const { title, why } = suggestionText(s.key, s.jobs, now), totals = askTotals(s.jobs), short = totals.filter((t) => t.short > 0);
          const machines = [...new Set(s.jobs.map((j) => j.machine))];
          return (
            <li key={s.key} className={`flex flex-col gap-3 rounded-[10px] border border-l-4 border-line bg-surface p-4 shadow-sm ${EDGE[s.key]}`}>
              <div className="space-y-0.5">
                <h3 className="font-semibold">{title}</h3>
                <p className="text-[13px] text-ink-2">{why}</p>
                <p className="text-[13px] text-ink-3">{machines.join(", ")}</p>
              </div>
              <ul className="space-y-1 text-[13px]">
                {totals.slice(0, SHOWN).map((t) => <li key={t.itemId} className="flex justify-between gap-3"><span className="truncate" title={t.name}>{t.name}</span><b className="flex-none font-semibold">{amount(t.qty, t.uom)}</b></li>)}
                {totals.length > SHOWN && <li className="text-ink-3">and {plural(totals.length - SHOWN, "more material")}</li>}
              </ul>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
                {short.length > 0 ? <Badge tone="danger">Stores short of {short.length === 1 ? short[0].code : plural(short.length, "item")}</Badge> : <Badge tone="ok">Stores have enough</Badge>}
                <Button size="sm" variant={s.key === "ahead" ? "secondary" : "primary"} aria-label={`Review and send: ${title}`} onClick={() => onReview(s)}>Review and send</Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
