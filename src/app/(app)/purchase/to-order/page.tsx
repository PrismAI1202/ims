import { redirect } from "next/navigation";

/** What the planner asked for is part of Materials to buy (27 Dec 2026). Messages sent before that still point here. */
export default function MaterialsToOrderPage() {
  redirect("/mrp?tab=asked");
}
