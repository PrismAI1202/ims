import { can } from "@/server/auth/permissions";
import { customerDefects, productDefects, rejectEvents, supplierDefects, supplierIssues } from "@/server/services/quality-home";
import { qualityTabs } from "@/lib/quality-tabs";
import { DetailView } from "@/components/detail-view";
import { Eyebrow, ScrollArea, ViewTabs } from "@/components/ui";
import { CustomerTable, EventTable, ProductTable, SupplierLotTable, SupplierTable, type ProductFocus } from "./quality-dive-tables";
import type { HomeProps } from "./types";

const DAYS = 90;
const href = (dive: string) => `/dashboard?dive=${dive}`;
const FOCUS: Record<string, ProductFocus> = { moulding: "moulding", assembly: "assembly", product: "all" };

/** Where quality is lost, one table at a time: by supplier, by product, by customer. A row opens what is behind it, in the table's place. */
export async function QualityDeepDive({ user, dive, row }: HomeProps): Promise<React.ReactNode> {
  const focus = dive ? FOCUS[dive] : undefined;
  const tab = focus ? "product" : dive === "customer" ? "customer" : "supplier";
  const reports = qualityTabs(user.permissions);
  const since = new Date(new Date().getTime() - DAYS * 86_400_000);

  const body = async () => {
    if (tab === "supplier") {
      if (!row) return <SupplierTable rows={await supplierDefects(DAYS)} />;
      const s = await supplierIssues(row, DAYS);
      return <DetailView back={href("supplier")} backLabel="Back to suppliers" title={s.supplier} subtitle="Lots rejected or accepted on deviation"><SupplierLotTable rows={s.lots} canOpen={can(user, "qc.inspect") && reports.includes("inward")} /></DetailView>;
    }
    if (tab === "product") {
      const here = dive!;
      if (!row) return <ProductTable rows={await productDefects(DAYS)} focus={focus!} dive={here} />;
      const [all, products] = await Promise.all([rejectEvents(since), productDefects(DAYS)]);
      const product = products.find((p) => p.itemId === row);
      const events = all.filter((e) => e.itemId === row && e.stage !== "CUSTOMER" && (focus === "all" || (focus === "assembly" ? e.stage === "FINAL_QC" : e.stage === "MOULDING" || e.stage === "FIRST_QC")));
      return <DetailView back={href(here)} backLabel="Back to products" title={product?.code ?? "Product"} subtitle={product?.name}><EventTable rows={events} show="customer" /></DetailView>;
    }
    if (!row) return <CustomerTable rows={await customerDefects(DAYS)} />;
    const events = (await rejectEvents(since)).filter((e) => (e.customerId ?? "none") === row);
    return <DetailView back={href("customer")} backLabel="Back to customers" title={events[0]?.customer ?? "No customer order"} subtitle="Regrind and scrap behind this customer's parts"><EventTable rows={events} show="product" /></DetailView>;
  };

  return (
    <section id="deep-dive" aria-label="Deep dive" className="scroll-mt-4 space-y-3">
      <Eyebrow>Deep dive · last {DAYS} days</Eyebrow>
      <ViewTabs label="Deep dive" tabs={[
        { href: href("supplier"), label: "Supplier defects", active: tab === "supplier" },
        { href: href("product"), label: "Product defects", active: tab === "product" },
        { href: href("customer"), label: "Customer defects", active: tab === "customer" },
      ]} />
      {focus && focus !== "all" && !row && <p className="text-sm text-ink-2">{focus === "moulding" ? "Sorted by what failed at the press and at First QC." : "Sorted by what failed Final QC, after assembly."}</p>}
      <ScrollArea label="Deep dive">{await body()}</ScrollArea>
    </section>
  );
}
