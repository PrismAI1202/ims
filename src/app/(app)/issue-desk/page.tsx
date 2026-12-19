import Link from "next/link";
import { db } from "@/server/db";
import { requireView } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { mrSlips, returnsToCheck, slipToIssue } from "@/server/services/issue-desk";
import { storeOfCategory } from "@/lib/stores";
import { Flash } from "@/components/flash";
import { Badge, headerBtnCls, Mono, PageHeader, ScrollArea, ViewTabs } from "@/components/ui";
import { DetailView } from "@/components/detail-view";
import { IssuePanel } from "@/components/issue-panel";
import { MrSlipTable, RaiseRequestForm, ReturnForm, ReturnsTable } from "@/components/issue-desk";
import { waited } from "@/lib/waited";
import { issueSlip, raiseRequest, takeBack } from "./actions";

export const instant = false;

const n = (x: number) => (Math.round(x * 1000) / 1000).toLocaleString("en-IN");

/**
 * Issue desk: every MR slip from the shop floor, whichever stores its items come from, and what is still out on issue slips.
 * Production raises MR slips (request.create), the store issues them FIFO (stock.issue) and checks returns back in (material.return).
 * The page shows the parts the viewer's permissions open.
 */
export default async function IssueDeskPage({ searchParams }: {
  searchParams: Promise<{ tab?: string; slip?: string; ret?: string; new?: string; error?: string; ok?: string }>;
}) {
  const user = await requireView("requests");
  const sp = await searchParams;
  const raise = can(user, "request.create"), issuer = can(user, "stock.issue"), returner = can(user, "material.return");
  const seeReturns = returner || issuer;
  const tab = sp.tab === "returns" && seeReturns ? "returns" : "slips";

  const [slips, returns] = await Promise.all([mrSlips(), seeReturns ? returnsToCheck() : []]);
  const open = slips.filter((s) => s.status !== "ISSUED");
  const oldest = open[0];
  const late = open.filter((s) => s.late).length;
  const subtitle = open.length === 0 ? "No MR slips waiting."
    : `${open.length} MR slip${open.length === 1 ? "" : "s"} to issue${late ? `, ${late} waiting over 30 min` : ""}. Oldest ${waited(oldest.waitedMin)}.`;

  // A slip, a return or a new MR slip takes the list's place (opened from the address, so it survives a reload).
  const slipRow = sp.slip ? slips.find((s) => s.id === sp.slip) : undefined;
  const toIssue = sp.slip && issuer ? await slipToIssue(sp.slip) : null;
  const retRow = sp.ret && returner ? returns.find((r) => r.key === sp.ret) : undefined;
  const [items, machines] = sp.new && raise
    ? await Promise.all([
        db.item.findMany({ where: { active: true, category: { notIn: ["FG", "RETURNABLE"] } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, uom: true, category: true } }),
        db.machine.findMany({ where: { active: true }, select: { id: true, code: true }, orderBy: { code: "asc" } }),
      ])
    : [[], []];
  const back = tab === "returns" ? "/issue-desk?tab=returns" : "/issue-desk";

  return (
    <div className="space-y-4">
      <PageHeader title="Issue desk" subtitle={subtitle}
        right={raise && !sp.new ? <Link href={tab === "returns" ? "/issue-desk?tab=returns&new=1" : "/issue-desk?new=1"} scroll={false} className={headerBtnCls}>New MR slip</Link> : undefined} />
      <Flash error={sp.error} ok={sp.ok} />

      {seeReturns && (
        <ViewTabs label="Issue desk views" tabs={[
          { href: "/issue-desk", label: "MR slips", n: open.length, active: tab === "slips" },
          { href: "/issue-desk?tab=returns", label: "Returns", n: returns.length, active: tab === "returns" },
        ]} />
      )}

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
      ) : sp.new && raise ? (
        <DetailView back={back} backLabel={tab === "returns" ? "Back to returns" : "Back to MR slips"} title="New MR slip"
          subtitle="The store issues it from whichever stores hold the items.">
          <RaiseRequestForm action={raiseRequest} machines={machines}
            items={items.map((i) => ({ id: i.id, code: i.code, name: i.name, uom: i.uom, store: storeOfCategory(i.category) }))} />
        </DetailView>
      ) : (
        <ScrollArea label={tab === "slips" ? "MR slips" : "Returns to check"}>
          {tab === "slips" ? <MrSlipTable rows={slips} canIssue={issuer} /> : <ReturnsTable rows={returns} canTake={returner} />}
        </ScrollArea>
      )}

      {tab === "slips" && !sp.slip && !sp.new && open.length > 0 && !issuer && (
        <p className="text-sm text-ink-3">The store issues these in order. <Badge tone="info">To issue</Badge> slips are waiting; <Mono>IS-</Mono> numbers are the issue slips they went out on.</p>
      )}
    </div>
  );
}
