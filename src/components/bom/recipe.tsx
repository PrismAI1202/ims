import { BLEND_COLORS, StackedBar } from "@/components/ui";
import type { BomMaterial } from "@/lib/bom-need";

const pctOf = (lines: BomMaterial[], kind: string) => Math.round(lines.filter((l) => l.kind === kind).reduce((a, l) => a + (l.pct ?? 0), 0) * 10) / 10;

/** The default blend of a part: the bar, the resin by name, the split in words, and the regrind it allows in place of its resin. */
export function Blend({ lines, bar = "w-40", regrind = 0 }: { lines: BomMaterial[]; bar?: string; regrind?: number }) {
  const resin = pctOf(lines, "RESIN"), mb = pctOf(lines, "MASTERBATCH");
  const names = (kind: string) => lines.filter((l) => l.kind === kind).map((l) => l.name).join(" + ");
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="truncate font-medium text-ink" title={names("RESIN")}>{names("RESIN")}</span>
      <span className={`block ${bar}`}><StackedBar parts={[
        { pct: resin - Math.min(regrind, resin), color: BLEND_COLORS.virgin, title: `Resin ${names("RESIN")}: ${resin}% of the shot${regrind > 0 ? `, at least ${resin - Math.min(regrind, resin)}% with the most regrind` : ""}` },
        { pct: Math.min(regrind, resin), color: BLEND_COLORS.regrind, title: `Regrind: up to ${regrind}% of the shot, in place of resin` },
        { pct: mb, color: BLEND_COLORS.masterbatch, title: `Masterbatch ${names("MASTERBATCH")}: ${mb}% of the shot` },
      ]} /></span>
      <span className="text-xs font-normal text-ink-3">{[`${resin}% resin`, mb > 0 && `${mb}% ${names("MASTERBATCH").replace(/^Masterbatch /i, "").toLowerCase()} masterbatch`].filter(Boolean).join(", ")}{regrind > 0 && <span className="text-warn-ink">{` · regrind up to ${regrind}%`}</span>}</span>
    </span>
  );
}
