"use client";

import { Explain } from "@/components/info-tip";
import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { moveGradeAction } from "@/app/(app)/bom/groups/actions";
import { ActionButton } from "@/components/action-button";
import { cn } from "@/components/ui/cn";
import { groupState } from "@/lib/grade-groups";
import type { GradeView, GroupView as Group } from "@/server/services/equivalents";
import { AddGradeForm } from "./add-grade-panel";
import type { PickItem } from "./grade-items-field";
import { GradeOrder } from "./grade-order";
import { GroupPanel, Tags } from "./group-panel";
import { GroupStatus } from "./group-status";
import { ReopenForm, ReviewForm } from "./review-panel";
import { num, StockBar } from "./stock-bar";
import { usePanel } from "./use-panel";

const days = (n: number | null) => (n === null ? "Not set" : `${n} day${n === 1 ? "" : "s"}`);
const Title = ({ children }: { children: React.ReactNode }) => <h2 className="text-base font-semibold lg:text-[19px]">{children}</h2>;
const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => <div><dt className="text-sm text-ink-2">{label} <Explain word={label} /></dt><dd className="text-[15px] font-semibold">{children}</dd></div>;

/** A grade's papers: links to the uploaded ones, the words of a typed reference, or that it is a material of its own in Materials. */
function Documents({ x }: { x: GradeView }) {
  const link = "inline-flex min-h-11 items-center text-[15px] font-semibold text-primary-ink underline-offset-2 hover:underline";
  const one = (name: string, ref: string | null, url: string | null) => url ? <a key={name} href={url} target="_blank" rel="noopener" className={link}>{name}</a> : ref && <span key={name} className="text-[15px] text-ink-2">{name}: {ref}</span>;
  const papers = [one("Datasheet", x.datasheetRef, x.datasheetUrl), one("Trial report", x.trialRef, x.trialUrl)].filter(Boolean);
  return <div className="flex min-h-11 flex-wrap items-center gap-x-5">{papers.length ? papers : <span className="text-[15px] text-ink-2">{x.itemCode ? <>From Materials: <span className="font-mono">{x.itemCode}</span></> : "No documents"}</span>}</div>;
}

