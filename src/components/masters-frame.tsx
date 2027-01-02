import { RailFrame } from "@/components/rail-frame";
import { SubRail } from "@/components/side-rail";
import { db } from "@/server/db";

/** Materials and its lists: the products, and beside the QC presets a second strip with the default checks they are made from. */
export async function MastersFrame({ open, children }: { open: "products" | "presets" | "checks"; children: React.ReactNode }) {
  const [items, presets, checks] = await Promise.all([db.item.count({ where: { active: true } }), db.qcPreset.count({ where: { draft: false } }), open === "products" ? 0 : db.qcDefaultCheck.count()]);
  return (
    <RailFrame name="Materials" open={open === "products" ? "products" : "presets"} items={[
      { key: "products", label: "Products", title: "Products", href: "/masters", count: items, note: "Everything you buy, mould or pack" },
      { key: "presets", label: "Presets", title: "QC presets", href: "/masters/presets", count: presets, note: "Ready checklists for QA" },
    ]}>
      {open === "products" ? children : (
        <SubRail name="QC presets and default checks" open={open} items={[
          { key: "presets", label: "Presets", title: "QC presets", href: "/masters/presets", count: presets, note: "Checklists tagged to items" },
          { key: "checks", label: "Checks", title: "Default checks", href: "/masters/checks", count: checks, note: "Ready to add to a preset" },
        ]}>{children}</SubRail>
      )}
    </RailFrame>
  );
}
