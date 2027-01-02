import Link from "next/link";
import { db } from "@/server/db";
import { qcReports, STAGE_LABEL, type QcStageKey, type ReportBop } from "@/server/services/quality";
import { whyNotReopen } from "@/server/services/qc-edit";
import type { CheckAnswer } from "@/lib/qc-checks";
import { CoaRef } from "@/components/coa-ref";
import { DetailView } from "@/components/detail-view";
import { EditQc } from "@/components/edit-qc";
import { Badge, Mono } from "@/components/ui";
import { editQc } from "./actions";
import { Facts } from "./check";
import { fileUrl, isFileRef } from "@/server/services/storage";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const WENT: Record<string, string> = { RETURN: "Return to supplier", SCRAP: "Scrap", REGRIND: "Regrind" };
const went = (r: { regrind: number; scrap: number; action: string | null }) => (r.regrind > 0 && r.scrap > 0 ? `${n(r.regrind)} to regrind, ${n(r.scrap)} to scrap` : r.action ? WENT[r.action] : null);

/** What was taken out of the parts before regrind, for a report's facts. */
export const takenOut = (r: { bops: ReportBop[] }) => r.bops.map((b): [string, React.ReactNode] =>
  [`${b.code} taken out`, <>{n(b.good)} good, {n(b.scrap)} scrapped{b.lot && <span className="block text-xs font-normal text-ink-3">Lot {b.lot}</span>}</>]);

/** Of the passed parts, those accepted on deviation. */
export const onDeviation = (r: { deviated: number; deviationNote: string | null; uom: string }): [string, React.ReactNode][] =>
  r.deviated > 0 ? [["Of those, on deviation", <>{n(r.deviated)} {r.uom}{r.deviationNote && <span className="block text-xs font-normal text-ink-3">{r.deviationNote}</span>}</>]] : [];

/** The checklist: what was crossed, or that all of it was OK. */
export const checklist = ({ checks, preset }: { checks: CheckAnswer[]; preset?: string | null }): [string, React.ReactNode][] => {
  const bad = checks.filter((c) => !c.ok);
  return checks.length === 0 ? [] : [...(preset ? [["QC preset", preset]] as [string, React.ReactNode][] : []), ["Checks", bad.length ? <span className="text-danger-ink">Not OK: {bad.map((c) => c.label).join(", ")}</span> : `All ${checks.length} OK`]];
};

const when = (d: Date) => d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** What taking a decision back does to the stock, for the confirmation. */
const effectOf = (stage: QcStageKey, r: { press: boolean; fail: number | null; pass: number | null; action: string | null; bops: ReportBop[] }) => [
  r.press ? "The rejected parts wait for a decision again." : stage === "PDI" ? "The lot can't be dispatched until it passes again." : stage === "FINAL_QC" ? "The parts go back to assembly, waiting for Final QC." : "The lot waits for QC again and can't be used until it passes.",
  stage === "IQC" && (r.pass ?? 0) > 0 && (r.fail ?? 0) > 0 && r.action === "RETURN" && "The part that failed joins it again.",
  !r.press && (r.fail ?? 0) > 0 && r.action !== "RETURN" && "Parts that were scrapped or sent to regrind come back into stock.",
  r.bops.some((b) => b.lot) && "The BOPs taken out of them leave stock again.",
].filter(Boolean).join(" ");