/** One group: what waits for QA first, then the approved grades in the order they are used, and a summary beside them. */
export function GroupView({ g, manage, review, category, items, suppliers }: {
  g: Group; manage: boolean; review: boolean; category: string; items: PickItem[]; suppliers: { id: string; name: string }[];
}) {
  const panel = usePanel(), [rejectedOpen, setRejectedOpen] = useState(false);
  const waiting = g.grades.filter((x) => x.status === "PENDING_QA"), approved = g.grades.filter((x) => x.status === "APPROVED"), rejected = g.grades.filter((x) => x.status === "REJECTED");
  const picked = g.grades.find((x) => x.id === panel.grade);
  const reviewing = panel.panel === "review" && review && picked?.status === "PENDING_QA", reopening = panel.panel === "reopen" && review && !!picked && picked.status !== "PENDING_QA";

  const arrow = (x: GradeView, i: number, dir: "up" | "down", go: (dir: "up" | "down") => void) => {
    const end = dir === "up" ? i === 0 : i === approved.length - 1, Icon = dir === "up" ? ArrowUp : ArrowDown;
    // At the end it stays a button that does nothing: a disabled one would drop the keyboard's place.
    return (
      <button type="button" aria-label={`Move ${x.gradeName} ${dir}`} aria-disabled={end || undefined} onClick={() => { if (!end) go(dir); }}
        className={cn("flex size-12 items-center justify-center rounded-[10px] text-primary-ink transition-[background-color,scale] duration-150 motion-reduce:transition-none md:size-11", end ? "cursor-default opacity-30" : "cursor-pointer hover:bg-primary-soft active:scale-[0.97] motion-reduce:active:scale-100")}>
        <Icon size={20} aria-hidden />
      </button>
    );
  };
  const row = (x: GradeView, i: number, go: (dir: "up" | "down") => void) => (
    <article className="flex flex-col gap-3 rounded-[10px] bg-surface p-4">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <span className={cn("mt-0.5 flex size-8 flex-none items-center justify-center rounded-full text-[15px] font-semibold", i === 0 ? "bg-primary text-on-primary" : "bg-surface-sunken")}>{i + 1}</span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="text-base font-semibold [overflow-wrap:anywhere] lg:text-[19px]">{x.gradeName}</h3>
          <p className="text-[15px] text-ink-2">{x.supplierName} · {x.autoApproved ? "all parts" : "non-automotive parts only"}</p>
        </div>
        {manage && approved.length > 1 && <div className="flex flex-none items-center">{arrow(x, i, "up", go)}{arrow(x, i, "down", go)}</div>}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 md:pl-11">
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          <Fact label="In stock">{num(x.stock)} {g.uom}</Fact><Fact label="Delivery time">{days(x.leadTimeDays)}</Fact><Fact label="Price">{x.price === null ? "Not set" : `₹${num(x.price)}`}</Fact>
        </dl>
        <div className="flex flex-wrap items-center gap-x-2">
          <Documents x={x} />
          {review && <ActionButton level="text" aria-label={`Reopen ${x.gradeName}`} onClick={() => panel.open("reopen", x.id)}>Reopen</ActionButton>}
        </div>
      </div>
    </article>
  );

  return (
    <>
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-6">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-[25px] font-semibold leading-tight [overflow-wrap:anywhere] lg:text-[34px]">{g.name}</h1>
          <GroupStatus state={groupState(g)} />
          {g.warning && <p className="text-[15px] text-ink-2">{g.warning}</p>}
        </div>
        {manage && <ActionButton level={review && waiting.length > 0 ? "soft" : "main"} className="flex-none" onClick={() => panel.open("add")}>Add grade</ActionButton>}
      </header>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-8">
          {waiting.length > 0 && (
            <section aria-label="Waiting for QA" className="flex flex-col gap-3">
              <Title>Waiting for QA</Title>
              {waiting.map((x, i) => (
                <article key={x.id} className="flex flex-col gap-3 rounded-[10px] bg-warn-bg p-4 md:flex-row md:items-center md:justify-between">
                  <div className="flex min-w-0 flex-col">
                    <h3 className="text-base font-semibold [overflow-wrap:anywhere] lg:text-[19px]">{x.gradeName}</h3>
                    <p className="text-[15px] text-warn-ink">{x.supplierName} · {review ? "waiting for your decision" : "waiting for a QA inspector"}</p>
                    {x.decisionNote && <p className="text-[15px]">Reopened: {x.decisionNote}</p>}
                  </div>
                  {review ? <ActionButton level={i === 0 ? "main" : "soft"} className="flex-none" aria-label={waiting.length > 1 ? `Review grade ${x.gradeName}` : undefined} onClick={() => panel.open("review", x.id)}>Review grade</ActionButton> : <Documents x={x} />}
                </article>
              ))}
            </section>
          )}

          <section aria-label="Approved grades" className="flex flex-col gap-3">
            <div><Title>Approved grades</Title>{approved.length > 1 && <p className="text-[15px] text-ink-2">Use number 1 first.</p>}</div>
            {approved.length > 0 ? <GradeOrder grades={approved} move={moveGradeAction} row={row} /> : (
              <div className="flex flex-col items-start gap-3 rounded-[10px] bg-surface p-4">
                <p className="text-[15px]">Nothing can stand in for {g.itemCode} until QA approves a grade.</p>
                {manage && waiting.length === 0 && <ActionButton level="soft" onClick={() => panel.open("add")}>{g.grades.length ? "Add another grade" : "Add the first grade"}</ActionButton>}
              </div>
            )}
          </section>

          {rejected.length > 0 && (
            <section aria-label="Rejected grades" className="flex flex-col items-start gap-3">
              <ActionButton level="text" className="-ml-3" aria-expanded={rejectedOpen} onClick={() => setRejectedOpen(!rejectedOpen)}>{rejectedOpen ? "Hide" : "Show"} {rejected.length} rejected</ActionButton>
              {rejectedOpen && <ul className="flex w-full flex-col gap-2">{rejected.map((x) => (
                <li key={x.id} className="flex flex-wrap items-start justify-between gap-3 rounded-[10px] bg-surface p-4">
                  <div className="flex min-w-0 flex-1 flex-col"><h3 className="text-base font-semibold [overflow-wrap:anywhere] lg:text-[19px]">{x.gradeName}</h3><p className="text-[15px] text-ink-2">{x.supplierName}</p><p className="text-[15px] [overflow-wrap:anywhere]">{x.decisionNote ?? "No reason recorded"}</p></div>
                  {review && <ActionButton level="text" aria-label={`Reopen ${x.gradeName}`} onClick={() => panel.open("reopen", x.id)}>Reopen</ActionButton>}
                </li>
              ))}</ul>}
            </section>
          )}
        </div>

        <aside aria-label="Summary" className="flex flex-col gap-6 rounded-[10px] bg-surface p-5">
          <StockBar onHand={g.onHand} min={g.min} uom={g.uom} large />
          <div className="flex flex-col gap-2"><h2 className="text-sm text-ink-2">Values it must meet</h2><Tags values={g.spec} none="No values set" /></div>
          <div className="flex flex-col gap-2"><h2 className="text-sm text-ink-2">Used in</h2><Tags values={g.usedIn} none="No part yet" mono /></div>
          <p className="text-sm text-ink-2">Automotive parts draw only from grades approved for all parts.</p>
          <p className="text-sm text-ink-2">Group <span className="font-mono text-ink">{g.code}</span>, material <span className="font-mono text-ink">{g.itemCode}</span></p>
        </aside>
      </div>

      {manage && (
        <GroupPanel open={panel.panel === "add"} panel={panel} title="Add grade">
          <AddGradeForm groupId={g.id} itemCode={g.itemCode} items={items} category={category} suppliers={suppliers} exclude={[g.itemId, ...g.grades.flatMap((x) => (x.itemId ? [x.itemId] : []))]} />
        </GroupPanel>
      )}
      {review && <GroupPanel open={reviewing || reopening} panel={panel} title={reviewing ? `Review ${picked?.gradeName}` : `Reopen the decision on ${picked?.gradeName ?? "this grade"}`}>
        {picked && (reviewing ? <ReviewForm key={picked.id} g={g} x={picked} /> : <ReopenForm key={picked.id} g={g} x={picked} />)}
      </GroupPanel>}
    </>
  );
}
