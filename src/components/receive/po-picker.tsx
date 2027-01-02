"use client";

import { useRouter } from "next/navigation";
import { Combobox } from "@/components/ui/combobox";

/** The PO a truck came on, found by number, supplier or item. */
export function PoPicker({ options, picked }: { options: { value: string; label: string; hint: string }[]; picked?: string }) {
  const router = useRouter();
  return (
    <Combobox key={picked ?? ""} name="po" label="Purchase order" defaultValue={picked} options={options} placeholder="Choose the PO on the invoice" searchPlaceholder="PO number, supplier or item" emptyText="No open PO matches."
      onChange={(id) => router.push(`/receive/new?po=${id}`, { scroll: false })} />
  );
}
