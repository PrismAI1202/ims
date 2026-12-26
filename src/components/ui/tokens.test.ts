import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.resolve(import.meta.dirname, "../../app/globals.css"), "utf8");
function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector + " {");
  if (start < 0) throw new Error(`no block ${selector}`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
}
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const THEMES = { light: block(':root, [data-theme="light"]'), dark: block('[data-theme="dark"]') };
const TEXT_ON = [
  ...["ink", "ink-2", "ink-3"].flatMap((t) => ["canvas", "surface", "surface-sunken"].map((s) => [t, s] as const)),
  ["on-primary", "primary"], ["on-danger", "danger"], ["primary-ink", "surface"], ["primary-ink", "primary-soft"], ["ink", "primary-soft"],
  ["ok-ink", "ok-bg"], ["warn-ink", "warn-bg"], ["danger-ink", "danger-bg"], ["info-ink", "info-bg"], ["danger-ink", "surface"],
] as const;

describe.each(Object.entries(THEMES))("%s theme", (_, t) => {
  it.each(TEXT_ON)("%s on %s is at least 4.5:1", (fg, bg) => {
    expect(ratio(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
  });
  it("control borders and focus ring are at least 3:1 on surface", () => {
    expect(ratio(t["border-strong"], t.surface)).toBeGreaterThanOrEqual(3);
    expect(ratio(t.focus, t.surface)).toBeGreaterThanOrEqual(3);
  });
});
