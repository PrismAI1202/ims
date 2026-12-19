import Link from "next/link";
import { ScanField } from "@/components/scan-button";
import { Form } from "@/components/form";
import { db } from "@/server/db";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { issueCap, pickableLots } from "@/server/services/inventory";
import { sortForPicking } from "@/server/services/fifo";
import { openIssueSlips } from "@/server/services/stores";
import { roundToPacks, storeDef, storeOfCategory, storeOfLocation, STORES, type StoreKey } from "@/lib/stores";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { SearchBar } from "@/components/search-bar";
import { matches } from "@/lib/url";
import { CreateButton, CreatePanel, CreateProvider } from "@/components/new-panel";
import { Badge, Card, DataTable, Eyebrow, Mono, PageHeader, ScrollArea } from "@/components/ui";
import { StoresTabs } from "@/components/stores-tabs";
import { giveBack, issueSlip, raiseRequest } from "./actions";

export const instant = false;

const SLIPS_SHOWN = 25; // oldest first; the next ones show as these are issued

/** Keeps the store tab the form was posted from. */
function StoreField({ store }: { store?: string }) {
  return store ? <input type="hidden" name="store" value={store} /> : null;
}

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Material requests: one flow, three owners. Production raises an MR slip; the store issues it FIFO on an issue slip (whole sacks,
 * the lot's supplier and make shown, approved alternate grades only); what isn't used comes back against the slip. The page shows
 * only the steps the viewer's role takes part in. From a store's tab it shows that store's requests (RM, consumables, packaging).
 */
export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; q?: string; store?: string }> }) {
  const user = await requireView("requests");
  const { error, ok, q: rawQ, store: storeKey } = await searchParams;
  const q = rawQ?.trim() || undefined;
  const raise = can(user, "request.create"), issuer = can(user, "stock.issue"), returner = can(user, "material.return");
  const store = STORES.some((s) => s.key === storeKey && s.sections.includes("issue")) ? storeDef(storeKey) : null;
  const inStore = (category: string) => !store || store.categories.includes(category);

  const [items, machines, requests, openRequests, bins, slips] = await Promise.all([
    raise ? db.item.findMany({ where: { active: true, category: { notIn: ["FG", "RETURNABLE"] } }, orderBy: { code: "asc" } }) : [],
    db.machine.findMany({ select: { id: true, code: true }, orderBy: { code: "asc" } }),
    db.materialRequest.findMany({ orderBy: { createdAt: "desc" }, take: 150, include: { lines: { include: { item: true } } } }),
    issuer ? db.materialRequest.findMany({ where: { status: { in: ["OPEN", "PARTIAL"] } }, orderBy: { createdAt: "asc" }, include: { lines: { include: { item: true } } } }) : [],
    returner ? db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } }) : [],
    issuer || returner ? openIssueSlips() : [],
  ]);
  const machineCode = new Map(machines.map((m) => [m.id, m.code]));

  // Stores: the oldest open MR slips (a page of them) with, per line, the lots to pick from (oldest first) and who supplied them.
  // Lots are loaded once per item, however many lines ask for it.
  const openAll = issuer
    ? openRequests
        .map((r) => ({ request: r, lines: r.lines.filter((l) => Number(l.issuedQty) < Number(l.qty) && inStore(l.item.category)) }))
        .filter((r) => r.lines.length > 0)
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
  const subtitle = [raise && "raise", issuer && "issue", returner && "return"].filter(Boolean).join(" · ");
  const shownRequests = requests.filter((r) => r.lines.some((l) => inStore(l.item.category)));

  return (
    <CreateProvider>
      <div className="space-y-5">
        <PageHeader
          eyebrow={store ? `STORES · ${store.name.toUpperCase()}` : "STORES"} title="Material requests" subtitle={`${waiting} MR slip${waiting === 1 ? "" : "s"} to issue · your part: ${subtitle}`}
          right={<span className="flex gap-2">{raise && <CreateButton label="New requisition" />}{returner && <CreateButton label="Return a lot" id="return" />}</span>}
        >
          {canView(user, "stock") && <StoresTabs store={(store?.key ?? "rm") as StoreKey} section="issue" user={user} />}
        </PageHeader>
        <Flash error={error} ok={ok} />

        {raise && (
          <CreatePanel>
            <Card>
              <Form action={raiseRequest} className="grid gap-3 md:grid-cols-4">
                <label className="text-[13px] md:col-span-2">Item
                  <select name="itemId" required className={inputCls}>{items.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}</select>
                </label>
                <label className="text-[13px]">Qty<input name="qty" type="number" step="any" min="0" required className={inputCls} /></label>
                <label className="text-[13px]">Machine
                  <select name="machineId" className={inputCls}><option value="">—</option>{machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}</select>
                </label>
                <div className="md:col-span-4"><button className={`${btnCls} w-full md:w-auto`}>Raise request</button></div>
              </Form>
            </Card>
          </CreatePanel>
        )}

        {issuer && (
          <section className="space-y-3">
            <div>
              <Eyebrow>MR SLIPS TO ISSUE · {waiting}</Eyebrow>
              <p className="mt-1 text-sm text-ink-2">
                The oldest lot is picked first (FIFO). Choosing another lot, an approved alternate grade or another supplier&apos;s make, needs a reason.
                Sacks aren&apos;t split: the quantity rounds up to whole sacks and the rest comes back on the issue slip.
                {canView(user, "scan") && <> Out on the floor with no signal? <Link href="/scan/issue" className="font-semibold text-accent">Issue with the offline scanner</Link>.</>}
              </p>
            </div>
            {waiting > SLIPS_SHOWN && <p className="text-xs text-ink-3">Showing the {SLIPS_SHOWN} oldest of {waiting}. The next ones appear as these are issued.</p>}
            {waiting === 0 && <Card><p className="text-sm text-ink-3">No open material requests{store ? ` for the ${store.name.toLowerCase()}` : ""}.</p></Card>}
            <ScrollArea label="MR slips to issue">
              <div className="space-y-3">
                {toIssue.map(({ request, lines }) => (
                  <Form key={request.id} action={issueSlip}>
                    <StoreField store={store?.key} />
                    <Card className="space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span><Mono className="font-semibold">{request.requestNumber}</Mono>{request.machineId && <> · for <Mono>{machineCode.get(request.machineId)}</Mono></>}</span>
                        <span className="text-xs text-ink-3">raised {day(request.createdAt)} · {request.status === "PARTIAL" ? "part issued" : "waiting"}</span>
                      </div>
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

        {(issuer || returner) && (
          <section id="slips" className="scroll-mt-4 space-y-3">
            <div>
              <Eyebrow>ISSUE SLIPS · RETURNS TO CHECK · {storeSlips.length}</Eyebrow>
              <p className="mt-1 text-sm text-ink-2">Slips of the last 14 days with material still at the machines: issued, less what production booked as used, less what came back. Take back what is left at the end of the shift; it goes back to the same lot, so FIFO and traceability stay right.</p>
            </div>
            {returner && (
              <CreatePanel id="return">
                <Card className="space-y-3">
                  <Eyebrow>RETURN ANOTHER LOT</Eyebrow>
                  <Form action={giveBack} className="grid gap-3 md:grid-cols-5">
                    <StoreField store={store?.key} />
                    <ScanField upper label="Lot number" name="lot" required title="Scan the lot tag" hint="The tag on the bag or box you are returning." />
                    <label className="text-[13px]">Quantity<input name="qty" type="number" step="any" min="0" required className={inputCls} /></label>
                    <label className="text-[13px]">Bin<select name="bin" required className={inputCls}>{bins.map((b) => <option key={b.id} value={b.code}>{b.code}</option>)}</select></label>
                    <label className="text-[13px]">Note<input name="note" className={inputCls} /></label>
                    <div className="flex items-end"><button className={`${btnCls} w-full`}>Return</button></div>
                  </Form>
                </Card>
              </CreatePanel>
            )}
            {storeSlips.length === 0 && <Card><p className="text-sm text-ink-3">Nothing issued in the last 14 days is still out at a machine.</p></Card>}
            <ScrollArea size="md" label="Issue slips with material out">
              <div className="grid gap-2.5 md:grid-cols-2">
                {storeSlips.map((s) => (
                  <article key={s.slipNumber} className="space-y-2 rounded-[14px] bg-white p-3.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span><Mono className="font-semibold">{s.slipNumber}</Mono> <span className="text-ink-3">for {s.requestNumber}{s.machine ? ` · ${s.machine}` : ""}</span></span>
                      <span className="text-xs text-ink-3">{day(s.issuedAt)}</span>
                    </div>
                    {s.lines.map((l) => (
                      <div key={l.lotNumber} className="space-y-1.5 border-t border-line pt-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                          <span><Mono className="font-semibold">{l.lotNumber}</Mono> {l.itemCode}</span>
                          <span>issued <Mono>{n(l.issued)}</Mono> · <b className="text-warn-ink">{n(l.out)} {l.uom} out</b></span>
                        </div>
                        {returner && (
                          <Form action={giveBack} className="flex flex-wrap items-end gap-2">
                            <StoreField store={store?.key} /><input type="hidden" name="lot" value={l.lotNumber} />
                            <input type="hidden" name="note" value={`Back on ${s.slipNumber}`} />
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
          </section>
        )}

        <section className="space-y-2">
          <Eyebrow>REQUISITIONS (MR SLIPS)</Eyebrow>
          <SearchBar q={q} scan={{ title: "Scan an item or lot" }} placeholder="Search request no., item or status" keep={{ store: store?.key }} clearHref={back} />
          <DataTable scroll>
            <thead><tr><th>Request</th><th>Lines (issued / requested)</th><th>Status</th></tr></thead>
            <tbody>
              {shownRequests.filter((r) => matches(q, r.requestNumber, r.status, ...r.lines.flatMap((l) => [l.item.code, l.item.name]))).map((r) => (
                <tr key={r.id}>
                  <td className="font-semibold"><Mono>{r.requestNumber}</Mono></td>
                  <td><Mono className="text-xs">{r.lines.map((l) => `${l.item.code}: ${Number(l.issuedQty)}/${Number(l.qty)} ${l.item.uom}`).join(", ")}</Mono></td>
                  <td><Badge tone={r.status === "OPEN" ? "warn" : r.status === "PARTIAL" ? "info" : "ok"}>{r.status}</Badge></td>
                </tr>
              ))}
              {shownRequests.length === 0 && <tr><td className="text-ink-3" colSpan={3}>No requests yet.</td></tr>}
            </tbody>
          </DataTable>
        </section>
      </div>
    </CreateProvider>
  );
}
