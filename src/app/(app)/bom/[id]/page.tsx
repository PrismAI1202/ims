import { Explain } from "@/components/info-tip";
import { CrumbTail } from "@/components/breadcrumbs";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { ratesOf } from "@/lib/run-time";
import { requireView } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { approvedGrades, listGroups } from "@/server/services/equivalents";
import { bomRows } from "@/server/services/bom-view";
import { BomMaterials } from "@/components/bom/bom-materials";
import { bomForEditor, bomTitle } from "@/server/services/bom-view";
import { BomForm } from "@/components/bom-form";
import { Tabs } from "@/components/ui/nav";
import { duplicateBomAction, saveBomAction } from "../actions";
import { SidePanel } from "@/components/side-panel";
import { DuplicateBomForm } from "@/components/bom/duplicate-bom-form";
import { bomRun } from "@/server/services/bom-variance";
import { TOLERANCE_PCT, type BomKind } from "@/lib/bom-variance";
import { DownloadLink } from "@/components/download-link";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { Badge, Chip, DataTable, Mono, PageHeader } from "@/components/ui";

export const instant = false;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const KIND: Record<BomKind, string> = { RESIN: "RM", MASTERBATCH: "MB", REGRIND: "RG", BOP: "BOP", PACKAGING: "PKG", OFF_BOM: "Other" };
const parse = (s: string | undefined, fallback: Date) => {
  const d = s ? new Date(`${s}T00:00:00.000Z`) : fallback;
  return Number.isNaN(d.getTime()) ? fallback : d;
};

/** A titled block with its own colour, so blend, variance and grades read as separate things. Its cards sit on a tinted body. */
function Block({ color, title, note, children, aside }: { color: string; title: string; note?: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-white" style={{ borderTop: `4px solid ${color}` }}>
      <header className="flex flex-wrap items-start justify-between gap-2 px-4 pb-3 pt-3.5">
        <div>
          <h2 className="font-display text-base font-bold" style={{ color }}>{title}</h2>
          {note && <p className="mt-0.5 max-w-2xl text-[13px] text-ink-2">{note}</p>}
        </div>
        {aside}
      </header>
      <div className="space-y-3 border-t border-line bg-canvas p-3.5">{children}</div>
    </section>
  );
}

/**
 * One BOM, in two tabs. BOM: the default recipe, the alternates it allows (approved grades and regrind), what to bring for a run, and the
 * editor in place for roles with `bom.manage` (`?edit=1`). Variance (`?tab=variance`, `reports.view`): the BOM followed versus what was
 * used for the parts booked in some dates, and the runs.
 */
