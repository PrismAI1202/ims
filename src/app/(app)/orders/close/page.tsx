import { FileCheck2 } from "lucide-react";
import { requireView } from "@/server/auth/guard";
import { PageHeader } from "@/components/ui";
import { ComingSoon } from "@/components/coming-soon";

export const instant = false;

// Placeholder: the Planner's Home links here. A customer order is closed by uploading the customer's proof of delivery.
export default async function CloseOrderPage() {
  await requireView("orders");
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="ORDERS" title="Close order" subtitle="Close a customer order with the customer's proof of delivery (POD)" />
      <ComingSoon icon={FileCheck2} title="Closing orders is coming soon" points={[
        "Pick the customer PO to close",
        "Upload the POD signed by the customer (photo or PDF)",
        "Keep the POD on the order and mark it closed",
      ]} />
    </div>
  );
}
