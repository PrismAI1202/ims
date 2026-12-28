"use client";

import { useRouter } from "next/navigation";
import { SidePanel } from "@/components/side-panel";
import { Card } from "@/components/ui";
import { Combobox } from "@/components/ui/combobox";
import { plural } from "@/components/partners/format";
import { fmtMoment } from "@/lib/plant-time";
import { href } from "@/lib/url";
import type { JobRow } from "@/server/services/job-materials";

const group = (j: JobRow) => (j.ended ? "Finished runs" : j.pos.length ? "For a customer PO" : "For stock");
const ORDER = ["For a customer PO", "For stock", "Finished runs"];
const when = (j: JobRow) => (j.ended ? `Ended ${fmtMoment(j.end)}` : j.missed ? `Not started, planned for ${fmtMoment(j.start)}` : j.running ? "Running now" : `Starts ${fmtMoment(j.start)}`);

/** Which run the material is for. The run carries its PO, or stock, so one search covers both; the run then opens with its slips and materials. */
export function RunPicker({ runs, show, closeHref }: { runs: JobRow[]; show?: string; closeHref: string }) {
  const router = useRouter(), sorted = [...runs].sort((a, b) => ORDER.indexOf(group(a)) - ORDER.indexOf(group(b)));
  return (
    <SidePanel narrow title="Request material" subtitle="For moulding, assembly or packaging, or extra after a spill" closeHref={closeHref}>
      <Card className="space-y-3">
        <Combobox name="run" label="Which run is it for?" placeholder="Choose the run" searchPlaceholder="Search by run, PO, stock, product, customer or machine" emptyText="No run matches."
          onChange={(id) => { if (id) router.push(href("/requests", { show, job: id }), { scroll: false }); }}
          options={sorted.map((j) => ({ value: j.id, group: group(j), label: `${j.run}: ${j.part.name}, ${j.machine}`, hint: [j.pos.length ? j.po : "For stock", j.orders[0]?.shares[0].delivery.customer, when(j), plural(j.qty, "part")].filter(Boolean).join(", ") }))} />
        {runs.length === 0 && <p className="text-sm text-ink-2">No runs on the machine plan. The planner adds them on Planning.</p>}
      </Card>
    </SidePanel>
  );
}
