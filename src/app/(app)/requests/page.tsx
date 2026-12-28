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
import { findRun, jobLabels, jobMaterials, loadPlan, pastRuns, type JobLabel } from "@/server/services/job-materials";
import { ProductionFrame } from "@/components/production/production-frame";
import { JobRequestPanel } from "@/components/requests/job-request-panel";
import { purposeOf, REQUEST_STATUS } from "@/components/requests/wording";
import { AskBoard } from "@/components/requests/ask-board";
import { plural } from "@/components/partners/format";
import { PackagePlus, Undo2 } from "lucide-react";
import { RunPicker } from "@/components/requests/run-picker";
import { ReturnPanel } from "@/components/requests/return-panel";
import { Badge, DataTable, headerBtnCls, Mono, PageHeader } from "@/components/ui";
import { askStoreForAll, cancelAsk, giveBack } from "./actions";

export const instant = false;


/** The planned job a request is for. `asked` is false where the request never had one. */
function JobLine({ job, asked, reason, pos = [], purpose }: { job?: JobLabel; asked: boolean; reason?: string | null; pos?: string[]; purpose?: string }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
      {job && <span><b className="font-semibold text-ink">{job.run}: {job.part}</b>, for {job.po}, {job.moved ? `now on ${job.machine}, ` : ""}starts {fmtMoment(job.start)}</span>}
      {job?.moved && <Badge tone="warn">Planner moved the job</Badge>}
      {purpose && <Badge tone="info">{purpose}</Badge>}
      {!job && pos.length > 0 && <span>For {pos.join(", ")}</span>}
      {!job && asked && <Badge tone="warn">Job taken off the plan</Badge>}
      {reason && <span>Reason: {reason}</span>}
    </span>
  );
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Material requests, a part of Production (its first entry in the left panel): production's side of the flow. The production lead asks the store for what the jobs on the planner's machine plan
 * need (services/job-materials.ts) and gives back what is left. The store issues the slips on the Issue desk (/issue-desk).
 */
