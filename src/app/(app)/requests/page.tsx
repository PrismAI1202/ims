import Link from "next/link";
import { Form } from "@/components/form";
import { db } from "@/server/db";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { issueCap, pickableLots } from "@/server/services/inventory";
import { sortForPicking } from "@/server/services/fifo";
import { openIssueSlips } from "@/server/services/stores";
import { roundToPacks, storeDef, storeOfCategory, storeOfLocation, STORES, type StoreKey } from "@/lib/stores";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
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
import { Badge, Card, DataTable, headerBtnCls, Mono, PageHeader, ScrollArea } from "@/components/ui";
import { StoresTabs } from "@/components/stores-tabs";
import { askStore, askStoreForAll, cancelAsk, giveBack, issueSlip, raiseRequest } from "./actions";

export const instant = false;

const SLIPS_SHOWN = 25; // the next ones show as these are issued
const BACK_SHOWN = 24; // slips with no planned job, latest first; "Return a lot" takes any lot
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

/** Keeps the store tab the form was posted from. */
function StoreField({ store }: { store?: string }) {
  return store ? <input type="hidden" name="store" value={store} /> : null;
}

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Material requests: one flow, three owners. The production lead asks the store for what the jobs on the planner's machine plan need
 * (services/job-materials.ts); the store issues it FIFO on an issue slip, in the order the jobs start (whole sacks, the lot's supplier
 * and make shown, approved alternate grades only); what isn't used comes back against the slip. The page shows
 * only the steps the viewer's role takes part in. From a store's tab it shows that store's requests (RM, consumables, packaging).
 */
