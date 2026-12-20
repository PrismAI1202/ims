import { BLEND_COLORS, StackedBar } from "@/components/ui";
import type { BomMaterial } from "@/lib/bom-need";

const pctOf = (lines: BomMaterial[], kind: string) => Math.round(lines.filter((l) => l.kind === kind).reduce((a, l) => a + (l.pct ?? 0), 0) * 10) / 10;

/** The blend of a part: the bar, the resin by name, and the split in words, in the bar's order. */
export function Blend({ lines, bar = "w-40" }: { lines: BomMaterial[]; bar?: string }) {
  const resin = pctOf(lines, "RESIN"), regrind = pctOf(lines, "REGRIND"), mb = pctOf(lines, "MASTERBATCH");
  const names = (kind: string) => lines.filter((l) => l.kind === kind).map((l) => l.name).join(" + ");
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="truncate font-medium text-ink" title={names("RESIN")}>{names("RESIN")}</span>
      <span className={`block ${bar}`}><StackedBar parts={[{ pct: resin, color: BLEND_COLORS.virgin }, { pct: regrind, color: BLEND_COLORS.regrind }, { pct: mb, color: BLEND_COLORS.masterbatch }]} /></span>
      <span className="text-xs font-normal text-ink-3">{[`${resin}% resin`, regrind > 0 && `${regrind}% regrind`, mb > 0 && `${mb}% ${names("MASTERBATCH").replace(/^Masterbatch /i, "").toLowerCase()} masterbatch`].filter(Boolean).join(", ")}</span>
    </span>
  );
}
