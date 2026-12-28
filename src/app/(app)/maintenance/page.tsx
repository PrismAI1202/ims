import { Explain, ExplainField } from "@/components/info-tip";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { db } from "@/server/db";
import { can } from "@/server/auth/permissions";
import { requireView } from "@/server/auth/guard";
import { machinePmRows, machineReliability, mouldHistory, mouldRows, PM_CHECKS, type MachinePmRow, type MouldMaint } from "@/server/services/maintenance";
import { runTimeMoulds, type RunTimeMould } from "@/server/services/run-times";
import { getMouldChangeMin, getPlanOeePct } from "@/server/services/settings";
import { DEFAULT_MACHINE_PM_CHECKS } from "@/lib/machine-pm";
import { fmtDate, plantDay } from "@/lib/plant-time";
import { Form } from "@/components/form";
import { btnCls, btnDangerCls, btnOkCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { CrumbTail } from "@/components/breadcrumbs";
import { RailFrame } from "@/components/rail-frame";
import { workOfMaintenance } from "@/server/services/work-counts";
import { SidePanel } from "@/components/side-panel";
import { SortLink } from "@/components/sort-link";
import { RunTimesTable } from "@/components/moulds/run-times-table";
import { Badge, Card, Eyebrow, Mono, PageHeader } from "@/components/ui";
import { perHourOf, RUN_GRID, showPerHour } from "@/lib/run-time";
import { parseSort, sortRows, type SortBy } from "@/lib/sort";
import { href, matches } from "@/lib/url";
import {
  addMachineAction, addMouldAction, completePmAction, machinePmAction, logRepairAction, mouldSettingsAction, plantSetupAction, reactivateAction, removeMachineAction,
  removeMouldAction, removeRunTimeAction, saveMachineAction, saveMouldAction, saveRunTimeAction,
} from "./actions";

export const instant = false;

type Search = { error?: string; ok?: string; tab?: string; id?: string; machine?: string; new?: string; q?: string; by?: string; show?: string; retired?: string };

const STATE = {
  OK: { t: "OK", tone: "ok" as const, color: "#1E7A46" },
  DUE_SOON: { t: "PM due soon", tone: "warn" as const, color: "#E0A526" },
  OVERDUE: { t: "Overdue", tone: "danger" as const, color: "#B42318" },
};
const fmt = (n: number) => Math.abs(n).toLocaleString("en-US");
const pmText = (m: MouldMaint) => (m.left <= 0 ? `${fmt(m.left)} over` : `${fmt(m.left)} shots`);
const MOULD_GRID = "grid items-center gap-x-4 gap-y-1 p-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,0.8fr)_4rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_7rem]";
const MACHINE_GRID = "grid items-center gap-x-4 gap-y-1 p-3 md:grid-cols-[minmax(0,1.4fr)_5rem_minmax(0,1.6fr)_6rem_6rem_5rem_5rem_minmax(0,1fr)]";
const listCls = "relative min-h-0 overflow-y-auto overscroll-contain rounded-[14px] bg-white [scrollbar-gutter:stable] focus-visible:outline-2 focus-visible:outline-accent md:flex-1";
const headCls = "sticky top-0 z-10 hidden bg-canvas text-xs font-semibold text-ink-3 md:grid";
const cap = "text-[11px] text-ink-3 md:hidden";

/** "12 s · 300/h" from the mould's own time, else how many machines have one. */
function timeText(t: RunTimeMould | undefined) {
  if (!t) return "—";
  if (t.own.cycleSec !== null) { const s = t.own.cycleSec / Math.max(1, t.cavities); return `${showPerHour(perHourOf(s))} parts/h`; }
  return t.machines.length ? `On ${t.machines.length} machine${t.machines.length === 1 ? "" : "s"}` : "No time yet";
}

export default async function MouldsMachinesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("maintenance");
  const sp = await searchParams;
  const tab = sp.tab === "moulds" || sp.tab === "machines" ? sp.tab : "times";
  const q = sp.q?.trim() || undefined;
  const manage = can(user, "maintenance.manage");
  const canEdit = can(user, "equipment.manage");
  const canTime = manage || canEdit || can(user, "plan.manage");
  const retired = canEdit && sp.retired === "1";
  const show = sp.show;

  const [moulds, times, machines, rel, rawMoulds, plantSetup, machinePm, planOee] = await Promise.all([
    mouldRows(undefined, { includeRetired: true }),
    runTimeMoulds(undefined, { includeRetired: true }),
    db.machine.findMany({ orderBy: { code: "asc" }, include: { moulds: { where: { active: true }, select: { code: true } }, runTimes: { include: { mould: { select: { id: true, code: true, cavities: true } } } } } }),
    machineReliability(30),
    db.mould.findMany({ select: { id: true, name: true, cavities: true, shotWeightG: true, runnerWeightG: true, machineId: true, active: true, minTonnage: true, pmIntervalShots: true, lifeShots: true, openingShots: true } }),
    getMouldChangeMin(),
    machinePmRows(),
    getPlanOeePct(),
  ]);
  const raw = new Map(rawMoulds.map((m) => [m.id, m]));
  const timeOf = new Map(times.map((t) => [t.id, t]));
  const relOf = new Map(rel.map((r) => [r.machineId, r]));
  const activeMachines = machines.filter((m) => m.active);
  const isActive = (id: string) => raw.get(id)?.active ?? true;
  const missing = (t: RunTimeMould) => t.own.cycleSec === null && t.machines.length === 0;

  const params = { tab: tab === "times" ? undefined : tab, q, by: sp.by, show, retired: retired ? "1" : undefined };
  const u = (over: Record<string, string | undefined>) => href("/maintenance", { ...params, ...over });
  const here = u({});
  const live = moulds.filter((m) => isActive(m.id));
  const overdue = live.filter((m) => m.state === "OVERDUE").length;
  const machinesOverdue = activeMachines.filter((m) => machinePm.get(m.id)?.status.state === "OVERDUE").length;

  const work = await workOfMaintenance(user);
  // ── Run times ──
  const timeRows = times.filter((t) => t.active && matches(q, t.code, t.name, ...t.parts, ...t.machines.map((r) => r.machine ?? "")) && (show !== "missing" || missing(t)));
  const nMissing = times.filter((t) => t.active && missing(t)).length;

  // ── Moulds ──
  type M = MouldMaint;
  const mouldSort: SortBy<M> = {
    mould: { of: (m) => m.code, first: "asc" }, machine: { of: (m) => m.machineCode, first: "asc" }, cav: { of: (m) => m.cavities, first: "desc" },
    shots: { of: (m) => m.shots, first: "desc" }, pm: { of: (m) => m.left, first: "asc" }, life: { of: (m) => m.lifePct, first: "desc" },
    state: { of: (m) => ({ OVERDUE: 0, DUE_SOON: 1, OK: 2 })[m.state], first: "asc" },
  };
  const mouldBy = tab === "moulds" ? parseSort(sp.by, mouldSort) : null;
  const mouldList = moulds.filter((m) => (retired || isActive(m.id)) && matches(q, m.code, m.name, m.machineCode, ...m.parts) && (show !== "due" || m.state !== "OK"));
  const mouldShown = mouldBy ? sortRows(mouldList, mouldSort[mouldBy.key].of, mouldBy.dir) : mouldList;

  // ── Machines ──
  type Mc = (typeof machines)[number];
  const machineSort: SortBy<Mc> = {
    machine: { of: (m) => m.code, first: "asc" }, press: { of: (m) => m.tonnage, first: "desc" }, times: { of: (m) => m.runTimes.length, first: "desc" },
    breakdowns: { of: (m) => relOf.get(m.id)?.breakdowns ?? 0, first: "desc" }, mtbf: { of: (m) => relOf.get(m.id)?.mtbfHours ?? null, first: "asc" },
    mttr: { of: (m) => relOf.get(m.id)?.mttrMin ?? null, first: "desc" },
  };
  const machineBy = tab === "machines" ? parseSort(sp.by, machineSort) : null;
  const pmOf = (id: string) => machinePm.get(id);
  const pmDue = (id: string) => { const s = pmOf(id)?.status.state; return s === "OVERDUE" || s === "DUE_SOON"; };
  const machineList = machines.filter((m) => (retired || m.active) && matches(q, m.code, m.name, ...m.moulds.map((x) => x.code)) && (show !== "due" || pmDue(m.id)));
  const machineShown = machineBy ? sortRows(machineList, machineSort[machineBy.key].of, machineBy.dir) : machineList;

  const sel = sp.id ? moulds.find((m) => m.id === sp.id) : undefined;
  const selMachine = sp.machine ? machines.find((m) => m.id === sp.machine) : undefined;
  const panelOpen = !!sel || !!selMachine || sp.new === "mould" || sp.new === "machine";
  const history = sel ? await mouldHistory(sel.id) : [];

  const chips = (list: { href: string; label: string; n?: number; active: boolean }[]) => (
    <nav className="inline-flex shrink-0 rounded-xl border border-border bg-white p-0.5">
      {list.map((c) => (
        <Link key={c.label} href={c.href} scroll={false} aria-current={c.active ? "true" : undefined}
          className={`flex min-h-9 items-center whitespace-nowrap rounded-[10px] px-3 text-[13px] font-semibold ${c.active ? "bg-ink text-white" : "text-ink-2 hover:bg-canvas"}`}>
          {c.label}{c.n !== undefined && <span className="ml-1.5 font-mono text-[11px] opacity-70">{c.n}</span>}
        </Link>
      ))}
    </nav>
  );
  const sortHead = <T,>(cols: [string, string, string?][], now: ReturnType<typeof parseSort>, by: SortBy<T>) =>
    cols.map(([k, label, cls]) => (by[k]
      ? <SortLink key={k} label={label} col={k} now={now} by={by} hrefFor={(s) => u({ by: s })} className={cls ?? "justify-self-start"} />
      : <span key={k} className={cls}>{label} <Explain word={label} /></span>));
  const mouldFields = (m?: { name: string; cavities: number; shotWeightG: unknown; runnerWeightG: unknown; machineId: string | null }) => (
    <>
      <label className="text-[13px] sm:col-span-2">Name<input name="name" required defaultValue={m?.name} className={inputCls} /></label>
      <label className="text-[13px]">Cavities<input name="cavities" type="number" min="1" max="256" required defaultValue={m?.cavities ?? 1} className={inputCls} /></label>
      <label className="text-[13px]">Shot weight (g)<input name="shotWeightG" type="number" step="any" min="0" defaultValue={m?.shotWeightG == null ? "" : Number(m.shotWeightG)} className={inputCls} /></label>
      <ExplainField word="Runner weight (g)"><label className="text-[13px]">Runner weight (g)<input name="runnerWeightG" type="number" step="any" min="0" defaultValue={m?.runnerWeightG == null ? "" : Number(m.runnerWeightG)} className={inputCls} /></label></ExplainField>
      <label className="text-[13px]">Usual machine
        <select name="machineId" defaultValue={m?.machineId ?? ""} className={inputCls}><option value="">Not fitted</option>{activeMachines.map((x) => <option key={x.id} value={x.id}>{x.code}{x.tonnage ? ` · ${x.tonnage} T` : ""}</option>)}</select>
      </label>
    </>
  );

  return (
    // Laptop: one screen, only the list scrolls. Phone: the page scrolls.
    <RailFrame name="Moulds & Machines" open={tab} items={[
      { key: "times", label: "Run times", title: "Run times", href: href("/maintenance", { q }), count: times.filter((t) => t.active).length, note: nMissing ? `${nMissing} without a run time` : "Every mould has one", urgent: nMissing > 0 },
      { key: "moulds", label: "Moulds", title: "Moulds", href: href("/maintenance", { tab: "moulds", q }), count: live.length, badge: work.moulds, note: overdue ? `${overdue} overdue for PM` : work.moulds ? `${work.moulds} due for PM soon` : "No PM due", urgent: overdue > 0 || work.moulds > 0 },
      { key: "machines", label: "Machines", title: "Machines", href: href("/maintenance", { tab: "machines", q }), count: activeMachines.length, badge: work.machines, note: machinesOverdue ? `${machinesOverdue} overdue for PM` : work.machines ? `${work.machines} due for PM soon` : "No PM due", urgent: machinesOverdue > 0 || work.machines > 0 },
    ]}>
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-11.25rem)] lg:min-h-96 xl:h-[calc(100dvh-9.25rem)]">
      {sel && <CrumbTail items={[{ label: "Moulds", href: href("/maintenance", { tab: "moulds" }) }, { label: sel.code }]} />}
      {selMachine && <CrumbTail items={[{ label: "Machines", href: href("/maintenance", { tab: "machines" }) }, { label: selMachine.code }]} />}
      <PageHeader title={{ times: "Run times", moulds: "Moulds", machines: "Machines" }[tab]}
        right={canEdit ? (
          <span className="flex flex-wrap gap-2">
            <Link href={u({ new: "mould" })} scroll={false} className="flex min-h-10 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-[13px] font-semibold text-white hover:bg-accent-hover"><Plus size={16} aria-hidden /> New mould</Link>
            <Link href={u({ new: "machine" })} scroll={false} className="flex min-h-10 items-center gap-1.5 rounded-[10px] border border-border-strong bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-canvas"><Plus size={16} aria-hidden /> New machine</Link>
          </span>
        ) : undefined} />
      {!panelOpen && <Flash error={sp.error} ok={sp.ok} />}

      <section aria-label="Filters" className="flex flex-none flex-wrap items-center gap-2">
        <form method="get" action="/maintenance" role="search" className="flex min-w-0 flex-1 basis-56 gap-1.5">
          {Object.entries({ ...params, q: undefined }).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search</span>
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input type="search" name="q" defaultValue={q} placeholder={tab === "machines" ? "Search machine or mould…" : "Search mould, part or machine…"} enterKeyHint="search" autoComplete="off" className="min-h-11 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm" />
          </label>
          <button className="min-h-11 cursor-pointer rounded-xl bg-ink px-3 text-sm font-semibold text-white"><span className="hidden sm:inline">Search</span><Search size={16} aria-hidden className="sm:hidden" /></button>
          {q && <Link href={u({ q: undefined })} className="flex min-h-11 items-center px-1 text-sm font-semibold text-accent">Clear</Link>}
        </form>
        <div className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
          {tab === "times" && chips([
            { href: u({ show: undefined }), label: "All", active: show !== "missing" },
            { href: u({ show: "missing" }), label: "No time yet", n: nMissing, active: show === "missing" },
          ])}
          {tab === "moulds" && chips([
            { href: u({ show: undefined }), label: "All", active: show !== "due" },
            { href: u({ show: "due" }), label: "PM due", n: live.filter((m) => m.state !== "OK").length, active: show === "due" },
          ])}
          {tab === "machines" && chips([
            { href: u({ show: undefined }), label: "All", active: show !== "due" },
            { href: u({ show: "due" }), label: "PM due", n: activeMachines.filter((m) => pmDue(m.id)).length, active: show === "due" },
          ])}
          {tab !== "times" && canEdit && chips([{ href: u({ retired: retired ? undefined : "1" }), label: "Show retired", active: retired }])}
        </div>
      </section>

      {tab === "times" && (
        <>
          <p className="flex-none text-xs text-ink-3">
            Give each mould&apos;s parts per hour. The machine plan takes the rate on the machine a job runs on (else the mould&apos;s{" "}
            <b>Default</b> rate), runs it at the planning OEE ({planOee}%, set on Planning), and adds the setup. Cavities are the mould&apos;s own: change them in its details on the Moulds tab.{!canTime && " Read only."}
          </p>
          <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] bg-white px-3 py-2 text-sm">
            <span className="font-semibold">Plant default setup</span>
            {canTime ? (
              <Form action={plantSetupAction} className="flex items-center gap-2">
                <input type="hidden" name="back" value={here} />
                <input name="plantSetup" type="number" min="0" max="1440" step="1" required defaultValue={plantSetup} key={plantSetup} aria-label="Plant default setup, minutes" className="min-h-10 w-24 rounded-lg border border-border bg-white px-2 text-right font-mono text-sm" />
                <span className="text-ink-3">min</span>
                <button className="min-h-10 cursor-pointer rounded-lg bg-ink px-3 text-[13px] font-semibold text-white">Save</button>
              </Form>
            ) : <Mono>{plantSetup} min</Mono>}
            <span className="text-xs text-ink-3">Used wherever a mould has no setup of its own. Rows with an empty setup show the minutes they use in grey. Also on Planning, as &ldquo;Mould change&rdquo;.</span>
          </div>
          <div role="region" aria-label="Run times" tabIndex={0} className={listCls}>
            <div className="sticky top-0 z-10 hidden bg-canvas md:block">
              <div className={`${RUN_GRID} px-3 py-2 text-xs font-semibold text-ink-3`}>
                <span>Mould</span><span>Machine</span><span className="text-right">Cavities</span>
                <span className="text-right">Parts per hour</span><span className="text-right">Cycle per shot</span><span className="text-right">Setup (min)</span><span />
              </div>
            </div>
            <RunTimesTable moulds={timeRows} machines={activeMachines.map((m) => ({ id: m.id, code: m.code, tonnage: m.tonnage }))} canEdit={canTime} back={here} save={saveRunTimeAction} remove={removeRunTimeAction} plantSetup={plantSetup} />
            {timeRows.length === 0 && <p className="p-4 text-sm text-ink-3">{q || show ? "No moulds match." : "No moulds yet."}</p>}
          </div>
        </>
      )}

      {tab === "moulds" && (
        <div role="region" aria-label="Moulds" tabIndex={0} className={listCls}>
          <div className={`${headCls} ${MOULD_GRID}`}>
            {sortHead<M>([["mould", "Mould"], ["parts", "Parts"], ["machine", "Usual machine"], ["cav", "Cav."], ["time", "Run time"], ["shots", "Shots"], ["pm", "To next PM"], ["state", "PM", "md:justify-self-end"]], mouldBy, mouldSort)}
          </div>
          <ul className="divide-y divide-line">
            {mouldShown.map((m) => {
              const s = STATE[m.state], on = isActive(m.id);
              return (
                <li key={m.id} className={on ? "" : "bg-canvas/70 text-ink-3"}>
                  <Link href={u({ id: m.id })} scroll={false} className={`${MOULD_GRID} hover:bg-canvas`} style={{ boxShadow: `inset 4px 0 0 ${s.color}` }}>
                    <span className="pl-1"><Mono className="font-semibold">{m.code}</Mono><span className="block truncate text-xs text-ink-3">{m.name}</span></span>
                    <span className="truncate text-xs">{m.parts.join(", ") || "—"}</span>
                    <span className="text-xs"><span className={cap}>Usual machine </span>{m.machineCode ?? "Not fitted"}</span>
                    <Mono className="text-xs"><span className={cap}>Cavities </span>{m.cavities}</Mono>
                    <span className={`text-xs ${timeOf.get(m.id) && missing(timeOf.get(m.id)!) ? "font-semibold text-warn-ink" : ""}`}>{timeText(timeOf.get(m.id))}</span>
                    <Mono className="text-xs"><span className={cap}>Shots </span>{fmt(m.shots)}<span className="block font-sans text-[11px] text-ink-3">life used {m.lifePct}%</span></Mono>
                    <span className="flex flex-col gap-1 text-xs">
                      <Mono>{pmText(m)}</Mono>
                      <span aria-hidden className="h-1.5 rounded bg-canvas"><span className="block h-1.5 rounded" style={{ width: `${m.usedPct}%`, background: s.color }} /></span>
                    </span>
                    <span className="flex gap-1.5 md:justify-end">{on ? <Badge tone={s.tone}>{s.t}</Badge> : <Badge tone="neutral">Retired</Badge>}</span>
                  </Link>
                </li>
              );
            })}
            {mouldShown.length === 0 && <li className="p-4 text-sm text-ink-3">{q || show ? "No moulds match." : canEdit ? "No moulds yet. Use New mould to add one." : "No moulds yet."}</li>}
          </ul>
        </div>
      )}

      {tab === "machines" && (
        <>
          <p className="flex-none text-xs text-ink-3">Last 30 days · MTBF = run hours ÷ breakdowns · MTTR = repair minutes ÷ breakdowns. Log stops under <Link href="/production" className="font-semibold text-accent">Production → Log downtime</Link>.</p>
          <div role="region" aria-label="Machines" tabIndex={0} className={listCls}>
            <div className={`${headCls} ${MACHINE_GRID}`}>
              {sortHead<Mc>([["machine", "Machine"], ["press", "Press"], ["fitted", "Moulds fitted"], ["times", "Run times"], ["breakdowns", "Breakdowns"], ["mtbf", "MTBF"], ["mttr", "MTTR"], ["next", "PM"]], machineBy, machineSort)}
            </div>
            <ul className="divide-y divide-line">
              {machineShown.map((m) => {
                const r = relOf.get(m.id);
                return (
                  <li key={m.id} className={m.active ? "" : "bg-canvas/70 text-ink-3"}>
                    <Link href={u({ machine: m.id })} scroll={false} className={`${MACHINE_GRID} hover:bg-canvas`}>
                      <span><Mono className="font-semibold">{m.code}</Mono>{!m.active && <Badge tone="neutral">Retired</Badge>}<span className="block truncate text-xs text-ink-3">{m.name}</span></span>
                      <span className="text-xs">{m.tonnage ? `${m.tonnage} T` : "—"}</span>
                      <span className="truncate text-xs"><span className={cap}>Fitted </span>{m.moulds.map((x) => x.code).join(", ") || "—"}</span>
                      <Mono className="text-xs"><span className={cap}>Run times </span>{m.runTimes.length || "—"}</Mono>
                      <Mono className="text-xs"><span className={cap}>Breakdowns </span>{r?.breakdowns ?? 0}</Mono>
                      <Mono className="text-xs"><span className={cap}>MTBF </span>{!r || r.mtbfHours === null ? "—" : `${r.mtbfHours} h`}</Mono>
                      <Mono className={`text-xs ${r && r.mttrMin !== null && r.mttrMin > 60 ? "text-danger" : ""}`}><span className={cap}>MTTR </span>{!r || r.mttrMin === null ? "—" : `${r.mttrMin} min`}</Mono>
                      <span className="text-xs"><span className={cap}>PM </span><PmCell row={pmOf(m.id)} booked={r?.nextPm} /></span>
                    </Link>
                  </li>
                );
              })}
              {machineShown.length === 0 && <li className="p-4 text-sm text-ink-3">{q ? "No machines match." : canEdit ? "No machines yet. Use New machine to add one." : "No machines yet."}</li>}
            </ul>
          </div>
        </>
      )}

      {sp.new === "mould" && canEdit && (
        <SidePanel title="New mould" subtitle="Give it a run time afterwards, so the plan can place its jobs" closeHref={here} narrow>
          <Flash error={sp.error} />
          <Form action={addMouldAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="back" value={u({ tab: undefined, q: undefined })} />
            <label className="text-[13px] sm:col-span-2">Code<input name="code" required maxLength={30} placeholder="e.g. MLD-2001" className={inputCls} /></label>
            {mouldFields()}
            <div className="sm:col-span-2"><button className={btnCls}>Create mould</button></div>
          </Form>
        </SidePanel>
      )}
      {sp.new === "machine" && canEdit && (
        <SidePanel title="New machine" subtitle="Moulds get a run time on it under Run times" closeHref={here} narrow>
          <Flash error={sp.error} />
          <Form action={addMachineAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="back" value={u({ tab: "machines" })} />
            <label className="text-[13px]">Code<input name="code" required maxLength={30} placeholder="e.g. IMM-05" className={inputCls} /></label>
            <label className="text-[13px]">Tonnage<input name="tonnage" type="number" min="1" className={inputCls} /></label>
            <label className="text-[13px] sm:col-span-2">Name<input name="name" required placeholder="e.g. Injection Machine 120T" className={inputCls} /></label>
            <MachinePmFields />
            <div className="sm:col-span-2"><button className={btnCls}>Create machine</button></div>
          </Form>
        </SidePanel>
      )}

      {sel && (() => {
        const s = STATE[sel.state], m = raw.get(sel.id)!, t = timeOf.get(sel.id), back = u({ id: sel.id });
        const locked = sel.parts.length > 0 ? `It is on the BOM for ${sel.parts.slice(0, 3).join(", ")}. Move those to another mould first.` : "";
        return (
          <SidePanel title={`${sel.code} · mould`} subtitle={`${sel.parts.join(", ") || sel.name} · ${sel.cavities} cav${sel.machineCode ? ` · usually on ${sel.machineCode}` : ""}`} closeHref={here}>
            <Flash error={sp.error} ok={sp.ok} />
            <Card className="space-y-3">
              <div className="flex items-center justify-between"><Eyebrow>SHOT COUNTER</Eyebrow>{m.active ? <Badge tone={s.tone}>{s.t}</Badge> : <Badge tone="neutral">Retired</Badge>}</div>
              <div className="grid grid-cols-3 gap-2 text-[11px] text-ink-3">
                <span className="flex flex-col"><strong className="font-mono text-[15px] font-medium text-ink">{fmt(sel.shots)}</strong>Shot counter</span>
                <span className="flex flex-col"><strong className="font-mono text-[15px] font-medium text-ink">{fmt(sel.lastPm)}</strong>Last PM at</span>
                <span className="flex flex-col"><strong className="font-mono text-[15px] font-medium text-ink">{pmText(sel)}</strong>To next PM</span>
              </div>
              <div aria-hidden className="h-2.5 rounded-[5px] bg-canvas"><span className="block h-2.5 rounded-[5px]" style={{ width: `${sel.usedPct}%`, background: s.color }} /></div>
              <span className="text-xs text-ink-3">Life used {sel.lifePct}% of {fmt(sel.life)} shots · PM every {fmt(sel.interval)} shots</span>
            </Card>

            <Card className="space-y-2">
              <div className="flex items-center justify-between gap-2"><Eyebrow>RUN TIMES</Eyebrow><Link href={href("/maintenance", { q: sel.code })} className="text-[13px] font-semibold text-accent">{canTime ? "Edit under Run times" : "Open in Run times"}</Link></div>
              {t && (t.own.cycleSec !== null || t.machines.length > 0) ? (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-ink-3"><tr><th className="py-1 font-semibold">Machine</th><th className="text-right font-semibold">Parts / h</th><th className="text-right font-semibold">Setup</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {[t.own, ...t.machines].filter((r) => r.cycleSec !== null).map((r) => {
                      const sec = r.cycleSec! / Math.max(1, t.cavities);
                      return <tr key={r.id ?? "own"}><td className="py-1.5">{r.machine ?? "Default"}</td><td className="text-right font-mono">{showPerHour(perHourOf(sec))}</td><td className="text-right font-mono">{r.setupMin === null ? "—" : `${r.setupMin} min`}</td></tr>;
                    })}
                  </tbody>
                </table>
              ) : <p className="rounded-[10px] bg-warn-bg p-2.5 text-[13px] text-warn-ink">No run time yet: the machine plan can&apos;t place this mould&apos;s jobs.</p>}
            </Card>

            {manage && m.active && (
              <Card>
                <Form action={completePmAction} className="space-y-2">
                  <input type="hidden" name="mouldId" value={sel.id} /><input type="hidden" name="back" value={back} />
                  <Eyebrow>PM CHECKLIST · EVERY {fmt(sel.interval)} SHOTS</Eyebrow>
                  {PM_CHECKS.map((c) => <label key={c} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" name="check" value={c} className="size-6 accent-[#1e7a46]" />{c}</label>)}
                  <label className="block text-[13px]">After-PM photo (required)<input name="photo" type="file" accept="image/*,application/pdf" capture="environment" required className={`${inputCls} py-2.5 text-xs`} /></label>
                  <label className="block text-[13px]">Note<input name="note" className={inputCls} /></label>
                  <button className={`${btnOkCls} w-full`}>Complete PM · reset counter</button>
                </Form>
              </Card>
            )}

            {manage && m.active && (
              <Card className="space-y-3">
                <Eyebrow>LOG A REPAIR OR TRIAL</Eyebrow>
                <Form action={logRepairAction} className="grid gap-3 md:grid-cols-4">
                  <input type="hidden" name="mouldId" value={sel.id} /><input type="hidden" name="back" value={back} />
                  <label className="text-[13px]">Type<select name="kind" className={inputCls}><option value="REPAIR">Repair</option><option value="TRIAL">Trial</option></select></label>
                  <label className="text-[13px] md:col-span-2">What was done<input name="summary" required placeholder="e.g. Cavity 3 flash, parting line polished" className={inputCls} /></label>
                  <label className="text-[13px]">Downtime (min)<input name="downtimeMin" type="number" min="0" step="1" className={inputCls} /></label>
                  <label className="text-[13px] md:col-span-2">Photo (optional)<input name="photo" type="file" accept="image/*,application/pdf" capture="environment" className={`${inputCls} py-2.5 text-xs`} /></label>
                  <label className="text-[13px] md:col-span-2">Note<input name="note" className={inputCls} /></label>
                  <div className="md:col-span-4"><button className={btnSecondaryCls}>Save</button></div>
                </Form>
              </Card>
            )}

            {manage && (
              <Card className="space-y-3">
                <Eyebrow>PRESS SIZE AND PM PLAN</Eyebrow>
                <Form action={mouldSettingsAction} className="grid gap-3 md:grid-cols-4">
                  <input type="hidden" name="mouldId" value={sel.id} /><input type="hidden" name="back" value={back} />
                  <ExplainField word="Min press (T)"><label className="text-[13px]">Min press (T)<input name="minTonnage" type="number" min="1" step="1" defaultValue={m.minTonnage ?? ""} className={inputCls} /></label></ExplainField>
                  <ExplainField word="PM every (shots)"><label className="text-[13px]">PM every (shots)<input name="pmIntervalShots" type="number" min="1000" step="1" required defaultValue={m.pmIntervalShots} className={inputCls} /></label></ExplainField>
                  <ExplainField word="Life (shots)"><label className="text-[13px]">Life (shots)<input name="lifeShots" type="number" min="1000" step="1" required defaultValue={m.lifeShots} className={inputCls} /></label></ExplainField>
                  <ExplainField word="Counter at go-live"><label className="text-[13px]">Counter at go-live<input name="openingShots" type="number" min="0" step="1" required defaultValue={m.openingShots} className={inputCls} /></label></ExplainField>
                  <div className="md:col-span-4"><button className={btnSecondaryCls}>Save settings</button></div>
                  <p className="text-xs text-ink-3 md:col-span-4">The plan only puts this mould on machines of at least the min press. Booked shots are added to the go-live counter automatically.</p>
                </Form>
              </Card>
            )}

            {canEdit && (
              <Card className="space-y-3">
                <Eyebrow>DETAILS</Eyebrow>
                <Form action={saveMouldAction} intents={{ reactivate: reactivateAction }} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <input type="hidden" name="id" value={sel.id} /><input type="hidden" name="code" value={sel.code} /><input type="hidden" name="kind" value="mould" /><input type="hidden" name="back" value={back} />
                  {mouldFields({ name: m.name, cavities: m.cavities, shotWeightG: m.shotWeightG, runnerWeightG: m.runnerWeightG, machineId: m.machineId })}
                  <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
                    <button className={btnCls}>Save</button>
                    {!m.active && <button name="intent" value="reactivate" formNoValidate className="min-h-12 cursor-pointer text-sm font-semibold text-accent">Put back in service</button>}
                  </div>
                </Form>
                {m.active && (
                  <Form action={removeMouldAction} className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                    <input type="hidden" name="id" value={sel.id} /><input type="hidden" name="back" value={u({ tab: "moulds" })} />
                    <p className="max-w-xl text-xs text-ink-3">{locked || "Deletes a mould that was never used; one with PM, repair or plan history is retired instead and leaves the pickers."}</p>
                    <button disabled={!!locked} className={`${btnDangerCls} disabled:opacity-40`}>Remove mould</button>
                  </Form>
                )}
              </Card>
            )}

            <h3 className="font-display text-[15px] font-bold text-ink-3">Repair &amp; PM history</h3>
            <div className="grid gap-2 md:grid-cols-2">
              {history.map((h, i) => (
                <div key={i} className="flex flex-col gap-0.5 rounded-xl bg-white px-3.5 py-2.5 text-sm">
                  <span className="flex items-center gap-2 text-xs text-ink-3"><span>{h.when.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span><Badge tone={h.kind === "Repair" ? "warn" : h.kind === "PM" ? "ok" : "info"}>{h.kind}</Badge></span>
                  <span className="font-semibold">{h.what}</span>{h.note && <span className="text-xs text-ink-3">{h.note}</span>}
                </div>
              ))}
              {history.length === 0 && <Card><p className="text-sm text-ink-3">No repairs or PMs recorded yet.</p></Card>}
            </div>
          </SidePanel>
        );
      })()}

      {selMachine && (() => {
        const m = selMachine, r = relOf.get(m.id), back = u({ machine: m.id });
        return (
          <SidePanel title={`${m.code} · machine`} subtitle={`${m.name}${m.tonnage ? ` · ${m.tonnage} T` : ""}`} closeHref={here} narrow>
            <Flash error={sp.error} ok={sp.ok} />
            <Card className="grid grid-cols-3 gap-2 text-[11px] text-ink-3">
              <span className="flex flex-col"><strong className="font-mono text-[15px] font-medium text-ink">{r?.breakdowns ?? 0}</strong>Breakdowns, 30 days</span>
              <span className="flex flex-col"><strong className="font-mono text-[15px] font-medium text-ink">{!r || r.mtbfHours === null ? "—" : `${r.mtbfHours} h`}</strong>MTBF</span>
              <span className="flex flex-col"><strong className="font-mono text-[15px] font-medium text-ink">{!r || r.mttrMin === null ? "—" : `${r.mttrMin} min`}</strong>MTTR</span>
            </Card>
            <Card className="space-y-2">
              <div className="flex items-center justify-between gap-2"><Eyebrow>RUN TIMES ON {m.code}</Eyebrow><Link href={href("/maintenance", { q: m.code })} className="text-[13px] font-semibold text-accent">{canTime ? "Edit under Run times" : "Open in Run times"}</Link></div>
              {m.runTimes.length > 0 ? (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-ink-3"><tr><th className="py-1 font-semibold">Mould</th><th className="text-right font-semibold">Parts / h</th><th className="text-right font-semibold">Setup</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {[...m.runTimes].sort((a, b) => a.mould.code.localeCompare(b.mould.code)).map((x) => {
                      const sec = Number(x.cycleSec) / Math.max(1, x.mould.cavities);
                      return <tr key={x.id}><td className="py-1.5 font-mono">{x.mould.code}</td><td className="text-right font-mono">{showPerHour(perHourOf(sec))}</td><td className="text-right font-mono">{x.setupMin === null ? "—" : `${x.setupMin} min`}</td></tr>;
                    })}
                  </tbody>
                </table>
              ) : <p className="text-[13px] text-ink-3">No mould has a time of its own on this machine: the plan uses each mould&apos;s default time.</p>}
            </Card>
            <MachinePmCard row={pmOf(m.id)} machineId={m.id} back={back} canRecord={m.active && (manage || canEdit)} canPlan={canEdit} booked={r?.nextPm} />
            {canEdit && (
              <Card className="space-y-3">
                <Eyebrow>DETAILS</Eyebrow>
                <Form action={saveMachineAction} intents={{ reactivate: reactivateAction }} className="grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="id" value={m.id} /><input type="hidden" name="code" value={m.code} /><input type="hidden" name="kind" value="machine" /><input type="hidden" name="back" value={back} />
                  <label className="text-[13px]">Name<input name="name" required defaultValue={m.name} className={inputCls} /></label>
                  <label className="text-[13px]">Tonnage<input name="tonnage" type="number" min="1" defaultValue={m.tonnage ?? ""} className={inputCls} /></label>
                  <MachinePmFields d={{ days: m.pmEveryDays, hours: m.pmEveryHours, checks: m.pmChecks }} />
                  <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                    <button className={btnCls}>Save</button>
                    {!m.active && <button name="intent" value="reactivate" formNoValidate className="min-h-12 cursor-pointer text-sm font-semibold text-accent">Put back in service</button>}
                  </div>
                </Form>
                {m.active && (
                  <Form action={removeMachineAction} className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                    <input type="hidden" name="id" value={m.id} /><input type="hidden" name="back" value={u({ tab: "machines" })} />
                    <p className="max-w-md text-xs text-ink-3">Deletes a machine that was never used; one with history is retired instead. Its moulds are free to fit elsewhere.</p>
                    <button className={btnDangerCls}>Remove machine</button>
                  </Form>
                )}
              </Card>
            )}
          </SidePanel>
        );
      })()}
    </div>
    </RailFrame>
  );
}