export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; q?: string; store?: string; show?: string; job?: string; panel?: string; for?: string }> }) {
  const user = await requireView("requests");
  const { error, ok, q: rawQ, store: storeKey, show, job: jobId, panel, for: extraFor } = await searchParams;
  const q = rawQ?.trim() || undefined;
  const raise = can(user, "request.create"), issuer = can(user, "stock.issue"), returner = can(user, "material.return");
  const store = STORES.some((s) => s.key === storeKey && s.sections.includes("issue")) ? storeDef(storeKey) : null;
  const inStore = (category: string) => !store || store.categories.includes(category);

  const plan = await loadPlan();
  const [items, machines, requests, openRequests, bins, slips, { jobs, today, now }] = await Promise.all([
    raise && panel === "extra" ? db.item.findMany({ where: { active: true, category: { notIn: ["FG", "RETURNABLE"] } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, uom: true, category: true } }) : [],
    db.machine.findMany({ select: { id: true, code: true }, orderBy: { code: "asc" } }),
    db.materialRequest.findMany({ orderBy: { createdAt: "desc" }, take: 150, include: { lines: { include: { item: true } } } }),
    issuer ? db.materialRequest.findMany({ where: { status: { in: ["OPEN", "PARTIAL"] } }, orderBy: { createdAt: "asc" }, include: { lines: { include: { item: true } } } }) : [],
    returner ? db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }) : [],
    issuer || returner ? openIssueSlips() : [],
    raise ? jobMaterials(plan) : { jobs: [], today: "", now: 0 },
  ]);
  const labels = await jobLabels(plan, [...requests, ...openRequests, ...slips.map((s) => ({ planSlotId: s.planSlotId, machineId: null, poNumbers: s.poNumbers }))]);
  const view = ["ask", "later", "waiting", "given", "all"].find((v) => v === show), busy = new Set(jobs.map((j) => j.machine)); // `show` opens that group of jobs
  const job = jobId ? jobs.find((j) => j.id === jobId) : undefined;
  const offPlan = raise ? requests.filter((r) => r.status === "OPEN" && r.fgItemId && !r.planSlotId).length : 0;
  const machineCode = new Map(machines.map((m) => [m.id, m.code]));

  // Stores: requests for planned jobs in the order the jobs start, then the rest oldest first (a page of them), with, per line, the lots to pick from (oldest first) and who supplied them.
  // Lots are loaded once per item, however many lines ask for it.
  const startOf = (r: { planSlotId: string | null }) => labels.get(r.planSlotId ?? "")?.start ?? Number.MAX_SAFE_INTEGER;
  const openAll = issuer
    ? openRequests
        .map((r) => ({ request: r, lines: r.lines.filter((l) => Number(l.issuedQty) < Number(l.qty) && inStore(l.item.category)) }))
        .filter((r) => r.lines.length > 0)
        .sort((a, b) => startOf(a.request) - startOf(b.request))
    : [];
  const page = openAll.slice(0, SLIPS_SHOWN);
  const lotsByItem = new Map(await Promise.all([...new Set(page.flatMap((r) => r.lines.map((l) => l.itemId)))].map(async (id) => [id, sortForPicking(await pickableLots(id))] as const)));
  const toIssue = page.map((r) => ({
    request: r.request,
    lines: r.lines.map((l) => ({ line: l, remaining: Number(l.qty) - Number(l.issuedQty), lots: lotsByItem.get(l.itemId) ?? [] })),
  }));
  const lotIds = [...new Set(toIssue.flatMap((r) => r.lines.flatMap((l) => l.lots.map((x) => x.lotId))))];
  const itemIds = [...new Set(toIssue.flatMap((r) => r.lines.map((l) => l.line.itemId)))];
  const [lotInfo, grades] = await Promise.all([
    db.lot.findMany({ where: { id: { in: lotIds } }, select: { id: true, make: true, grnLine: { select: { grn: { select: { po: { select: { supplierId: true, supplier: { select: { name: true } } } } } } } } } }),
    db.equivalentGrade.findMany({ where: { group: { itemId: { in: itemIds } } }, select: { supplierId: true, gradeName: true, status: true, group: { select: { itemId: true } } } }),
  ]);
  const info = new Map(lotInfo.map((l) => [l.id, { make: l.make, supplierId: l.grnLine?.grn.po.supplierId, supplier: l.grnLine?.grn.po.supplier.name ?? "In-house" }]));
  /** A lot's grade for this material: approved alternates are labelled; a grade QA hasn't approved can't be picked. */
  const gradeOf = (itemId: string, supplierId: string | undefined) => {
    const mine = grades.filter((g) => g.group.itemId === itemId && g.supplierId === supplierId);
    if (mine.length === 0) return { ok: true, label: "" };
    const approved = mine.find((g) => g.status === "APPROVED");
    return approved ? { ok: true, label: ` · grade ${approved.gradeName}` } : { ok: false, label: ` · grade ${mine[0].gradeName} not approved` };
  };
  const waiting = openAll.length;
  const storeSlips = slips.map((s) => ({ ...s, lines: s.lines.filter((l) => l.out > 1e-9) })).filter((s) => s.lines.length > 0);
  const storeBinsFor = (category: string) => bins.filter((b) => storeOfLocation(b) === storeOfCategory(category));
  const back = store ? `/requests?store=${store.key}` : "/requests";
  const [jobSlips, otherSlips] = [storeSlips.filter((s) => labels.has(s.planSlotId ?? "")), storeSlips.filter((s) => !labels.has(s.planSlotId ?? ""))];
  const closePanel = href("/requests", { store: store?.key, show: view });
  // What can come back, for the return panel: material for a job first, with the PO and product it was given for, then the latest.
  const outLines = panel === "return" ? [...jobSlips, ...otherSlips].flatMap((s) => s.lines.map((l) => ({ s, l }))) : [];
  const lying = outLines.length ? await db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE", active: true }, lot: { lotNumber: { in: [...new Set(outLines.map((x) => x.l.lotNumber))] } } }, select: { lot: { select: { lotNumber: true } }, location: { select: { code: true } } } }) : [];
  const binOf = new Map(lying.map((b) => [b.lot.lotNumber, b.location.code]));
  const out = outLines.map(({ s, l }) => {
    const label = labels.get(s.planSlotId ?? "");
    return { key: `${s.slipNumber}|${l.lotNumber}`, slip: s.slipNumber, lot: l.lotNumber, code: l.itemCode, name: l.itemName, category: l.category, store: storeOfCategory(l.category), uom: l.uom, out: l.out, issued: l.issued,
      day: day(s.issuedAt), machine: s.machine, part: label?.part ?? null, po: label?.po ?? (s.poNumbers.join(", ") || null), bin: binOf.get(l.lotNumber) ?? null };
  });
  const shownRequests = requests.filter((r) => r.lines.some((l) => inStore(l.item.category)));

  return (
    <div className="space-y-5">
        <PageHeader
          eyebrow={store ? `STORES · ${store.name.toUpperCase()}` : "STORES"} title="Material requests" subtitle={raise ? "Ask the store for what the planned jobs need, and give back what is left." : `${plural(waiting, "request")} to issue`}
          right={<span className="flex flex-wrap gap-2">
            {raise && <Link href={href("/requests", { store: store?.key, show: view, panel: "extra" })} scroll={false} className={headerBtnCls}><PackagePlus size={16} aria-hidden />Extra request</Link>}
            {returner && <Link href={href("/requests", { store: store?.key, show: view, panel: "return" })} scroll={false} className={headerBtnCls}><Undo2 size={16} aria-hidden />Return material</Link>}
          </span>}
        >
          {canView(user, "stock") && <StoresTabs store={(store?.key ?? "rm") as StoreKey} section="issue" user={user} />}
        </PageHeader>
        <Flash error={error} ok={ok} />

        {raise && panel === "extra" && <ExtraPanel jobs={jobs} items={items} first={extraFor} now={now} closeHref={closePanel} action={raiseRequest} />}
        {returner && panel === "return" && <ReturnPanel lots={out} bins={bins.map((b) => ({ code: b.code, store: storeOfLocation(b) }))} store={store?.key} closeHref={closePanel} action={giveBack} />}

        {raise && (
          <>
            {offPlan > 0 && <p className="rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink">{plural(offPlan, "open request")} for a job the planner has taken off the plan. <a href="#all-requests" className="font-semibold underline">Cancel what you don&apos;t need</a>.</p>}
            <AskBoard key={jobs.map((j) => j.requests.length).join()} jobs={jobs} now={now} store={store?.key} show={view} action={askStoreForAll} idle={machines.filter((m) => !busy.has(m.code)).map((m) => m.code)} />
          </>
        )}
        {job && (
          <SidePanel narrow title={job.part.name} subtitle={`${job.part.code}, mould ${job.part.mould}`} closeHref={href("/requests", { store: store?.key, show: view })}>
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
            {job.requests.length > 0 && <p className="text-sm text-ink-2">Lost some, or need more than planned? <Link href={href("/requests", { store: store?.key, show: view, panel: "extra", for: job.id })} scroll={false} className="font-semibold text-accent">Make an extra request</Link></p>}
            <AskPanel key={`${job.id}:${job.requests.length}:${job.qty}`} job={job} action={askStore} />
            <Card className="space-y-3">
              <h3 className="font-semibold">Customer orders it is for</h3>
              <OrdersFor orders={job.orders} spare={job.spare} today={today} demandLink={canView(user, "demand")} />
            </Card>
          </SidePanel>
        )}

        {issuer && (
          <section className="space-y-3">
            <div>
              <h2 className="font-display text-lg font-bold">Requests to issue ({waiting})</h2>
              <p className="mt-1 text-sm text-ink-2">
                Planned jobs come first, in the order they start. The oldest lot is picked first (FIFO). Choosing another lot, an approved alternate grade or another supplier&apos;s make, needs a reason.
                Sacks aren&apos;t split: the quantity rounds up to whole sacks and the rest comes back on the issue slip.
                {canView(user, "scan") && <> Out on the floor with no signal? <Link href="/scan/issue" className="font-semibold text-accent">Issue with the offline scanner</Link>.</>}
              </p>
            </div>
            {waiting > SLIPS_SHOWN && <p className="text-xs text-ink-3">Showing the first {SLIPS_SHOWN} of {waiting}. The next ones appear as these are issued.</p>}
            {waiting === 0 && <Card><p className="text-sm text-ink-3">No open material requests{store ? ` for the ${store.name.toLowerCase()}` : ""}.</p></Card>}
            <ScrollArea label="Requests to issue">
              <div className="space-y-3">
                {toIssue.map(({ request, lines }) => (
                  <Form key={request.id} action={issueSlip}>
                    <StoreField store={store?.key} />
                    <Card className="space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span><Mono className="font-semibold">{request.requestNumber}</Mono>{request.machineId && <> · for <Mono>{machineCode.get(request.machineId)}</Mono></>}</span>
                        <span className="text-xs text-ink-3">raised {day(request.createdAt)} · {request.status === "PARTIAL" ? "part issued" : "waiting"}</span>
                      </div>
                      <JobLine job={labels.get(request.planSlotId ?? "")} asked={!!request.fgItemId} reason={request.reason} pos={request.poNumbers} extra={!!request.fgItemId && request.parts === null} />
                      {lines.map(({ line, remaining, lots }) => {
                        const pack = line.item.packSize === null ? null : Number(line.item.packSize);
                        const picks = lots.flatMap((lot) => lot.locations.map((loc) => {
                          const i = info.get(lot.lotId);
                          const g = gradeOf(line.itemId, i?.supplierId);
                          return { value: `${lot.lotNumber}|${loc.code}`, ok: g.ok, qty: loc.qty, label: `${lot.lotNumber} · ${loc.code} · ${n(loc.qty)} ${line.item.uom} · ${i?.supplier ?? "—"}${i?.make ? ` · make ${i.make}` : ""}${g.label}${lot.expiryDate ? ` · exp ${day(lot.expiryDate)}` : ""}` };
                        }));
                        const first = picks.find((p) => p.ok);
                        const want = roundToPacks(remaining, pack);
                        const cap = issueCap(remaining, pack);
                        return (
                          <div key={line.id} className="space-y-2 border-t border-line pt-3">
                            <input type="hidden" name="line" value={line.id} />
                            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                              <span><Mono className="font-semibold">{line.item.code}</Mono> {line.item.name}</span>
                              <span><b>{n(remaining)} {line.item.uom}</b> to issue
                                {want.packs !== null && <span className="text-ink-3"> · {want.packs} sack{want.packs === 1 ? "" : "s"} of {n(pack!)} = {n(want.give)}{want.extra > 0 ? `, ${n(want.extra)} comes back` : ""}</span>}
                              </span>
                            </div>
                            {picks.length === 0 ? <p className="text-sm font-semibold text-danger">No approved stock available.</p> : (
                              <div className="grid gap-2 md:grid-cols-[2fr_8rem_1.2fr]">
                                <label className="text-[13px]">Lot, bin, supplier and make <span className="text-ink-3">(FIFO first)</span>
                                  <select name={`pick_${line.id}`} defaultValue={first?.value} className={inputCls}>
                                    {picks.map((p) => <option key={p.value} value={p.value} disabled={!p.ok}>{p.label}</option>)}
                                  </select>
                                </label>
                                <label className="text-[13px]">Qty ({line.item.uom})
                                  <input name={`qty_${line.id}`} type="number" step="any" min="0" max={cap} defaultValue={first ? Math.min(want.give, first.qty) : ""} className={inputCls} />
                                </label>
                                <label className="text-[13px]">Reason, if not the first lot<input name={`override_${line.id}`} maxLength={200} placeholder="e.g. approved alternate grade" className={inputCls} /></label>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-ink-3">Leave a quantity blank to skip that line. One issue slip number covers everything issued here.</span>
                        <button className={btnCls}>Issue on slip</button>
                      </div>
                    </Card>
                  </Form>
                ))}
              </div>
            </ScrollArea>
          </section>
        )}

        {issuer && (
          <section id="slips" className="scroll-mt-4 space-y-3">
            <div>
              <h2 className="font-display text-lg font-bold">Material still at the machines</h2>
              <p className="mt-1 text-sm text-ink-2">What the store gave in the last 14 days, less what production booked as used and what came back. When a job ends, return what is left over; it goes back into the same lot.</p>
            </div>
            {storeSlips.length === 0 && <Card><p className="text-sm text-ink-3">Nothing issued in the last 14 days is still out at a machine.</p></Card>}
            {[{ name: "", list: jobSlips }, { name: `Not linked to a planned job (${otherSlips.length})`, list: otherSlips }].filter((g) => g.list.length > 0).map((g) => (
            <details key={g.name} open={!g.name || undefined} className="group space-y-2.5">
            <summary className={g.name ? "cursor-pointer py-2.5 text-sm font-semibold" : "hidden"}>{g.name}</summary>
            {g.name && g.list.length > BACK_SHOWN && <p className="text-[13px] text-ink-3">Showing the latest {BACK_SHOWN}. To give back something older, use Return material.</p>}
            <ScrollArea size="md" label="Issue slips with material out">
              <div className="grid gap-2.5 md:grid-cols-2">
                {(g.name ? g.list.slice(0, BACK_SHOWN) : g.list).map((s) => (
                  <article key={s.slipNumber} className="space-y-2 rounded-[14px] bg-white p-3.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span><Mono className="font-semibold">{s.slipNumber}</Mono> <span className="text-ink-3">{[s.requestNumber !== s.slipNumber && `for ${s.requestNumber}`, s.machine].filter(Boolean).join(", ")}</span></span>
                      <span className="text-xs text-ink-3">{day(s.issuedAt)}</span>
                    </div>
                    {labels.has(s.planSlotId ?? "") && <JobLine job={labels.get(s.planSlotId!)} asked />}
                    {s.lines.map((l) => (
                      <div key={l.lotNumber} className="space-y-1.5 border-t border-line pt-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                          <span><b className="font-semibold">{l.itemName}</b> <Mono className="text-ink-3">{l.lotNumber}</Mono></span>
                          <span><b className="text-warn-ink">{n(l.out)} {l.uom} left</b> of {n(l.issued)} given</span>
                        </div>
                        {returner && (
                          <Form action={giveBack} className="flex flex-wrap items-end gap-2">
                            <StoreField store={store?.key} /><input type="hidden" name="lot" value={l.lotNumber} />
                            <input type="hidden" name="note" value={`Back on ${s.slipNumber}`} /><input type="hidden" name="slip" value={s.slipNumber} />
                            <label className="w-28 text-[13px]">Qty<input name="qty" type="number" step="any" min="0" max={l.out} defaultValue={l.out} required className={inputCls} /></label>
                            <label className="min-w-28 flex-1 text-[13px]">Bin
                              <select name="bin" required className={inputCls}>{(storeBinsFor(l.category).length ? storeBinsFor(l.category) : bins).map((b) => <option key={b.id} value={b.code}>{b.code}</option>)}</select>
                            </label>
                            <button className={btnCls}>Return</button>
                          </Form>
                        )}
                      </div>
                    ))}
                  </article>
                ))}
              </div>
            </ScrollArea>
            </details>
            ))}
          </section>
        )}

        <section id="all-requests" className="scroll-mt-4 space-y-2">
          <h2 className="font-display text-lg font-bold">All requests</h2>
          <SearchBar q={q} scan={{ title: "Scan an item or lot" }} placeholder="Search by request, machine, part, PO, material or status" keep={{ store: store?.key }} clearHref={back} />
          <DataTable scroll>
            <thead><tr><th>Request</th><th>For</th><th>Given / asked for</th><th>Status</th></tr></thead>
            <tbody>
              {shownRequests.filter((r) => matches(q, r.requestNumber, STATUS[r.status][1], machineCode.get(r.machineId ?? ""), r.reason, labels.get(r.planSlotId ?? "")?.part, labels.get(r.planSlotId ?? "")?.po, ...r.poNumbers, ...r.lines.flatMap((l) => [l.item.code, l.item.name]))).map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap font-semibold"><Mono>{r.requestNumber}</Mono></td>
                  <td><span className="flex flex-col gap-0.5">{r.machineId && <span className="whitespace-nowrap font-semibold">{machineCode.get(r.machineId)}</span>}<JobLine job={labels.get(r.planSlotId ?? "")} asked={!!r.fgItemId} reason={r.reason} pos={r.poNumbers} extra={!!r.fgItemId && r.parts === null} /></span></td>
                  <td><Mono className="text-xs">{r.lines.map((l) => `${l.item.code}: ${Number(l.issuedQty)}/${Number(l.qty)} ${l.item.uom}`).join(", ")}</Mono></td>
                  <td><span className="flex flex-wrap items-center gap-2"><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge>{raise && r.status === "OPEN" && <Form action={cancelAsk}><input type="hidden" name="id" value={r.id} /><button className={btnSecondaryCls}>Cancel</button></Form>}</span></td>
                </tr>
              ))}
              {shownRequests.length === 0 && <tr><td className="text-ink-3" colSpan={4}>No requests yet.</td></tr>}
            </tbody>
          </DataTable>
        </section>
    </div>
  );
}
