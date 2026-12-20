import Link from "next/link";
import { redirect } from "next/navigation";
import { Form } from "@/components/form";
import { db } from "@/server/db";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { openIssueSlips } from "@/server/services/stores";
import { storeOfCategory, storeOfLocation } from "@/lib/stores";
import { btnSecondaryCls, Flash } from "@/components/flash";
import { SearchBar } from "@/components/search-bar";
import { fmtMoment } from "@/lib/plant-time";
import { href, matches } from "@/lib/url";
import { jobLabels, jobMaterials, loadPlan, type JobLabel } from "@/server/services/job-materials";
import { AskPanel } from "@/components/requests/ask-panel";
import { AskBoard } from "@/components/requests/ask-board";
import { OrdersFor } from "@/components/planning/orders-for";
import { num, plural } from "@/components/partners/format";
import { SidePanel } from "@/components/side-panel";
import { PackagePlus, Undo2 } from "lucide-react";
import { ExtraPanel } from "@/components/requests/extra-panel";
import { ReturnPanel } from "@/components/requests/return-panel";
import { Badge, Card, DataTable, headerBtnCls, Mono, PageHeader } from "@/components/ui";
import { askStore, askStoreForAll, cancelAsk, giveBack, raiseRequest } from "./actions";

export const instant = false;

const STATUS = { OPEN: ["warn", "Waiting"], PARTIAL: ["info", "Partly given"], ISSUED: ["ok", "Given"], CANCELLED: ["neutral", "Cancelled"] } as const;

