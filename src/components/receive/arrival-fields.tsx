import { FileField } from "@/components/file-field";
import { inputCls } from "@/components/flash";
import { fieldLabel } from "@/components/setup/setup";
import { cn } from "@/components/ui/cn";

const input = cn(inputCls, "mt-0");
const Optional = () => <span className="font-normal text-ink-2">(optional)</span>;

/** What the driver hands over: the vehicle, the supplier's papers, and photos of them. */
export function ArrivalFields({ was, hasPaper, hasCoa, coaNote }: { was?: { vehicleNumber: string; invoiceNumber: string; dcNumber: string | null }; hasPaper?: boolean; hasCoa?: boolean; coaNote: string }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <label className={fieldLabel}>Vehicle or container number<input name="vehicleNumber" required autoCapitalize="characters" autoComplete="off" defaultValue={was?.vehicleNumber} placeholder="GJ05 KT 4471" className={input} /></label>
      <label className={fieldLabel}>Supplier&apos;s invoice number<input name="invoiceNumber" required autoComplete="off" defaultValue={was?.invoiceNumber} className={input} /></label>
      <label className={fieldLabel}><span>Challan or ASN number <Optional /></span><input name="dcNumber" autoComplete="off" defaultValue={was?.dcNumber ?? ""} className={input} /></label>
      <div className={fieldLabel}><span>{hasPaper ? "Replace the photo of the invoice" : "Photo of the invoice"} <Optional /></span><FileField name="paperFile" label="Photo of the invoice" /></div>
      <div className={fieldLabel}><span>{hasCoa ? "Replace the COA" : "Supplier's COA"} <span className="font-normal text-ink-2">({coaNote})</span></span><FileField name="coaFile" label="COA file" /></div>
      <label className={fieldLabel}><span>Or the COA number <Optional /></span><input name="coaUrl" autoComplete="off" className={input} /></label>
    </div>
  );
}
