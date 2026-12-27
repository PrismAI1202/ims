import { CrumbTail } from "@/components/breadcrumbs";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireView } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { mrSlips, returnsToCheck, slipToIssue } from "@/server/services/issue-desk";
import { Flash } from "@/components/flash";
import { Badge, headerBtnCls, Mono, PageHeader, ScrollArea } from "@/components/ui";
import { RailFrame } from "@/components/rail-frame";
import { DetailView } from "@/components/detail-view";
import { IssuePanel } from "@/components/issue-panel";
import { MrSlipTable, ReturnForm, ReturnsTable } from "@/components/issue-desk";
import { waited } from "@/lib/waited";
import { issueSlip, takeBack } from "./actions";

export const instant = false;

const n = (x: number) => (Math.round(x * 1000) / 1000).toLocaleString("en-IN");

/**
 * Issue desk: every MR slip from the shop floor, whichever stores its items come from, and what is still out on issue slips.
 * Production raises MR slips on Material requests (/requests), the store issues them FIFO (stock.issue) and checks returns back in (material.return).
 * The page shows the parts the viewer's permissions open.
 */
export default async function IssueDeskPage({ searchParams }: {
  searchParams: Promise<{ tab?: string; slip?: string; ret?: string; new?: string; error?: string; ok?: string }>;
}) {
  const user = await requireView("requests");
  const sp = await searchParams;
  const raise = can(user, "request.create"), issuer = can(user, "stock.issue"), returner = can(user, "material.return");
  // Production asks and gives back on its own screen, planned from the machine plan. Here it only opens a slip, to see how it stands.
  if (sp.new && raise) redirect("/requests");
  if (raise && !issuer && !sp.slip) redirect(sp.tab === "returns" ? "/requests?panel=return" : "/requests");
  const seeReturns = returner || issuer;
  const tab = sp.tab === "returns" && seeReturns ? "returns" : "slips";

  const [slips, returns] = await Promise.all([mrSlips(), seeReturns ? returnsToCheck() : []]);
  const open = slips.filter((s) => s.status !== "ISSUED");
  // Slips the store can act on now; the others wait for stock to be put away, so they aren't work.
  const now = open.filter((s) => s.supply !== "none"), stuck = open.length - now.length;
  const fresh = now.filter((s) => s.status === "OPEN");
  const oldest = Math.max(0, ...fresh.map((s) => s.waitedMin));
  const late = fresh.filter((s) => s.late).length;
  const subtitle = open.length === 0 ? "No MR slips waiting."
    : [
      fresh.length ? `${fresh.length} MR slip${fresh.length === 1 ? "" : "s"} to issue${late ? `, ${late} waiting over 30 min` : ""}. Oldest ${waited(oldest)}.` : "No new MR slips.",
      now.length > fresh.length && `${now.length - fresh.length} partly issued, with stock for the rest.`,
      stuck && `${stuck} more wait${stuck === 1 ? "s" : ""} for stock.`,
    ].filter(Boolean).join(" ");

  // A slip, a return or a new MR slip takes the list's place (opened from the address, so it survives a reload).
  const slipRow = sp.slip ? slips.find((s) => s.id === sp.slip) : undefined;
  const toIssue = sp.slip && issuer ? await slipToIssue(sp.slip) : null;
  const retRow = sp.ret && returner ? returns.find((r) => r.key === sp.ret) : undefined;

  const rail = seeReturns ? [
    { key: "slips", label: "MR slips", title: "MR slips", href: "/issue-desk", count: now.length, badge: issuer ? fresh.length : 0, note: fresh.length ? `${fresh.length} to issue${late ? `, ${late} late` : ""}` : "None new", urgent: issuer && fresh.length > 0 },
    { key: "returns", label: "Returns", title: "Returns", href: "/issue-desk?tab=returns", count: returns.length, note: returns.length ? "To take back" : "Nothing to take back" },
  ] : [];

  return (
    <RailFrame name="Issue desk" items={rail} open={tab}>
      {(toIssue ?? slipRow) && <CrumbTail items={[{ label: "MR slips", href: "/issue-desk" }, { label: (toIssue ?? slipRow)!.number }]} />}
      {retRow && <CrumbTail items={[{ label: "Returns", href: "/issue-desk?tab=returns" }, { label: `Return ${retRow.itemCode}` }]} />}
      <PageHeader title={!seeReturns ? "Issue desk" : tab === "slips" ? "MR slips" : "Returns"} subtitle={tab === "slips" ? subtitle : "Material given beyond what the job needs. Check it back in."}
        right={raise ? <Link href="/requests" className={headerBtnCls}>Ask for material</Link> : undefined} />
      <Flash error={sp.error} ok={sp.ok} />


      {sp.slip ? (
        <DetailView back="/issue-desk" backLabel="Back to MR slips"
          title={<>{toIssue ? "Issue against " : ""}<span className="font-mono">{toIssue?.number ?? slipRow?.number ?? "MR slip"}</span></>}
          subtitle={slipRow ? `${slipRow.job ?? "No job planned"}${slipRow.machine ? ` · Machine ${slipRow.machine}` : ""} · ${slipRow.lines.length} item${slipRow.lines.length === 1 ? "" : "s"} · raised ${waited(slipRow.waitedMin)} ago` : undefined}>
          {toIssue && toIssue.lines.length > 0 ? (
            <IssuePanel slip={toIssue} action={issueSlip} />
          ) : slipRow ? (
            <div className="space-y-2">
              <p className="text-sm text-ink-2">{slipRow.status === "ISSUED" ? `Issued on ${slipRow.slips.join(", ") || "an issue slip"}.` : issuer ? "Nothing left to issue on this slip." : "The store issues this slip."}</p>
              <ul className="divide-y divide-line text-sm">
                {slipRow.lines.map((l) => (
                  <li key={l.code} className="flex items-center justify-between gap-3 py-2">
                    <span><b>{l.code}</b> <span className="text-ink-3">{l.name}</span></span>
                    <span className="font-mono">{n(l.issued)} / {n(l.qty)} {l.uom}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : <p className="text-sm text-ink-3">This MR slip isn&apos;t open any more.</p>}
        </DetailView>
      ) : sp.ret && seeReturns ? (
        <DetailView back="/issue-desk?tab=returns" backLabel="Back to returns" accent
          title={<>{retRow ? `Return ${retRow.itemCode} · ` : "Return"}{retRow && <span className="font-mono">{retRow.slipNumber}</span>}</>}
          subtitle={retRow ? `Lot ${retRow.lotNumber}. Enter what actually came back and confirm the bin.` : undefined}>
          {retRow && returner ? <ReturnForm row={retRow} action={takeBack} />
            : <p className="text-sm text-ink-3">{retRow ? "Production returns material; the store checks it back in." : "Nothing is out on that slip any more."}</p>}
        </DetailView>
      ) : (
        <ScrollArea label={tab === "slips" ? "MR slips" : "Returns to check"}>
          {tab === "slips" ? <MrSlipTable rows={slips} canIssue={issuer} /> : <ReturnsTable rows={returns} canTake={returner} />}
        </ScrollArea>
      )}

      {tab === "slips" && !sp.slip && open.length > 0 && !issuer && (
        <p className="text-sm text-ink-3">The store issues these in order. <Badge tone="info">To issue</Badge> slips are waiting; <Mono>IS-</Mono> numbers are the issue slips they went out on.</p>
      )}
    </RailFrame>
  );
}