const PM_TONE = { OVERDUE: "danger", DUE_SOON: "warn", OK: "ok", NONE: "neutral" } as const;

/** The PM column of the Machines table: where the press stands, and a PM block booked on the plan. */
function PmCell({ row, booked }: { row?: MachinePmRow; booked?: string }) {
  if (!row || row.status.state === "NONE") return <span className="text-ink-3">No PM plan</span>;
  return (
    <span className="flex flex-col items-start gap-0.5">
      <Badge tone={PM_TONE[row.status.state]}>{row.status.state === "OVERDUE" ? "Overdue" : row.status.state === "DUE_SOON" ? "Due soon" : "OK"}</Badge>
      <span className="text-ink-3">{row.status.text.replace(/^Overdue: /, "")}{booked && booked !== "—" ? ` · booked ${booked}` : ""}</span>
    </span>
  );
}

/** The PM plan on the new and edit machine forms: every N days and/or every N running hours, and the checklist. */
function MachinePmFields({ d }: { d?: { days: number | null; hours: number | null; checks: string | null } }) {
  return (
    <fieldset className="space-y-3 rounded-[10px] border border-line p-3 sm:col-span-2">
      <legend className="px-1 text-[13px] font-semibold">Preventive maintenance</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[13px]">Every (days)<input name="pmEveryDays" type="number" min="1" max="3650" step="1" defaultValue={d?.days ?? ""} placeholder="e.g. 30" className={inputCls} /></label>
        <ExplainField word="Or every (running hours)"><label className="text-[13px]">Or every (running hours)<input name="pmEveryHours" type="number" min="1" max="100000" step="1" defaultValue={d?.hours ?? ""} placeholder="e.g. 500" className={inputCls} /></label></ExplainField>
      </div>
      <label className="block text-[13px]">Checklist, one step per line
        <textarea name="pmChecks" rows={6} defaultValue={d?.checks ?? DEFAULT_MACHINE_PM_CHECKS.join("\n")} className={`${inputCls} font-normal`} />
      </label>
      <p className="text-xs text-ink-3">Due at whichever comes first. Running hours are the machine&apos;s jobs on the plan since its last PM. Leave both empty for no PM plan.</p>
    </fieldset>
  );
}