/** One QC report, from the log or a stage in Traceability: what was checked, the values recorded, and where the failed part went. */
export async function ReportDetail({ stage, id, back, backLabel = "Back to the QC log", canReturn, canEdit }: { stage: QcStageKey; id: string; back: string; backLabel?: string; canReturn: boolean; canEdit: boolean }) {
  const r = (await qcReports(stage, { id }))[0];
  if (!r) return <DetailView back={back} backLabel={backLabel} title="Report not found"><p className="text-sm text-ink-2">There is no such report at this check.</p></DetailView>;
  const returns = stage === "IQC" ? await db.returnToVendor.findMany({ where: { lot: { lotNumber: { in: [r.lotNumber, ...(r.regrindLot ? [r.regrindLot] : [])] } } }, orderBy: { createdAt: "desc" } }) : [];
  const locked = canEdit && !r.edited ? await whyNotReopen({ stage, id: r.id, press: r.press }) : null;
  const tests: [string, React.ReactNode][] = ([["MFI", r.mfi, "g/10min"], ["Moisture", r.moisturePct, "%"], ["Density", r.density, "g/cm³"], ["Tensile", r.tensile, "MPa"]] as const)
    .map(([k, v, u]) => [k, v === null ? "Not recorded" : `${v} ${u}`]);
  return (
    <DetailView back={back} backLabel={backLabel} title={<>{STAGE_LABEL[stage]} report <Mono>{r.reportNumber ?? r.lotNumber}</Mono></>} subtitle={`${r.code} ${r.name}`}
      right={<Badge tone={r.edited ? "neutral" : r.decision === "REJECTED" ? "danger" : r.decision === "DEVIATED" || r.fail ? "warn" : "ok"}>{r.edited ? "Edited" : r.decision === "REJECTED" ? "Rejected" : r.decision === "DEVIATED" ? "Passed on deviation" : r.fail ? "Part failed" : "Passed"}</Badge>}>
      <Facts items={[
        ["Lot or booking", <Mono key="l">{r.lotNumber}</Mono>], ["Checked on", when(r.at)], ["Inspector", r.inspector],
        ["Passed", r.pass === null ? "Not recorded" : `${n(r.pass)} ${r.uom}`], ["Failed", r.fail === null ? "Not recorded" : `${n(r.fail)} ${r.uom}`],
        ...onDeviation(r),
        ...checklist(r),
        ["Failed went to", went(r) && `${went(r)}${r.regrindLot ? ` (${stage === "IQC" ? "" : "regrind "}lot ${r.regrindLot})` : ""}`], ["Remarks", r.remarks],
        ...takenOut(r),
        ...(stage === "IQC" ? [...(r.preset ? [] : tests), ["COA", <CoaRef key="coa" value={r.coaUrl} />] as [string, React.ReactNode]] : []),
      ]} />
      {r.checks.some((c) => c.value || c.photo) && (
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold">What was recorded</h3>
          <ul className="divide-y divide-line rounded-xl border border-line text-sm">
            {r.checks.map((c) => (
              <li key={c.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
                <span className="font-medium">{c.label}{c.want && <span className="font-normal text-ink-2"> · {c.want}</span>}</span>
                <span className="flex items-center gap-3">{c.photo && isFileRef(c.photo) && <a href={fileUrl(c.photo)} target="_blank" rel="noreferrer" className="font-semibold text-accent underline">Photo</a>}{c.value && <b className="font-semibold">{c.value}</b>}<Badge tone={c.ok ? "ok" : "danger"}>{c.ok ? "OK" : "Not OK"}</Badge></span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.edited && <p className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn-ink">This decision was taken back{r.edited.by ? ` by ${r.edited.by}` : ""} on {when(r.edited.at)}, to be made again. It no longer counts.</p>}
      {canEdit && !r.edited && (locked
        ? <p className="text-sm text-ink-3">{locked}</p>
        : <div><EditQc action={editQc} stage={stage} id={r.id} press={r.press} what={r.reportNumber ?? r.lotNumber} effect={effectOf(stage, r)} /></div>)}
      {returns.length > 0 && (
        <div className="space-y-1 text-sm">
          <h3 className="font-semibold">Returns to the supplier</h3>
          {returns.map((x) => <p key={x.id}>{n(Number(x.qty))} {r.uom} on <Mono>{x.rtvNumber}</Mono>: {canReturn ? <Link href={`/rtv/${x.id}/debit-note`} className="font-semibold text-accent underline">Debit note {x.debitNoteNumber}</Link> : <>debit note <Mono>{x.debitNoteNumber}</Mono></>}</p>)}
        </div>
      )}
    </DetailView>
  );
}