/** The planned job a request is for. `asked` is false where the request never had one. */
function JobLine({ job, asked, reason, pos = [], extra = false }: { job?: JobLabel; asked: boolean; reason?: string | null; pos?: string[]; extra?: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
      {job && <span><b className="font-semibold text-ink">{job.part}</b>, for {job.po}, {job.moved ? `now on ${job.machine}, ` : ""}starts {fmtMoment(job.start)}</span>}
      {job?.moved && <Badge tone="warn">Planner moved the job</Badge>}
      {extra && <Badge tone="info">Extra</Badge>}
      {!job && pos.length > 0 && <span>For {pos.join(", ")}</span>}
      {!job && asked && <Badge tone="warn">Job taken off the plan</Badge>}
      {reason && <span>Reason: {reason}</span>}
    </span>
  );
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Material requests: production's side of the flow. The production lead asks the store for what the jobs on the planner's machine plan
 * need (services/job-materials.ts) and gives back what is left. The store issues the slips on the Issue desk (/issue-desk).
 */
export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; q?: string; show?: string; job?: string; panel?: string; for?: string }> }) {
  const user = await requireView("requests");
  const { error, ok, q: rawQ, show, job: jobId, panel, for: extraFor } = await searchParams;
  const q = rawQ?.trim() || undefined;
  const raise = can(user, "request.create"), returner = can(user, "material.return");
  // The store issues these on the Issue desk; someone who only issues or takes back has nothing to do here.
  if (!raise) redirect(panel === "return" ? "/issue-desk?tab=returns" : "/issue-desk");

  const plan = await loadPlan();
  const [items, machines, requests, bins, slips, { jobs, today, now }] = await Promise.all([
    raise && panel === "extra" ? db.item.findMany({ where: { active: true, category: { notIn: ["FG", "RETURNABLE"] } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, uom: true, category: true } }) : [],
    db.machine.findMany({ select: { id: true, code: true }, orderBy: { code: "asc" } }),
    db.materialRequest.findMany({ orderBy: { createdAt: "desc" }, take: 150, include: { lines: { include: { item: true } } } }),
    returner ? db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }) : [],
    returner ? openIssueSlips() : [],
    raise ? jobMaterials(plan) : { jobs: [], today: "", now: 0 },
  ]);
  const labels = await jobLabels(plan, [...requests, ...slips.map((s) => ({ planSlotId: s.planSlotId, machineId: null, poNumbers: s.poNumbers }))]);
  const view = ["ask", "later", "waiting", "given", "all"].find((v) => v === show), busy = new Set(jobs.map((j) => j.machine)); // `show` opens that group of jobs
  const job = jobId ? jobs.find((j) => j.id === jobId) : undefined;
  const offPlan = raise ? requests.filter((r) => r.status === "OPEN" && r.fgItemId && !r.planSlotId).length : 0;
  const machineCode = new Map(machines.map((m) => [m.id, m.code]));

  const storeSlips = slips.map((s) => ({ ...s, lines: s.lines.filter((l) => l.out > 1e-9) })).filter((s) => s.lines.length > 0);
  const [jobSlips, otherSlips] = [storeSlips.filter((s) => labels.has(s.planSlotId ?? "")), storeSlips.filter((s) => !labels.has(s.planSlotId ?? ""))];
  const closePanel = href("/requests", { show: view });
  // What can come back, for the return panel: material for a job first, with the PO and product it was given for, then the latest.
  const outLines = panel === "return" ? [...jobSlips, ...otherSlips].flatMap((s) => s.lines.map((l) => ({ s, l }))) : [];
  const lying = outLines.length ? await db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE", active: true }, lot: { lotNumber: { in: [...new Set(outLines.map((x) => x.l.lotNumber))] } } }, select: { lot: { select: { lotNumber: true } }, location: { select: { code: true } } } }) : [];
  const binOf = new Map(lying.map((b) => [b.lot.lotNumber, b.location.code]));
  const out = outLines.map(({ s, l }) => {
    const label = labels.get(s.planSlotId ?? "");
    return { key: `${s.slipNumber}|${l.lotNumber}`, slip: s.slipNumber, lot: l.lotNumber, code: l.itemCode, name: l.itemName, category: l.category, store: storeOfCategory(l.category), uom: l.uom, out: l.out, issued: l.issued,
      day: day(s.issuedAt), machine: s.machine, part: label?.part ?? null, po: label?.po ?? (s.poNumbers.join(", ") || null), bin: binOf.get(l.lotNumber) ?? null };
  });

  return (
    <div className="space-y-5">
        <PageHeader
          title="Material requests" subtitle="Ask the store for what the planned jobs need, and give back what is left."
          right={<span className="flex flex-wrap gap-2">
            {raise && <Link href={href("/requests", { show: view, panel: "extra" })} scroll={false} className={headerBtnCls}><PackagePlus size={16} aria-hidden />Extra request</Link>}
            {returner && <Link href={href("/requests", { show: view, panel: "return" })} scroll={false} className={headerBtnCls}><Undo2 size={16} aria-hidden />Return material</Link>}
          </span>}
        />
        <Flash error={error} ok={ok} />

        {raise && panel === "extra" && <ExtraPanel jobs={jobs} items={items} first={extraFor} now={now} closeHref={closePanel} action={raiseRequest} />}
        {returner && panel === "return" && <ReturnPanel lots={out} bins={bins.map((b) => ({ code: b.code, store: storeOfLocation(b) }))} closeHref={closePanel} action={giveBack} />}

        {raise && (
          <>
            {offPlan > 0 && <p className="rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink">{plural(offPlan, "open request")} for a job the planner has taken off the plan. <a href="#all-requests" className="font-semibold underline">Cancel what you don&apos;t need</a>.</p>}
            <AskBoard key={jobs.map((j) => j.requests.length).join()} jobs={jobs} now={now} show={view} action={askStoreForAll} idle={machines.filter((m) => !busy.has(m.code)).map((m) => m.code)} />
          </>
        )}
        {job && (
          <SidePanel narrow title={job.part.name} subtitle={`${job.part.code}, mould ${job.part.mould}`} closeHref={href("/requests", { show: view })}>
            <Card className="space-y-1.5 text-sm">
              <p><b className="font-semibold">{job.machine}</b>, {job.running ? `running now, until ${fmtMoment(job.end)}` : `${fmtMoment(job.start)} to ${fmtMoment(job.end)}`}</p>
              <p>{num(job.qty)} parts planned, for {job.po}</p>
              {job.extras.length > 0 && (
                <ul className="divide-y divide-line border-t border-line pt-1" aria-label="Extra requests">
                  {job.extras.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <span className="flex flex-wrap items-center gap-2"><Mono className="font-semibold">{r.number}</Mono><Badge tone="info">Extra</Badge><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge><span className="text-[13px] text-ink-2">{r.reason}</span></span>
                      {r.status === "OPEN" && <Form action={cancelAsk}><input type="hidden" name="id" value={r.id} /><button className={btnSecondaryCls}>Cancel request</button></Form>}
                    </li>
                  ))}
                </ul>
              )}
              {job.sentTo && <p className="font-semibold text-warn-ink">The planner moved this job. Its material was asked for at {job.sentTo}.</p>}
              {job.change !== 0 && <p className="font-semibold text-warn-ink">The planner {job.change > 0 ? `added ${num(job.change)} parts` : `took off ${num(-job.change)} parts`} since you asked. {job.change < 0 ? "Give back what is left over." : job.state === "more" ? "Ask for the difference below." : "What you asked for covers it."}</p>}
              {job.requests.length > 0 && (
                <ul className="divide-y divide-line border-t border-line pt-1">
                  {job.requests.map((r, i) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <span className="flex items-center gap-2"><Mono className="font-semibold">{r.number}</Mono><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge></span>
                      {r.status === "OPEN" && i === job.requests.length - 1 && <Form action={cancelAsk}><input type="hidden" name="id" value={r.id} /><button className={btnSecondaryCls}>Cancel request</button></Form>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            {job.requests.length > 0 && <p className="text-sm text-ink-2">Lost some, or need more than planned? <Link href={href("/requests", { show: view, panel: "extra", for: job.id })} scroll={false} className="font-semibold text-accent">Make an extra request</Link></p>}
            <AskPanel key={`${job.id}:${job.requests.length}:${job.qty}`} job={job} action={askStore} />
            <Card className="space-y-3">
              <h3 className="font-semibold">Customer orders it is for</h3>
              <OrdersFor orders={job.orders} spare={job.spare} today={today} demandLink={canView(user, "demand")} />
            </Card>
          </SidePanel>
        )}

        <section id="all-requests" className="scroll-mt-4 space-y-2">
          <h2 className="font-display text-lg font-bold">All requests</h2>
          <SearchBar q={q} scan={{ title: "Scan an item or lot" }} placeholder="Search by request, machine, part, PO, material or status" clearHref="/requests" />
          <DataTable scroll>
            <thead><tr><th>Request</th><th>For</th><th>Given / asked for</th><th>Status</th></tr></thead>
            <tbody>
              {requests.filter((r) => matches(q, r.requestNumber, STATUS[r.status][1], machineCode.get(r.machineId ?? ""), r.reason, labels.get(r.planSlotId ?? "")?.part, labels.get(r.planSlotId ?? "")?.po, ...r.poNumbers, ...r.lines.flatMap((l) => [l.item.code, l.item.name]))).map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap font-semibold"><Mono>{r.requestNumber}</Mono></td>
                  <td><span className="flex flex-col gap-0.5">{r.machineId && <span className="whitespace-nowrap font-semibold">{machineCode.get(r.machineId)}</span>}<JobLine job={labels.get(r.planSlotId ?? "")} asked={!!r.fgItemId} reason={r.reason} pos={r.poNumbers} extra={!!r.fgItemId && r.parts === null} /></span></td>
                  <td><Mono className="text-xs">{r.lines.map((l) => `${l.item.code}: ${Number(l.issuedQty)}/${Number(l.qty)} ${l.item.uom}`).join(", ")}</Mono></td>
                  <td><span className="flex flex-wrap items-center gap-2"><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge>{raise && r.status === "OPEN" && <Form action={cancelAsk}><input type="hidden" name="id" value={r.id} /><button className={btnSecondaryCls}>Cancel</button></Form>}</span></td>
                </tr>
              ))}
              {requests.length === 0 && <tr><td className="text-ink-3" colSpan={4}>No requests yet.</td></tr>}
            </tbody>
          </DataTable>
        </section>
    </div>
  );
}
