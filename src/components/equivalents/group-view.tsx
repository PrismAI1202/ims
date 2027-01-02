"use client";

import { Explain } from "@/components/info-tip";
import { useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { moveGradeAction, updateGroupAction } from "@/app/(app)/bom/groups/actions";
import { ActionButton, actionButton } from "@/components/action-button";
import { IqcPill } from "@/components/bom/qc-strip";
import { inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { fieldLabel, SetupCard, SetupFoot, SetupHead } from "@/components/setup/setup";
import { Badge, DataTable } from "@/components/ui";
import { itemType } from "@/lib/item-types";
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
  const [name, setName] = useState(g.name), [spec, setSpec] = useState(g.spec), [value, setValue] = useState(""), [every, setEvery] = useState(false);
  const addValue = () => { const v = value.split(",").map((x) => x.trim()).filter(Boolean); if (v.length) { setSpec([...new Set([...spec, ...v])]); setValue(""); } };
  const changed = name.trim() !== g.name || spec.join() !== g.spec.join() || !!value.trim();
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
    <article className="flex flex-col gap-3 rounded-[10px] bg-surface-sunken p-4">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <span className={cn("mt-0.5 flex size-8 flex-none items-center justify-center rounded-full text-[15px] font-semibold", i === 0 ? "bg-primary text-on-primary" : "bg-surface")}>{i + 1}</span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="text-base font-semibold [overflow-wrap:anywhere] lg:text-[19px]">{x.gradeName}</h3>
          <p className="flex flex-wrap items-center gap-x-2 text-[15px] text-ink-2"><Badge tone="neutral">{x.itemId ? "Other make" : "Other supplier"}</Badge>{x.supplierName} · {x.autoApproved ? "all parts" : "non-automotive parts only"}</p>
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
      <SetupHead back="/bom/groups" backLabel="Back to equivalent groups" title={g.name} sub={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">Equivalent group · {itemType(g.category).name} · {g.code}<GroupStatus state={groupState(g)} /></span>} />
      {g.warning && <p className="rounded-[10px] bg-warn-bg px-4 py-3 text-[15px] text-warn-ink">{g.warning}</p>}

      <SetupCard n={1} title="Main material">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className={fieldLabel}>Material your BOMs use<span className="flex min-h-12 items-center rounded-[10px] bg-surface-sunken px-3.5 font-semibold [overflow-wrap:anywhere]">{g.itemCode}</span></div>
          {manage ? <label className={fieldLabel}>Group name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={cn(inputCls, "mt-0 min-h-12")} /></label>
            : <div className={fieldLabel}>Supplier<span className="flex min-h-12 items-center rounded-[10px] bg-surface-sunken px-3.5 font-semibold">{g.supplier ?? "None on file"}</span></div>}
          <div className={fieldLabel}>IQC preset<span className="flex min-h-12 items-center rounded-[10px] bg-surface-sunken px-2"><IqcPill name={g.iqc} category={g.category} /></span></div>
          <StockBar onHand={g.onHand} min={g.min} uom={g.uom} />
        </div>
        {manage && <p className="mt-4 text-[15px] text-ink-2">Supplier: <b className="font-semibold text-ink">{g.supplier ?? "none on file"}</b></p>}
      </SetupCard>

      <SetupCard n={2} title="Must meet" note="QA checks a stand-in against these before approving it.">
        {manage ? (
          <div className="flex flex-wrap items-center gap-2">
            {spec.map((v) => <span key={v} className="inline-flex min-h-11 items-center gap-1 rounded-full bg-surface-sunken pl-4 pr-1 text-[15px] font-semibold [overflow-wrap:anywhere]">{v}<button type="button" aria-label={`Remove ${v}`} onClick={() => setSpec(spec.filter((x) => x !== v))} className="flex size-9 cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-danger-bg hover:text-danger-ink"><X size={16} aria-hidden /></button></span>)}
            <input aria-label="Add a value" placeholder="Add, such as MFI 10 to 14" value={value} onChange={(e) => setValue(e.target.value)} onBlur={addValue} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addValue(); } }} className={cn(inputCls, "mt-0 min-h-11 w-64 rounded-full px-4")} />
          </div>
        ) : <Tags values={g.spec} none="No values set" />}
      </SetupCard>

      <SetupCard n={3} title="Stand-ins" note={`${approved.length} of ${g.grades.length} approved. Only approved ones can be issued.`}
        right={manage && <ActionButton level={review && waiting.length > 0 ? "soft" : "main"} onClick={() => panel.open("add")}>Add stand-in</ActionButton>}>
        <div className="flex min-w-0 flex-col gap-6">
          {waiting.length > 0 && (
            <section aria-label="Waiting for QA" className="flex flex-col gap-3">
              <Title>Waiting for QA</Title>
              {waiting.map((x, i) => (
                <article key={x.id} className="flex flex-col gap-3 rounded-[10px] bg-warn-bg p-4 md:flex-row md:items-center md:justify-between">
                  <div className="flex min-w-0 flex-col">
                    <h3 className="text-base font-semibold [overflow-wrap:anywhere] lg:text-[19px]">{x.gradeName}</h3>
                    <p className="flex flex-wrap items-center gap-x-2 text-[15px] text-warn-ink"><Badge tone="neutral">{x.itemId ? "Other make" : "Other supplier"}</Badge>{x.supplierName} · {review ? "waiting for your decision" : "waiting for a QA inspector"}</p>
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
              <div className="flex flex-col items-start gap-3 rounded-[10px] bg-surface-sunken p-4">
                <p className="text-[15px]">Nothing can stand in for {g.itemCode} until QA approves a grade.</p>
                {manage && waiting.length === 0 && <ActionButton level="soft" onClick={() => panel.open("add")}>{g.grades.length ? "Add another grade" : "Add the first grade"}</ActionButton>}
              </div>
            )}
          </section>

          {rejected.length > 0 && (
            <section aria-label="Rejected grades" className="flex flex-col items-start gap-3">
              <ActionButton level="text" className="-ml-3" aria-expanded={rejectedOpen} onClick={() => setRejectedOpen(!rejectedOpen)}>{rejectedOpen ? "Hide" : "Show"} {rejected.length} rejected</ActionButton>
              {rejectedOpen && <ul className="flex w-full flex-col gap-2">{rejected.map((x) => (
                <li key={x.id} className="flex flex-wrap items-start justify-between gap-3 rounded-[10px] bg-surface-sunken p-4">
                  <div className="flex min-w-0 flex-1 flex-col"><h3 className="text-base font-semibold [overflow-wrap:anywhere] lg:text-[19px]">{x.gradeName}</h3><p className="text-[15px] text-ink-2">{x.supplierName}</p><p className="text-[15px] [overflow-wrap:anywhere]">{x.decisionNote ?? "No reason recorded"}</p></div>
                  {review && <ActionButton level="text" aria-label={`Reopen ${x.gradeName}`} onClick={() => panel.open("reopen", x.id)}>Reopen</ActionButton>}
                </li>
              ))}</ul>}
            </section>
          )}
          <p className="text-sm text-ink-2">Other make: a material of its own. Other supplier: the same material from someone else. Automotive parts take only what QA approved for all parts.</p>
        </div>
      </SetupCard>

      <SetupCard n={4} title="Used in BOMs" note={g.uses.length ? `${g.uses.length} BOM${g.uses.length === 1 ? " uses" : "s use"} ${g.itemCode}. How much may be replaced is set in each BOM.` : undefined}>
        {g.uses.length === 0 ? <p className="text-[15px] text-ink-2">No BOM uses {g.itemCode} yet.</p> : <>
          <DataTable>
            <thead><tr><th>BOM</th><th>Allowed up to</th><th>First QC preset</th><th /></tr></thead>
            <tbody>
              {(every ? g.uses : g.uses.slice(0, 8)).map((u) => (
                <tr key={u.bomId}>
                  <td data-sort={u.code}><strong>{u.code}</strong> <span className="text-ink-2">{u.name}</span></td>
                  <td data-sort={u.allowed ? u.maxPct ?? 100 : 0} className={u.allowed ? "font-semibold" : "text-ink-3"}>{!u.allowed ? "Not allowed" : u.maxPct === null ? "All of it" : `${u.maxPct}%`}</td>
                  <td className={u.firstQc ? undefined : "font-semibold text-danger-ink"}>{u.firstQc ?? "Not set"}</td>
                  <td className="text-right"><Link href={`/bom/${u.bomId}`} className="font-semibold text-primary-ink hover:underline">Open BOM</Link></td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          {g.uses.length > 8 && <ActionButton level="text" className="mt-2" aria-expanded={every} onClick={() => setEvery(!every)}>{every ? "Show fewer" : `See all ${g.uses.length} BOMs`}</ActionButton>}
        </>}
      </SetupCard>

      {manage && (
        <Form action={updateGroupAction} className="contents">
          <input type="hidden" name="groupId" value={g.id} /><input type="hidden" name="name" value={name} /><input type="hidden" name="spec" value={[...spec, value].join(",")} />
          <SetupFoot problem={name.trim() ? null : "Give the group a name."} told={waiting.length ? <span className="text-warn-ink">{waiting.length} {waiting.length === 1 ? "stand-in" : "stand-ins"} waiting for QA. Not issued until approved.</span> : approved.length ? "All stand-ins approved." : <span className="text-warn-ink">No stand-in yet.</span>}>
            <Link href="/bom/groups" className={actionButton("text")}>{changed ? "Cancel" : "Back"}</Link>
            <button className={actionButton("main")} disabled={!changed || !name.trim()}>Save group</button>
          </SetupFoot>
        </Form>
      )}

      {manage && (
        <GroupPanel open={panel.panel === "add"} panel={panel} title="Add stand-in">
          <AddGradeForm groupId={g.id} itemCode={g.itemCode} items={items} category={category} suppliers={suppliers} exclude={[g.itemId, ...g.grades.flatMap((x) => (x.itemId ? [x.itemId] : []))]} />
        </GroupPanel>
      )}
      {review && <GroupPanel open={reviewing || reopening} panel={panel} title={reviewing ? `Review ${picked?.gradeName}` : `Reopen the decision on ${picked?.gradeName ?? "this grade"}`}>
        {picked && (reviewing ? <ReviewForm key={picked.id} g={g} x={picked} /> : <ReopenForm key={picked.id} g={g} x={picked} />)}
      </GroupPanel>}
    </>
  );
}