export default async function BomDetail({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; edit?: string; from?: string; to?: string; error?: string; ok?: string; copy?: string }> }) {
  const user = await requireView("bom");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const bom = await db.bom.findUnique({ where: { id }, include: { fgItem: true, mould: { include: { runTimes: { include: { machine: { select: { code: true } } } } } }, lines: { include: { item: true } }, customers: { include: { customer: true } }, alternates: { include: { item: true, grade: { include: { supplier: true } } }, orderBy: { createdAt: "asc" } } } });
  if (!bom) notFound();

  const canEdit = can(user, "bom.manage"), canVariance = can(user, "reports.view");
  const tab = sp.tab === "variance" && canVariance ? "variance" : "bom";
  const editing = tab === "bom" && canEdit && sp.edit === "1";
  const copying = tab === "bom" && canEdit && !editing && sp.copy === "1";
  // Parts a copy can go to: finished parts in use with no BOM, no draft and not an assembly.
  const copyTo = copying ? await db.item.findMany({
    where: { category: "FG", active: true, id: { not: bom.fgItemId }, boms: { none: {} }, masterBom: null, bomDrafts: { none: { kind: "PART" } } },
    orderBy: { code: "asc" }, select: { id: true, code: true, name: true },
  }) : [];
  const base = `/bom/${bom.id}`;
  const today = new Date();
  const from = parse(sp.from, new Date(today.getTime() - 30 * 86_400_000));
  const toDay = parse(sp.to, today);
  const bad = from >= new Date(toDay.getTime() + 86_400_000);
  const [run, groups, rows, options] = await Promise.all([
    tab === "variance" && !bad ? bomRun(id, from, new Date(toDay.getTime() + 86_400_000)) : null,
    tab === "bom" && !editing ? listGroups() : [],
    tab === "bom" && !editing ? bomRows() : null,
    editing ? Promise.all([
      db.item.findMany({ where: { category: { in: ["RM_RESIN", "RM_MASTERBATCH", "REGRIND", "BOP", "PACKAGING"] }, active: true }, orderBy: { code: "asc" } }),
      db.mould.findMany({ where: { active: true }, orderBy: { code: "asc" }, include: { runTimes: { include: { machine: { select: { code: true } } } } } }),
      db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
      approvedGrades(),
      db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, code: true, name: true } }),
      db.priceMaster.findMany({ select: { itemId: true, supplierId: true } }),
      bomForEditor(bom.fgItemId),
    ]) : null,
  ]);
  const row = rows?.all.find((r) => r.id === bom.id);

  const rejectPct = run && run.totals.good + run.totals.rejects > 0 ? (run.totals.rejects / (run.totals.good + run.totals.rejects)) * 100 : null;
  const code = new Map(bom.lines.map((l) => [l.itemId, l.item.code]));
  // Grades QA approved for this BOM's materials that the BOM doesn't allow (yet).
  const itemIds = new Set(bom.lines.map((l) => l.itemId));
  const mine = groups.filter((g) => itemIds.has(g.itemId));
  const allowed = new Set(bom.alternates.flatMap((a) => (a.gradeId ? [a.gradeId] : [])));
  const notAllowed = mine.flatMap((g) => g.grades.filter((x) => x.status === "APPROVED" && !allowed.has(x.id)).map((x) => ({ ...x, itemCode: g.itemCode })));
  const pending = mine.reduce((a, g) => a + g.grades.filter((x) => x.status === "PENDING_QA").length, 0);
  const w = Number(bom.partWeightG), rates = ratesOf(bom.mould);
  // What one part takes from the hopper: its own weight and its share of the runner, as What to bring counts it.
  const shotPerPart = w + Number(bom.mould.runnerWeightG ?? 0) / Math.max(1, bom.mould.cavities);
  const fmtG = (g: number) => (Math.round(g * 100) / 100).toLocaleString("en-IN");
  const customers = bom.customers.map((c) => c.customer).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="space-y-5">
      <div className="space-y-1">
      <CrumbTail items={[{ label: bomTitle(bom.model, bom.fgItem) }]} />
      <PageHeader title={bomTitle(bom.model, bom.fgItem)}
        subtitle={[bom.model ? bom.fgItem.name : bom.fgItem.code, `${/^mould\b/i.test(bom.mould.name) ? "" : "Mould "}${bom.mould.name === bom.mould.code ? bom.mould.code : `${bom.mould.name} (${bom.mould.code})`}`, `${bom.mould.cavities} cav`].join(" · ")}
        right={canEdit && tab === "bom" && !editing ? (
          <span className="flex flex-wrap gap-2">
            <Link href={`${base}?copy=1`} scroll={false} className={btnSecondaryCls}>Duplicate</Link>
            <Link href={`${base}?edit=1`} scroll={false} className={btnCls}>Edit BOM</Link>
          </span>
        ) : undefined}>
        <dl className="flex flex-wrap items-end gap-x-8 gap-y-2">
          <div>
            <dt className="text-xs font-semibold text-ink-3">Net part weight <Explain word="Net part weight" /></dt>
            <dd className="text-xl font-semibold tabular-nums">{fmtG(w)} g</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-ink-3">Parts per hour <Explain word="Parts per hour" /></dt>
            <dd title="The mould's run times, set under Moulds & Machines">{rates.length === 0 ? <span className="text-sm text-warn-ink">No run time</span> : (
              <ul className="space-y-0.5">
                {rates.map((r) => <li key={r.machine ?? "any"} className="flex items-baseline gap-1.5"><span className="text-xl font-semibold tabular-nums">{r.perHour.toLocaleString("en-IN")}</span><span className="text-xs text-ink-3">{r.machine === null ? "default" : `on ${r.machine}`}</span></li>)}
              </ul>
            )}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-ink-3">{customers.length === 1 ? "Customer" : "Customers"}</dt>
            <dd className="flex flex-wrap gap-1.5 pt-0.5">{customers.length ? customers.map((c) => <Chip key={c.id}>{c.name}</Chip>) : <span className="text-sm text-ink-3">None set</span>}</dd>
          </div>
          {bom.model && <div>
            <dt className="text-xs font-semibold text-ink-3">Model</dt>
            <dd className="text-sm">{bom.model}</dd>
          </div>}
          {shotPerPart > w && <>
            <div>
              <dt className="text-xs font-semibold text-ink-3">Runner per part <Explain word="Runner per part" /></dt>
              <dd className="text-sm tabular-nums">{fmtG(shotPerPart - w)} g</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-ink-3">Per part, with runner <Explain word="Per part, with runner" /></dt>
              <dd className="text-sm tabular-nums">{fmtG(shotPerPart)} g</dd>
            </div>
          </>}
        </dl>
      </PageHeader>
      </div>
      {canVariance && <Tabs variant="underline" label="BOM" items={[
        { href: base, label: "BOM", active: tab === "bom" },
        { href: `${base}?tab=variance`, label: "BOM variance", active: tab === "variance" },
      ]} />}
      {!editing && !copying && <Flash error={sp.error} ok={sp.ok} />}
      {copying && (
        <SidePanel narrow closeHref={base} title={`Duplicate ${bomTitle(bom.model, bom.fgItem)}`} subtitle="A draft copy for each variant: another colour, a customer's own marking">
          <Flash error={sp.error} />
          <DuplicateBomForm action={duplicateBomAction} fromFgItemId={bom.fgItemId} fromCode={bom.fgItem.code} parts={copyTo} />
        </SidePanel>
      )}

      {editing && options && (
        <section className="space-y-3 rounded-2xl border border-line bg-white p-4" aria-label="Edit BOM">
          <h2 className="text-sm font-semibold">Edit BOM</h2>
          <Flash error={sp.error} />
          <div>
            <BomForm action={saveBomAction} back={`${base}?edit=1`} canAddItems={can(user, "masters.manage") || can(user, "bom.manage")} canSetup={can(user, "masters.manage")} canGroups grades={options[3]}
              suppliers={options[2].map((x) => ({ id: x.id, name: x.name }))}
              fgItems={[{ id: bom.fgItemId, code: bom.fgItem.code, name: bom.fgItem.name }]}
              moulds={options[1].map((m) => ({ id: m.id, code: m.code, name: m.name, cavities: m.cavities, rates: ratesOf(m) }))}
              customers={options[4]} prices={options[5]}
              items={options[0].map((it) => ({ id: it.id, code: it.code, name: it.name, uom: it.uom, category: it.category, polymerGrade: it.polymerGrade, maxRegrindPct: it.maxRegrindPct === null ? null : Number(it.maxRegrindPct) }))}
              initial={options[6] ?? undefined}
              cancel={<Link href={base} scroll={false} className={btnSecondaryCls}>Cancel</Link>} />
          </div>
        </section>
      )}

      {tab === "bom" && !editing && (
        <div className="space-y-6">
            {row ? <BomMaterials bom={row} /> : null}

            <section className="space-y-3" aria-label="Alternate grades">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold">Alternate grades</h2>
                <Link href="/bom/groups" className="text-[13px] font-semibold text-accent">Equivalent groups →</Link>
              </div>
              {bom.alternates.length === 0 ? <p className="rounded-xl border border-line bg-white p-3 text-sm text-ink-3">None.</p> : (
                <DataTable>
                  <thead><tr><th>In place of</th><th>Alternate</th><th>Kind</th><th className="text-right">How much</th></tr></thead>
                  <tbody>
                    {bom.alternates.map((a) => (
                      <tr key={a.id}>
                        <td><Mono>{code.get(a.forItemId) ?? "—"}</Mono></td>
                        <td>{a.kind === "GRADE" ? <span className="flex flex-col"><strong>{a.grade?.gradeName}</strong><span className="text-xs text-ink-3">{a.grade?.supplier.name}</span></span>
                          : <span className="flex flex-col"><strong>{a.item?.code}</strong><span className="text-xs text-ink-3">{a.item?.name}</span></span>}</td>
                        <td>{a.kind === "GRADE" ? <Badge tone="ok">Approved grade</Badge> : <Badge tone="warn">Regrind</Badge>}</td>
                        <td className="text-right font-mono" data-sort={Number(a.maxPct ?? 100)}>{a.kind === "GRADE" ? "In full" : `Up to ${Number(a.maxPct)}% of the shot`}</td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              )}
              {notAllowed.length > 0 && <p className="text-xs text-ink-3">Approved by QA, not allowed here: {notAllowed.map((x) => `${x.gradeName} (${x.itemCode})`).join(", ")}</p>}
              {pending > 0 && <p className="text-xs text-ink-3">{pending} waiting for QA</p>}
            </section>
        </div>
      )}

      {tab === "variance" && (
            <Block color="#1D4ED8" title="BOM followed versus used"
              note="Ideal is what the BOM says the parts booked in these dates should have taken. Used is what the stores issued on MR slips for this part's jobs, less what came back from the machine. Regrind is an alternate: what went in counts towards the resin it replaced, and is flagged only above the share the BOM allows.">
              <form method="get" className="flex flex-wrap items-end gap-3 rounded-xl bg-white p-3">
                <label className="text-[13px]">From<input name="from" type="date" defaultValue={iso(from)} className={inputCls} /></label>
                <label className="text-[13px]">To<input name="to" type="date" defaultValue={iso(toDay)} className={inputCls} /></label>
                <button className={btnCls}>Show</button>
                {!bad && (
                  <span className="ml-auto flex flex-wrap gap-4 text-sm font-semibold text-accent print:hidden">
                    <DownloadLink href={`/api/v1/export/variance?format=xlsx&from=${iso(from)}&to=${iso(toDay)}`}>Excel (all parts)</DownloadLink>
                    <DownloadLink href={`/api/v1/export/variance?format=csv&from=${iso(from)}&to=${iso(toDay)}`}>CSV (all parts)</DownloadLink>
                  </span>
                )}
              </form>
              {bad && <Flash error="The start date must be before the end date." />}
              {run && (
                <>
                  <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-5">
                    {([
                      ["Runs booked", run.totals.runs.toLocaleString()], ["Good parts", `${run.totals.good.toLocaleString()} ${bom.fgItem.uom}`], ["Rejects", run.totals.rejects.toLocaleString()],
                      ["Reject rate", rejectPct === null ? "—" : `${rejectPct.toFixed(1)}%`], ["Shots", run.totals.shots.toLocaleString()],
                    ] as const).map(([label, value]) => (
                      <div key={label} className="bg-white px-3.5 py-2.5"><dd className="font-display text-lg font-extrabold">{value}</dd><dt className="text-[11px] text-ink-3">{label}</dt></div>
                    ))}
                  </dl>
                  {run.regrind && (
                    <p className={`rounded-xl px-3 py-2 text-sm ${run.regrind.over ? "bg-danger-bg font-semibold text-danger-ink" : "bg-white text-ink-2"}`}>
                      Regrind was {run.regrind.usedPct === null ? "not issued" : `${run.regrind.usedPct}% of resin and regrind issued`}; the BOM allows {run.regrind.allowedPct}%.{run.regrind.over && " More regrind went into production than the BOM allows."}
                    </p>
                  )}
                  <DataTable>
                    <thead><tr><th>Material</th><th>BOM</th><th className="text-right">Ideal (BOM followed)</th><th className="text-right">Used</th><th className="text-right" data-sort-default="desc">Difference</th><th>Status</th></tr></thead>
                    <tbody>
                      {run.rows.map((r) => {
                        const tone = r.flag === "regrind-over" || r.flag === "over" || r.flag === "off-bom" ? "text-danger-ink" : r.flag === "under" ? "text-warn-ink" : "";
                        return (
                          <tr key={r.itemId} className={r.flag === "regrind-over" ? "bg-danger-bg" : ""}>
                            <td data-sort={r.code}><span className="flex items-center gap-2"><Chip>{KIND[r.kind]}</Chip><span className="flex flex-col"><strong>{r.code}</strong><span className="text-xs text-ink-3">{r.name}</span></span></span></td>
                            <td><Mono className="text-xs">{r.bom}</Mono></td>
                            <td className="text-right font-mono" data-sort={r.ideal}>{r.ideal.toLocaleString()} {r.uom}</td>
                            <td className="text-right font-mono" data-sort={r.used}>{r.used.toLocaleString()} {r.uom}{r.inPlace > 0 && <span className="block text-[11px] text-ink-3">+ {r.inPlace.toLocaleString()} regrind in its place</span>}{r.unlinked > 0 && <span className="block text-[11px] text-ink-3">+ {r.unlinked.toLocaleString()} issued with no job</span>}{r.waiting > 0 && <span className="block text-[11px] text-ink-3">+ {r.waiting.toLocaleString()} at the machine, job not booked yet</span>}</td>
                            <td className={`text-right font-mono ${tone}`} data-sort={r.diff}>{r.kind === "REGRIND" ? <span className="text-ink-3">Counted with the resin</span> : <>{r.diff > 0 ? "+" : ""}{r.diff.toLocaleString()} {r.uom}<span className="block text-[11px]">{r.diffPct === null ? "—" : `${r.diffPct > 0 ? "+" : ""}${r.diffPct}%`}</span></>}</td>
                            <td data-sort={r.flag ?? "z"}>{r.flag === "regrind-over" ? <Badge tone="danger">Over BOM regrind</Badge> : r.flag === "over" ? <Badge tone="danger">Used more</Badge> : r.flag === "under" ? <Badge tone="warn">Used less</Badge> : r.flag === "off-bom" ? <Badge tone="danger">Not in BOM</Badge> : r.kind === "REGRIND" ? (r.used > 0 ? <Badge tone="ok">Within its share</Badge> : <span className="text-ink-3">Not used</span>) : r.ideal > 0 && r.used + r.inPlace === 0 ? <Badge tone="neutral">No issue for a job</Badge> : r.ideal > 0 ? <Badge tone="ok">On BOM</Badge> : <span className="text-ink-3">—</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </DataTable>
                  <p className="text-[11px] text-ink-3">Within {TOLERANCE_PCT}% of the ideal counts as on the BOM. &quot;Issued with no job&quot; is material given on slips that name no job, so it can&apos;t be put on one part. &quot;At the machine&quot; was given for a job of this part that has no run booked in these dates yet.</p>
                  <h3 className="pt-1 text-sm font-semibold">Runs booked</h3>
                  {run.runs.length === 0 ? <p className="rounded-xl bg-white p-3 text-sm text-ink-3">This part was not booked in these dates.</p> : (
                    <DataTable scroll>
                      <thead><tr><th data-sort-default="desc">When</th><th>Booking</th><th>Machine</th><th>Shift</th><th className="text-right">Shots</th><th className="text-right">Good</th><th className="text-right">Rejects</th></tr></thead>
                      <tbody>
                        {run.runs.map((b) => (
                          <tr key={b.id}>
                            <td className="whitespace-nowrap" data-sort={b.at.toISOString()}>{b.at.toISOString().slice(0, 16).replace("T", " ")}</td>
                            <td><Mono className="text-xs">{b.number}</Mono></td><td><Mono>{b.machine}</Mono></td><td>{b.shift}</td>
                            <td className="text-right font-mono">{b.shots.toLocaleString()}</td><td className="text-right font-mono">{b.good.toLocaleString()}</td>
                            <td className={`text-right font-mono ${b.rejects > 0 ? "text-warn-ink" : ""}`}>{b.rejects.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </DataTable>
                  )}
                </>
              )}
            </Block>
      )}
    </div>
  );
}
