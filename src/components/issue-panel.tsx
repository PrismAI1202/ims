"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import type { FormAction } from "@/lib/action-result";
import type { IssueLineView, IssueSlipView, LotChoice } from "@/server/services/issue-desk";
import { storeByKind } from "@/lib/stores";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Badge, Card, Mono } from "@/components/ui";
import { TypeTag } from "@/components/mrp-table";
import { cn } from "@/components/ui/cn";
import { ScanButton } from "@/components/scan-button";
import { codeOf } from "@/lib/scan-parse";
import { bagsFor } from "@/lib/bag-picks";

// Issuing one MR slip: per item, the lots to pick from (one lot in one bin a row; its bags are counted, not listed), each with its supplier and make. The oldest lots are ticked (FIFO); alternate
// grades and regrind never are. Leaving FIFO, or going over the request, asks for a reason that is logged on the issue slip.

const n = (x: number) => (Math.round(x * 1000) / 1000).toLocaleString("en-IN");
const keyOf = (line: IssueLineView, c: LotChoice) => `${line.id}|${c.lotNumber}|${c.bin}`;

export const FIFO_REASONS = ["Oldest lot not reachable in bin", "Use up open sack / regrind first", "Customer asked for this make", "Other…"];
export const VARIANCE_REASONS = ["Planner approved change", "Machine trial / setting", "Use up open sack", "Other…"];

const TAG: Record<LotChoice["kind"], { label: string; tone: "info" | "neutral" | "warn" | "danger" }> = {
  fifo: { label: "FIFO", tone: "info" }, alt: { label: "Alternate", tone: "neutral" }, regrind: { label: "Regrind", tone: "warn" }, blocked: { label: "Not approved", tone: "danger" },
};

/** What a line should issue: the request rounded up to whole packs (sacks aren't opened at the store). */
function targetOf(line: IssueLineView, sack: number | null) {
  return sack && sack > 0 ? Math.ceil(line.remaining / sack - 1e-9) * sack : line.remaining;
}

/** The FIFO lots, oldest first, enough to cover the target: what is ticked until the user changes it. */
function defaultPicks(line: IssueLineView, target: number): string[] {
  const out: string[] = [];
  let left = target;
  for (const c of line.lots) {
    if (c.kind !== "fifo" || left <= 1e-9) continue;
    out.push(keyOf(line, c)); left -= c.available;
  }
  return out;
}

/** The most stand-ins that may go out on a line with `total` issued now; what went out before counts. */
const standInMax = (line: IssueLineView, total: number) => (line.standIn ? Math.max(0, Math.floor((line.standIn.share * (line.standIn.had + total) - line.standIn.hadGrade) * 1000 + 1e-6) / 1000) : Infinity);

/** Spreads the target over the ticked lots: typed quantities first, regrind up to its BOM share, then the rest oldest first. */
function allocate(line: IssueLineView, chosen: string[], typed: Record<string, string>, target: number) {
  const alloc: Record<string, number> = {};
  let left = target;
  const on = line.lots.filter((c) => chosen.includes(keyOf(line, c)));
  // A typed quantity can't be more than the lot holds in that bin.
  for (const c of on) { const k = keyOf(line, c); if (typed[k] !== undefined && typed[k] !== "") { alloc[k] = Math.min(c.available, Math.max(0, Number(typed[k]) || 0)); left -= alloc[k]; } }
  const regCap = line.regrind ? line.regrind.share * target : 0;
  let reg = on.filter((c) => c.kind === "regrind").reduce((a, c) => a + (alloc[keyOf(line, c)] ?? 0), 0);
  for (const c of on.filter((x) => x.kind === "regrind")) {
    const k = keyOf(line, c); if (alloc[k] !== undefined) continue;
    const a = Math.max(0, Math.min(c.available, regCap - reg, left)); alloc[k] = a; left -= a; reg += a;
  }
  let alt = on.filter((c) => c.kind === "alt").reduce((a, c) => a + (alloc[keyOf(line, c)] ?? 0), 0);
  const altCap = standInMax(line, target);
  for (const c of on.filter((x) => x.kind !== "regrind")) {
    const k = keyOf(line, c); if (alloc[k] !== undefined) continue;
    const a = Math.max(0, Math.min(c.available, left, c.kind === "alt" ? altCap - alt : Infinity)); alloc[k] = a; left -= a; if (c.kind === "alt") alt += a;
  }
  return alloc;
}