export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; q?: string; show?: string; job?: string; panel?: string; edit?: string }> }) {
  const user = await requireView("requests");
  const { error, ok, q: rawQ, show, job: jobId, panel, edit } = await searchParams;
  const q = rawQ?.trim() || undefined;
  const raise = can(user, "request.create"), returner = can(user, "material.return");
  // The store issues these on the Issue desk; someone who only issues or takes back has nothing to do here.
  if (!raise) redirect(panel === "return" ? "/issue-desk?tab=returns" : "/issue-desk");

  const plan = await loadPlan();
  const [past, machines, requests, bins, slips, { jobs, today, now }] = await Promise.all([
    raise && panel === "extra" ? pastRuns(plan) : [],
    db.machine.findMany({ select: { id: true, code: true }, orderBy: { code: "asc" } }),
    db.materialRequest.findMany({ orderBy: { createdAt: "desc" }, take: 150, include: { lines: { include: { item: true } } } }),
    returner ? db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }) : [],
    returner ? openIssueSlips() : [],
    raise ? jobMaterials(plan) : { jobs: [], today: "", now: 0 },
  ]);
  const labels = await jobLabels(plan, [...requests, ...slips.map((s) => ({ planSlotId: s.planSlotId, machineId: null, poNumbers: s.poNumbers }))]);
  const view = ["ask", "later", "waiting", "given", "all"].find((v) => v === show), busy = new Set(jobs.map((j) => j.machine)); // `show` opens that group of jobs
  const job = raise ? await findRun(plan, jobs, jobId) : undefined;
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
    return { key: `${s.slipNumber}|${l.lotNumber}`, slip: s.slipNumber, lot: l.lotNumber, code: l.itemCode, name: l.itemName, category: l.category, store: storeOfCategory(l.category), uom: l.uom, out: l.out, left: l.left, issued: l.issued, returned: l.returned,
      day: day(s.issuedAt), machine: s.machine, part: label?.part ?? null, po: label?.po ?? (s.poNumbers.join(", ") || null), bin: binOf.get(l.lotNumber) ?? null };
  });

  return (
    <ProductionFrame user={user} open="requests" jobs={raise ? jobs : undefined} plan={plan}>
        <PageHeader
          title="Material requests" subtitle="Ask the store for what the planned jobs need, and give back what is left."
          right={<span className="flex flex-wrap gap-2">
            {raise && <Link href={href("/requests", { show: view, panel: "extra" })} scroll={false} className={headerBtnCls}><PackagePlus size={16} aria-hidden />Request material</Link>}
            {returner && <Link href={href("/requests", { show: view, panel: "return" })} scroll={false} className={headerBtnCls}><Undo2 size={16} aria-hidden />Return material</Link>}
          </span>}
        />
        <Flash error={error} ok={ok} />

        {raise && panel === "extra" && <RunPicker runs={[...jobs, ...past.filter((p) => !jobs.some((j) => j.id === p.id))]} show={view} closeHref={closePanel} />}
        {returner && panel === "return" && <ReturnPanel lots={out} bins={bins.map((b) => ({ code: b.code, store: storeOfLocation(b) }))} closeHref={closePanel} action={giveBack} />}

        {raise && (
          <>
            {offPlan > 0 && <p className="rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink">{plural(offPlan, "open request")} for a job the planner has taken off the plan. <a href="#all-requests" className="font-semibold underline">Cancel what you don&apos;t need</a>.</p>}
            <AskBoard key={jobs.map((j) => j.requests.length).join()} jobs={jobs} now={now} show={view} action={askStoreForAll} idle={machines.filter((m) => !busy.has(m.code)).map((m) => m.code)} />
          </>
        )}
        {job && (
          <JobRequestPanel job={job} today={today} back={closePanel} edit={edit} demandLink={canView(user, "demand")} />
        )}

        <section id="all-requests" className="scroll-mt-4 space-y-2">
          <h2 className="font-display text-lg font-bold">All requests</h2>
          <SearchBar q={q} scan={{ title: "Scan an item or lot" }} placeholder="Search by request, run, machine, part, PO, material or status" clearHref="/requests" />
          <DataTable scroll>
            <thead><tr><th>Request</th><th>For</th><th>Issued / asked for</th><th>Status</th></tr></thead>
            <tbody>
              {requests.filter((r) => matches(q, r.requestNumber, REQUEST_STATUS[r.status][1], machineCode.get(r.machineId ?? ""), r.reason, labels.get(r.planSlotId ?? "")?.part, labels.get(r.planSlotId ?? "")?.run, labels.get(r.planSlotId ?? "")?.po, ...r.poNumbers, ...r.lines.flatMap((l) => [l.item.code, l.item.name]))).map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap font-semibold"><Mono>{r.requestNumber}</Mono></td>
                  <td><span className="flex flex-col gap-0.5">{r.machineId && <span className="whitespace-nowrap font-semibold">{machineCode.get(r.machineId)}</span>}<JobLine job={labels.get(r.planSlotId ?? "")} asked={!!r.fgItemId} reason={r.reason} pos={r.poNumbers} purpose={r.fgItemId ? purposeOf(r.lines.map((l) => ({ stage: l.stage, qty: Number(l.qty), extra: Number(l.extraQty) }))) : undefined} /></span></td>
                  <td><Mono className="text-xs">{r.lines.map((l) => `${l.item.code}: ${Number(l.issuedQty)}/${Number(l.qty)} ${l.item.uom}`).join(", ")}</Mono></td>
                  <td><span className="flex flex-wrap items-center gap-2"><Badge tone={REQUEST_STATUS[r.status][0]}>{REQUEST_STATUS[r.status][1]}</Badge>{raise && (r.status === "OPEN" || r.status === "PARTIAL") && labels.has(r.planSlotId ?? "") && <Link href={href("/requests", { show: view, job: r.planSlotId!, edit: r.id })} scroll={false} aria-label={`Edit ${r.requestNumber}`} className={btnSecondaryCls}>Edit</Link>}{raise && r.status === "OPEN" && <Form action={cancelAsk}><input type="hidden" name="id" value={r.id} /><button className={btnSecondaryCls}>Cancel</button></Form>}</span></td>
                </tr>
              ))}
              {requests.length === 0 && <tr><td className="text-ink-3" colSpan={4}>No requests yet.</td></tr>}
            </tbody>
          </DataTable>
        </section>
    </ProductionFrame>
  );
}