/** The machine panel's PM card: where it stands, the last PM, and recording one with its checklist. */
function MachinePmCard({ row, machineId, back, canRecord, canPlan, booked }: { row?: MachinePmRow; machineId: string; back: string; canRecord: boolean; canPlan: boolean; booked?: string }) {
  const planned = !!row && row.status.state !== "NONE";
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Eyebrow>PREVENTIVE MAINTENANCE</Eyebrow>
        {planned && <Badge tone={PM_TONE[row.status.state]}>{row.status.state === "OVERDUE" ? "Overdue" : row.status.state === "DUE_SOON" ? "Due soon" : "OK"}</Badge>}
      </div>
      {!planned ? <p className="text-[13px] text-ink-3">No PM plan yet.{canPlan ? " Set every how many days or running hours in the details below." : ""}</p> : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-ink-3">Plan</dt><dd>{[row.everyDays && `every ${row.everyDays} days`, row.everyHours && `every ${row.everyHours} running hours`].filter(Boolean).join(" or ")}</dd>
          <dt className="text-ink-3">Next</dt><dd className="font-semibold">{row.status.text}</dd>
          <dt className="text-ink-3">Last PM</dt><dd>{row.lastPm ? fmtDate(plantDay(row.lastPm.getTime())) : "None recorded"}</dd>
          <dt className="text-ink-3">Run since</dt><dd>{row.hoursRun.toLocaleString("en-IN")} h</dd>
          {booked && booked !== "—" && <><dt className="text-ink-3">Booked</dt><dd>{booked}, on the machine plan</dd></>}
        </dl>
      )}
      {planned && canRecord && (
        <details className="rounded-[10px] bg-canvas p-3">
          <summary className="cursor-pointer text-[13px] font-semibold">Record a PM done</summary>
          <Form action={machinePmAction} className="mt-3 space-y-2">
            <input type="hidden" name="machineId" value={machineId} /><input type="hidden" name="back" value={back} />
            {row.checks.map((c) => <label key={c} className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="check" value={c} required className="mt-0.5 size-4 accent-[#c2410c]" />{c}</label>)}
            <label className="block text-[13px]">Note<input name="note" maxLength={500} placeholder="Parts changed, anything found" className={inputCls} /></label>
            <button className={btnCls}>Save PM</button>
          </Form>
        </details>
      )}
    </Card>
  );
}