/** " · 3 bags": the bags Count & label made, else the stock in the item's pack size (about). */
function bagCount(c: LotChoice, sack: number | null) {
  if (c.bags.length) return ` · ${c.bags.length} bag${c.bags.length === 1 ? "" : "s"}`;
  const est = bagsFor([], c.available, sack);
  return est && est.count > 0 ? ` · about ${est.count} bag${est.count === 1 ? "" : "s"}` : "";
}

export function IssuePanel({ slip, action }: { slip: IssueSlipView; action: FormAction }) {
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [bagTags, setBagTags] = useState<Record<string, string[]>>({});

  const views = slip.lines.map((line) => {
    const sack = line.packSize || null;
    const target = targetOf(line, sack);
    const def = defaultPicks(line, target);
    const chosen = picks[line.id] ?? def;
    const alloc = allocate(line, chosen, typed, target);
    const got = Object.values(alloc).reduce((a, b) => a + b, 0);
    const reg = line.lots.filter((c) => c.kind === "regrind").reduce((a, c) => a + (alloc[keyOf(line, c)] ?? 0), 0);
    // FIFO is left when the ticked lots of the material aren't its oldest ones (alternates and other makes count as leaving it).
    const fifoOrder = line.lots.filter((c) => c.kind === "fifo" || c.kind === "alt").map((c) => keyOf(line, c));
    const mine = chosen.filter((k) => fifoOrder.includes(k) && (alloc[k] ?? 0) > 0);
    const deviating = mine.some((k, i) => fifoOrder[i] !== k) || chosen.some((k) => line.lots.find((c) => keyOf(line, c) === k)?.kind === "alt");
    const over = got > target + 1e-9;
    const regOver = line.regrind ? reg > line.regrind.share * got + 1e-9 : false;
    const alt = line.lots.filter((c) => c.kind === "alt").reduce((a, c) => a + (alloc[keyOf(line, c)] ?? 0), 0), altOver = alt > standInMax(line, got) + 1e-6;
    // What the store can give at most: every lot that may go out, regrind only up to its share of the blend.
    const of = (kind: LotChoice["kind"]) => line.lots.filter((c) => c.kind === kind).reduce((a, c) => a + c.available, 0), own = of("fifo") + Math.min(of("alt"), standInMax(line, line.remaining));
    const regrind = line.regrind ? Math.min(line.lots.filter((c) => c.kind === "regrind").reduce((a, c) => a + c.available, 0), line.regrind.share * line.remaining) : 0;
    const lack = Math.max(Math.round((line.remaining - own - regrind) * 1000) / 1000, 0), have = Math.round((line.remaining - lack) * 1000) / 1000;
    const status = lack > 0 ? { t: have > 0 ? `Not enough: short ${n(lack)} ${line.uom}` : "None in store", tone: "danger" as const } : got <= 0 ? { t: "Pick a lot", tone: "warn" as const } : got < line.remaining - 1e-9 ? { t: `Short ${n(line.remaining - got)} ${line.uom}`, tone: "danger" as const }
      : over ? { t: "Off BOM", tone: "warn" as const } : { t: "Ready", tone: "ok" as const };
    return { line, sack, target, chosen, alloc, got, reg, deviating, over, regOver, alt, altOver, status, lack, have };
  });
  const ready = views.filter((v) => v.got >= v.line.remaining - 1e-9).length;
  const anything = views.some((v) => v.got > 0);
  const offBom = views.filter((v) => v.over).length;
  const blocked = views.some((v) => v.regOver || v.altOver);
  const lacking = views.filter((v) => v.lack > 0), nothing = views.every((v) => v.have <= 0);

  const toggle = (v: (typeof views)[number], k: string) => setPicks((p) => ({ ...p, [v.line.id]: v.chosen.includes(k) ? v.chosen.filter((x) => x !== k) : [...v.chosen, k] }));
  const reason = (id: string, kind: "fifo" | "variance", label: string, options: string[]) => {
    const key = `${kind}_${id}`, value = reasons[key] ?? options[0];
    return (
      <div className="flex flex-wrap items-end gap-2 rounded-[10px] bg-warn-bg px-3 py-2 text-warn-ink">
        <label className="min-w-56 flex-1 text-[13px] font-semibold">{label}
          <select name={key} value={value} onChange={(e) => setReasons((r) => ({ ...r, [key]: e.target.value }))} className={`${inputCls} bg-surface font-normal`}>
            {options.map((o) => <option key={o}>{o}</option>)}
          </select>
        </label>
        {value === "Other…" && <label className="min-w-56 flex-1 text-[13px] font-semibold">Say why<input name={`${kind}Note_${id}`} required minLength={3} maxLength={200} className={`${inputCls} bg-surface font-normal`} /></label>}
      </div>
    );
  };

  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="requestId" value={slip.id} />
      <p className="text-sm text-ink-2">
        The oldest lots are ticked. Each lot shows its supplier and make, which print on the slip. Scanning bags is optional: scanned bags go out first and their numbers print on the slip. Alternate grades and regrind are never picked for you.
        <span className="ml-1 font-semibold text-ink">{ready} of {slip.lines.length} items ready.</span>
      </p>
      {lacking.length > 0 && (
        <div role="status" className="space-y-1.5 rounded-xl border border-danger-ink bg-danger-bg px-4 py-3 text-sm text-danger-ink">
          <p className="font-semibold">{nothing ? "Nothing on this slip is in store." : `Not enough stock for ${lacking.length} of ${slip.lines.length} item${slip.lines.length === 1 ? "" : "s"}.`}</p>
          <ul className="space-y-0.5">
            {lacking.map((v) => <li key={v.line.id}><b>{v.line.code}</b>: needs {n(v.line.remaining)} {v.line.uom}, {v.have > 0 ? `only ${n(v.have)} can go out. Short by ${n(v.lack)}.` : "none in store."}</li>)}
          </ul>
          <p>{nothing ? "It can be issued once stock is put away." : `Issue what is there now. The rest stays open on ${slip.number}.`}</p>
        </div>
      )}
      {views.map((v, i) => (
        <Card key={v.line.id} className={cn("space-y-3", v.lack > 0 && "border-danger-ink!")}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="font-mono text-xs text-ink-3">{String(i + 1).padStart(2, "0")}</span>
              <TypeTag category={v.line.category} />
              <span className="min-w-0">
                <span className="block font-semibold">{v.line.code} <span className="font-normal text-ink-3">{v.line.name}</span></span>
                <span className="block text-xs text-ink-3">{storeByKind(v.line.store).name}{v.line.issued > 0 ? ` · ${n(v.line.issued)} ${v.line.uom} already issued` : ""}{v.sack && v.target > v.line.remaining + 1e-9 ? ` · goes out in full packs of ${n(v.sack)} ${v.line.uom}` : ""}</span>
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-ink-3">Need <span className="font-semibold tabular-nums text-ink">{n(v.line.remaining)} {v.line.uom}</span></span>
              <Badge tone={v.status.tone}>{v.status.t}</Badge>
            </span>
          </div>
          {v.line.lots.length === 0 && <p className="text-sm text-danger-ink">No {v.line.code} in any bin that can go out.</p>}
          <ul className="space-y-1.5">
            {v.line.lots.map((c, j) => {
              const k = keyOf(v.line, c), on = v.chosen.includes(k), disabled = c.kind === "blocked";
              const oldest = c.kind === "fifo" && v.line.lots.findIndex((x) => x.kind === "fifo") === j;
              return (
                <li key={k} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[10px] border px-2.5 py-1.5", on ? "border-primary bg-primary-soft" : "border-line bg-surface", disabled && "opacity-60")}>
                  <button type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={() => toggle(v, k)} aria-label={`Issue from ${c.lotNumber} in ${c.bin}`}
                    className="flex size-10 flex-none items-center justify-center disabled:cursor-not-allowed">
                    <span className={cn("flex size-[22px] items-center justify-center rounded-md border-2", on ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface")}>{on && <Check size={16} strokeWidth={3} aria-hidden />}</span>
                  </button>
                  <span className="min-w-0 flex-1 basis-56 text-sm">
                    <span className="font-semibold">{c.supplier}</span>{c.make && <span className="text-ink-3"> · make {c.make}</span>}
                    <span className="block text-xs text-ink-3"><Mono>{c.lotNumber}</Mono> · {c.bin} · {c.note}</span>
                    <span className="block text-xs font-semibold text-ink-2">Available {n(c.available)} {v.line.uom}{bagCount(c, v.sack)}</span>
                  </span>
                  <Badge tone={oldest ? "info" : TAG[c.kind].tone}>{oldest ? "Oldest" : TAG[c.kind].label}</Badge>
                  {on ? (
                    <>
                      <input type="hidden" name="pick" value={k} />
                      <label className="flex items-center gap-1.5 text-xs text-ink-3">Issue
                        <input name={`q_${k}`} type="number" min="0" step="any" value={typed[k] !== undefined && Number(typed[k]) > c.available ? String(c.available) : typed[k] ?? String(Math.round((v.alloc[k] ?? 0) * 1000) / 1000)} onChange={(e) => setTyped((t) => ({ ...t, [k]: e.target.value }))}
                          max={c.available} aria-label={`Quantity from ${c.lotNumber}`} aria-invalid={(v.alloc[k] ?? 0) > c.available + 1e-9 || undefined} className={`${inputCls} mt-0! w-28! text-right tabular-nums`} /><span className="w-8">{v.line.uom}</span>
                      </label>
                    </>
                  ) : <span className="w-40 text-right text-xs text-ink-3">—</span>}
                  {on && (() => {
                    const give = bagsFor(c.bags, v.alloc[k] ?? 0, v.sack);
                    const tags = bagTags[k] ?? [];
                    const add = (raw: string) => {
                      const code = codeOf(raw).trim();
                      if (!code) return;
                      if (c.bags.length && !c.bags.some((b) => b.lotNumber.toUpperCase() === code.toUpperCase())) return `✗ ${code} isn't a bag of ${c.lotNumber} in ${c.bin}`;
                      if (tags.some((t) => t.toUpperCase() === code.toUpperCase())) return `${code} is already scanned`;
                      setBagTags((b) => ({ ...b, [k]: [...(b[k] ?? []), code] }));
                      return `✓ ${code}`;
                    };
                    return (
                      <div className="flex w-full flex-wrap items-center gap-2 pl-[52px] text-xs">
                        {give && give.count > 0 && <span className="font-semibold text-ink-2">= {give.count} bag{give.count === 1 ? "" : "s"}{give.opened ? " (last one opened)" : ""}</span>}
                        <input type="hidden" name={`bags_${k}`} value={tags.join("\n")} />
                        {tags.map((t) => (
                          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 font-mono ring-1 ring-line">{t}
                            <button type="button" aria-label={`Remove bag ${t}`} onClick={() => setBagTags((b) => ({ ...b, [k]: tags.filter((x) => x !== t) }))}><X size={12} aria-hidden /></button>
                          </span>
                        ))}
                        <ScanButton size="sm" continuous onScan={add} label={tags.length ? "Scan more bags" : "Scan bags (optional)"} title={`Bags of ${c.lotNumber}`}
                          hint={c.bags.length ? "Scan the label on each bag that goes out, or type its number. Scanned bags go out first and print on the slip." : "Type the bag numbers if the bags carry any. They print on the slip."} />
                        {tags.length > 0 && give && tags.length !== give.count && <span className="text-warn-ink">{tags.length} scanned of {give.count}</span>}
                      </div>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
          {v.line.regrindInBom && !v.line.regrindInBom.ok && (
            <p className="rounded-[10px] bg-danger-bg px-3 py-2 text-sm font-semibold text-danger-ink">The {v.line.regrindInBom.bomFor} BOM doesn&apos;t take {v.line.code}, so none can be issued for this job.</p>
          )}
          {v.line.standIn && v.line.lots.some((c) => c.kind === "alt") && (
            <div className={cn("rounded-[10px] px-3 py-2 text-sm", v.altOver ? "bg-danger-bg text-danger-ink" : "bg-warn-bg text-warn-ink")}>
              <p><b>Alternates: at most {n(standInMax(v.line, Math.max(v.got, v.target)))} {v.line.uom}</b> here. The {v.line.standIn.bomFor} BOM allows {n(v.line.standIn.share * 100)}% of {v.line.code}.</p>
              {v.altOver && <p className="text-xs">{n(v.alt)} {v.line.uom} ticked. Lower it, or issue more of {v.line.code} itself.</p>}
            </div>
          )}
          {v.line.regrind && (() => {
            const max = Math.floor(v.line.regrind.share * Math.max(v.got, v.target) * 1000) / 1000;
            return (
              <div className={cn("rounded-[10px] px-3 py-2 text-sm", v.regOver ? "bg-danger-bg text-danger-ink" : "bg-warn-bg text-warn-ink")}>
                <p><b>Regrind: at most {n(max)} {v.line.uom}</b> of the {n(Math.max(v.got, v.target))} {v.line.uom}. The {v.line.regrind.bomFor} BOM allows {Math.round(v.line.regrind.share * 100)}% of the blend.</p>
                {v.reg > 0 && <p className="text-xs">{n(v.reg)} {v.line.uom} ticked ({v.got > 0 ? Math.round((v.reg / v.got) * 100) : 0}%){v.regOver ? `. Lower it by ${n(v.reg - v.line.regrind.share * v.got)} ${v.line.uom} to follow the BOM.` : "."}</p>}
              </div>
            );
          })()}
          {v.deviating && reason(v.line.id, "fifo", "Reason for skipping FIFO (logged)", FIFO_REASONS)}
          {v.over && <><p className="text-xs font-semibold text-warn-ink">Over the request by {n(v.got - v.target)} {v.line.uom}.</p>{reason(v.line.id, "variance", "Reason for issuing off the BOM (logged)", VARIANCE_REASONS)}</>}
        </Card>
      ))}

      <Card className="space-y-2">
        <h3 className="text-sm font-semibold">Issue slip preview</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-ink-3"><th className="py-1 pr-3 font-semibold">Item</th><th className="pr-3 font-semibold">Supplier · make</th><th className="pr-3 font-semibold">Lot · bin</th><th className="text-right font-semibold">Qty</th></tr></thead>
            <tbody>
              {views.flatMap((v) => v.line.lots.filter((c) => (v.alloc[keyOf(v.line, c)] ?? 0) > 0 && v.chosen.includes(keyOf(v.line, c))).map((c) => (
                <tr key={keyOf(v.line, c)} className="border-t border-line">
                  <td className="py-1.5 pr-3 font-semibold">{v.line.code}</td>
                  <td className="pr-3">{c.supplier}{c.make ? ` · ${c.make}` : ""}</td>
                  <td className="pr-3"><Mono>{c.lotNumber}</Mono> · {c.bin}{(bagTags[keyOf(v.line, c)] ?? []).length > 0 && <span className="block text-xs text-ink-3">Bags {(bagTags[keyOf(v.line, c)] ?? []).join(", ")}</span>}</td>
                  <td className={cn("text-right font-mono", v.over && "font-semibold text-warn-ink")}>{n(v.alloc[keyOf(v.line, c)])} {v.line.uom}</td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
        <p className={cn("text-xs", offBom ? "font-semibold text-warn-ink" : "text-ink-3")}>
          {blocked ? "Regrind or alternates are over the BOM's share on a line; untick some or lower the quantity."
            : offBom ? `${offBom} item${offBom === 1 ? "" : "s"} off the BOM; the reason is logged on the slip.`
            : ready === slip.lines.length ? "Supplier, make and lot are printed on the slip for traceability."
            : `${slip.lines.length - ready} item${slip.lines.length - ready === 1 ? "" : "s"} not fully covered; the balance stays open on ${slip.number}.`}
        </p>
      </Card>

      <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface p-4 md:-bottom-6 md:-mx-6 md:-mb-6 md:px-6">
        <span className="mr-auto text-sm">{ready} of {slip.lines.length} items ready</span>
        <button className={btnCls} disabled={!anything || blocked}>
          {offBom ? "Generate with BOM variance" : ready === slip.lines.length ? "Generate issue slip" : nothing ? "Nothing in store to issue" : "Issue part of it"}
        </button>
      </div>
    </Form>
  );
}
