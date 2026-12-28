import { ExplainField } from "@/components/info-tip";
import Link from "next/link";
import { Mail, MapPin, Phone, UserRound } from "lucide-react";
import { Form } from "@/components/form";
import { btnCls, btnDangerCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Card, Chips, SectionTitle } from "@/components/ui";
import { PERIODS } from "@/lib/partner-stats";
import type { Contact } from "@/server/services/partners";
import { addPartner, reactivatePartner, removePartner, savePartner } from "@/app/(app)/partners/actions";

/** 7, 30 or 90 days, or any number typed in. `params` is the rest of the address. */
export function PeriodFilter({ days, params }: { days: number; params: Record<string, string | undefined> }) {
  const keep = Object.entries(params).filter((e): e is [string, string] => !!e[1]);
  const href = (d: number) => `/partners?${new URLSearchParams([...keep, ["days", String(d)]])}`;
  const preset = (PERIODS as readonly number[]).includes(days);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Chips chips={PERIODS.map((d) => ({ href: href(d), label: `${d} days`, active: d === days }))} />
      <form method="get" action="/partners" className="flex items-center gap-1.5 text-sm">
        {keep.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label className="flex items-center gap-1.5 text-ink-3">or last
          <input key={days} name="days" type="number" min={1} max={730} required defaultValue={preset ? "" : days} placeholder="45" className={`min-h-9 w-18 rounded-lg border bg-surface px-2 text-base text-ink md:text-sm ${preset ? "border-border-strong" : "border-primary"}`} /> days</label>
        <button className="min-h-9 cursor-pointer rounded-lg border border-border-strong bg-surface px-3 font-semibold">Show</button>
      </form>
    </div>
  );
}

const Line = ({ icon: Icon, label, children }: { icon: typeof Phone; label: string; children: React.ReactNode }) => (
  <div className="flex min-w-0 gap-2.5"><dt className="flex-none"><Icon size={18} aria-hidden className="mt-0.5 text-ink-3" /><span className="sr-only">{label}</span></dt><dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd></div>
);

export function ContactCard({ c, extra, editHref }: { c: Contact; extra: [string, React.ReactNode][]; editHref?: string }) {
  const missing = (what: string) => (editHref ? <Link href={editHref} scroll={false} className="font-semibold text-primary-ink">Add {what}</Link> : <span className="text-ink-3">No {what} yet</span>);
  return (
    <Card>
      <h2 className="sr-only">Contact and details</h2>
      <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
        <Line icon={UserRound} label="Contact person">{c.contactName ?? missing("contact person")}</Line>
        <Line icon={Phone} label="Phone">{c.phone ? <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="font-semibold text-primary-ink">{c.phone}</a> : missing("phone")}</Line>
        <Line icon={Mail} label="Email">{c.email ? <a href={`mailto:${c.email}`} className="font-semibold text-primary-ink">{c.email}</a> : missing("email")}</Line>
        <Line icon={MapPin} label="Address">{c.address ?? missing("address")}</Line>
      </dl>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-1.5 border-t border-line pt-3 text-sm">
        {([["GSTIN", c.gstin ? <span key="g" className="font-mono">{c.gstin}</span> : editHref ? <Link key="g" href={editHref} scroll={false} className="font-semibold text-primary-ink">Add GSTIN</Link> : "Not added"], ...extra] as [string, React.ReactNode][]).map(([k, v]) => <div key={k} className="flex gap-1.5"><dt className="text-ink-3">{k}</dt><dd className="font-medium">{v}</dd></div>)}
      </dl>
    </Card>
  );
}

export interface PartnerValues extends Partial<Contact> { id?: string; code?: string; name?: string; active?: boolean; leadTimeDays?: number; segment?: string; labelFormat?: string; pdirRequired?: boolean }

/** Adding a partner, or editing one: the same fields, in a side panel. */
export function PartnerForm({ kind, v, back }: { kind: "supplier" | "customer"; v?: PartnerValues; back: string }) {
  const f = "text-sm";
  return (
    <>
      <Form action={v ? savePartner : addPartner} className="space-y-4">
        <input type="hidden" name="kind" value={kind} /><input type="hidden" name="back" value={back} />
        {v && <><input type="hidden" name="id" value={v.id} /><input type="hidden" name="code" value={v.code} /></>}
        <Card className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><SectionTitle>{kind === "supplier" ? "Supplier" : "Customer"}</SectionTitle></div>
          {v ? <p className="text-sm">Code<b className="mt-1 flex min-h-12 items-center font-mono md:min-h-10">{v.code}</b></p> : <label className={f}>Code<input name="code" required maxLength={30} className={inputCls} /></label>}
          <label className={f}>Name<input name="name" required defaultValue={v?.name} className={inputCls} /></label>
          {kind === "supplier" ? (
            <ExplainField word="Agreed delivery time (days)"><label className={f}>Agreed delivery time (days)<input name="leadTimeDays" type="number" min="0" max="365" required defaultValue={v?.leadTimeDays ?? 7} className={inputCls} /></label></ExplainField>
          ) : (
            <>
              <ExplainField word="Segment"><label className={f}>Segment<select name="segment" defaultValue={v?.segment ?? "AUTOMOTIVE"} className={inputCls}><option value="AUTOMOTIVE">Automotive</option><option value="NON_AUTOMOTIVE">Non-automotive</option></select></label></ExplainField>
              <ExplainField word="Box label"><label className={f}>Box label<select name="labelFormat" defaultValue={v?.labelFormat ?? "OEM"} className={inputCls}><option value="OEM">OEM QR label</option><option value="GENERIC">Our own label</option></select></label></ExplainField>
              <ExplainField word="QA check before loading (PDIR)"><label className={f}>QA check before loading (PDIR)<select name="pdirRequired" defaultValue={v?.pdirRequired === undefined ? "" : v.pdirRequired ? "YES" : "NO"} className={inputCls}>{!v && <option value="">Yes if automotive</option>}<option value="YES">Yes, every load</option><option value="NO">No</option></select></label></ExplainField>
            </>
          )}
        </Card>
        <Card className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><SectionTitle>Contact</SectionTitle><p className="text-sm text-ink-3">All optional.</p></div>
          <label className={f}>Contact person<input name="contactName" defaultValue={v?.contactName ?? ""} maxLength={80} autoComplete="off" className={inputCls} /></label>
          <label className={f}>Phone<input name="phone" type="tel" defaultValue={v?.phone ?? ""} autoComplete="off" className={inputCls} /></label>
          <label className={f}>Email<input name="email" type="email" defaultValue={v?.email ?? ""} autoComplete="off" className={inputCls} /></label>
          <label className={f}>GSTIN<input name="gstin" defaultValue={v?.gstin ?? ""} maxLength={15} autoComplete="off" className={inputCls} /></label>
          <label className={`${f} sm:col-span-2`}>Address<textarea name="address" rows={3} maxLength={300} defaultValue={v?.address ?? ""} className={inputCls} /></label>
        </Card>
        <button className={`${btnCls} w-full md:w-auto`}>{v ? "Save details" : `Add ${kind}`}</button>
      </Form>
      {v && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-sm text-ink-3">{v.active ? `Removes a ${kind} that was never used. One with order history is made inactive instead, and its history stays.` : `This ${kind} is inactive and can't be picked on new orders.`}</p>
          <Form action={v.active ? removePartner : reactivatePartner}>
            <input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={v.id} /><input type="hidden" name="back" value={back} />
            <button className={v.active ? btnDangerCls : btnSecondaryCls}>{v.active ? `Remove ${kind}` : "Reactivate"}</button>
          </Form>
        </Card>
      )}
    </>
  );
}
