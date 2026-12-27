// Usage: UI_CHECK_EMAIL=… UI_CHECK_PASSWORD=… npm run ui:check   (app running at UI_CHECK_URL, default http://localhost:3000)
// UI_CHECK_TRACE=LOT-…,GRN-…  also opens these codes on Traceability (demo data is reset, so none are written here).
// UI_CHECK_PAGES=/trace,/stock  checks only these. UI_CHECK_BROWSER=chrome uses the installed Chrome instead of Playwright's own.
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const BASE = process.env.UI_CHECK_URL ?? "http://localhost:3000";
const list = (x?: string) => (x ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const only = list(process.env.UI_CHECK_PAGES);
const PAGES = [
  ...(only.length ? only : ["/ui", "/dashboard", "/stock", "/grn", "/quality", "/orders", "/masters", "/demand", "/partners", "/partners/prices", "/trace", "/bom/groups", "/bom/groups?panel=new"]),
  ...list(process.env.UI_CHECK_TRACE).map((code) => `/trace?q=${encodeURIComponent(code)}`),
];
const WIDTHS = [390, 1280];
const THEMES = ["light", "dark"] as const;
const OUT = "ui-check-output";
const SCROLLERS = ".overflow-x-auto, .overflow-auto, .overflow-x-scroll, .overflow-scroll, [data-scroll-x]";
/** Accessibility issues already on old screens before the UI foundation (not caused by the restyle). Reported, not failed,
 *  so the check still stops new problems. Each is fixed when its screen is rebuilt; remove the entry then. */
const KNOWN: Record<string, string[]> = {
  "/orders": ["aria-progressbar-name", "button-name", "summary-name"],
  "/masters": ["button-name", "color-contrast"], // icon-only filter button; hard-coded #B7791F "RG" chip
  "/demand": ["button-name"],
};

async function overflow(page: Page) {
  return page.evaluate((scrollers) => {
    const W = document.documentElement.clientWidth;
    const bad: string[] = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest(scrollers) && !el.matches(scrollers)) continue;
      if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.right > W + 1) bad.push(`${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 3).join(".")} (right ${Math.round(r.right)} > ${W})`);
    }
    return bad.slice(0, 5);
  }, SCROLLERS);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.UI_CHECK_BROWSER });
  let failed = false;
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
      const page = await ctx.newPage();
      await page.goto(`${BASE}/login`);
      await page.getByLabel("Email", { exact: true }).fill(process.env.UI_CHECK_EMAIL ?? "");
      await page.getByLabel("Password", { exact: true }).fill(process.env.UI_CHECK_PASSWORD ?? "");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL((u) => !u.pathname.startsWith("/login"));
      await page.evaluate((t) => localStorage.setItem("theme", t), theme);
      for (const path of PAGES) {
        await page.goto(BASE + path, { waitUntil: "networkidle" });
        const name = `${path.replace(/[/?=%]/g, "_") || "_root"}-${width}-${theme}`;
        await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
        const bad = await overflow(page);
        if (bad.length) { failed = true; console.error(`OVERFLOW ${name}: ${bad.join(" | ")}`); }
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
        const all = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        const known = all.filter((v) => KNOWN[path]?.includes(v.id));
        const serious = all.filter((v) => !known.includes(v));
        if (known.length) console.warn(`KNOWN ${name}: ${known.map((v) => `${v.id} (${v.nodes.length})`).join(", ")}`);
        if (serious.length) { failed = true; console.error(`AXE ${name}: ${serious.map((v) => `${v.id} (${v.nodes.length})`).join(", ")}`); }
      }
      await ctx.close();
    }
  }
  await browser.close();
  console.log(failed ? "ui:check FAILED" : "ui:check passed");
  process.exit(failed ? 1 : 0);
}
main();
