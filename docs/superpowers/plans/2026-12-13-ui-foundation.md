# UI Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the IMS one set of phone-and-laptop components, a new app frame with light/dark/system theme, and a `/ui` gallery, while every existing screen picks up the new look through shims.

**Architecture:** Design tokens live as CSS variables in `src/app/globals.css` (light on `:root`, dark on `[data-theme="dark"]`), mapped into Tailwind 4 with `@theme inline`. New components live in `src/components/ui/`, are written shadcn-style on Radix primitives, `cmdk` and `vaul`, and post real form values so they work inside the existing `<Form>` (`src/components/form.tsx`). Old screens are wrapped in a light-only area until each is rebuilt. Old helpers (`inputCls`, `btnCls`, `PageHeader`, `Card`…) keep their names and take the new look.

**Tech Stack:** Next.js 16.4 (App Router, `cacheComponents`), React 19.3, Tailwind 4, TypeScript, Vitest 5, Playwright 1.55, `radix-ui` 1.8, `vaul` 1.1, `cmdk` 1.1, `next-themes` 0.4, `lucide-react`, `clsx` + `tailwind-merge`.

**Spec:** `docs/superpowers/specs/2026-12-13-ui-foundation-design.md` (approved 13 Dec 2026). Visual reference: https://claude.ai/artifact/ABQa26jyenhPNrHy9g8fYw

## Global Constraints

- Branch `feature/ui-foundation`; every task ends with a commit; push after each task. CI (typecheck, eslint, vitest, build) must stay green.
- Read `node_modules/next/dist/docs/` before using any Next API you have not used in this repo (AGENTS.md). Pages export `export const instant = false`; anything reading the session calls `await connection()` first.
- No database changes in this plan.
- Controls: min height 48px on phone (`h-12`), 40px from `md:` up (`md:h-10`). Input text never below 16px (`text-base`).
- Breakpoint 768px (`md`). Below: bottom sheets, cards, bottom tab bar. Above: popovers, tables, side rail.
- Components use token classes only (`bg-surface`, `text-ink-2`, …). Never Tailwind `dark:` utilities, never hex colours, never `bg-white`/`text-white`. One exception: `label.tsx`, because a label preview is paper (always black on white).
- Every status colour is shown with a word and an icon. Status colours (`ok`, `warn`, `danger`, `info`) mean status only.
- All visible text comes in through props; components contain no user-facing strings except defaults passed as props with English defaults (e.g. `closeLabel = "Close"`).
- Form inputs take `name` and post a normal form value; custom pickers render a hidden `<input type="hidden" name=…>`. Error state is driven by `aria-invalid="true"` on the control (set by `<Form>`).
- Money: Indian grouping `₹ 1,24,500.00`; hidden (lock + "Hidden") when the viewer lacks `cost.view`.
- Fonts: IBM Plex Sans, IBM Plex Mono, IBM Plex Sans Devanagari via `next/font/google`. Archivo removed.
- Contrast: text ≥ 4.5:1 on every surface in both themes; control borders and focus ring ≥ 3:1.
- Print (`@media print`) is always light; labels are always black on white.

## Review Focus

1. **A server error after Save** — `<Form>` sets `aria-invalid` on a hidden input for Select/Combobox/DatePicker; the visible trigger must turn red too (Tasks 4, 5). Test: hidden input with `aria-invalid` → trigger has `data-invalid`.
2. **Long names and codes on a 360px phone** — a 40-character material name in a Select trigger, TaskCard title or DataTable card must truncate or wrap, never push the page sideways (Tasks 4, 9, 14, 17). Covered by the overflow check in Task 17 using long fixture names in `/ui`.
3. **Dark mode on an old screen** — an old page inside the frame must stay fully light even when the theme is dark (Task 1/12). Test: `isThemedRoute("/stock")` is false and the main wrapper gets `data-theme="light"`.
4. **Pre-filled values** — editing an existing record: Select/Combobox/DatePicker/Checkbox given `defaultValue` must show it and post it unchanged if untouched (Tasks 3–6). Test per component: `defaultValue` posts.
5. **Rupee amounts that are 0, negative or fractional paise** — Money must show `₹ 0.00`, `−₹ 1,200.00`, round to 2 decimals (Task 10). Test included.

---

## File structure

```
src/components/ui/
  cn.ts                 class joiner (clsx + tailwind-merge)
  use-is-phone.ts       matchMedia hook, false on the server
  themed-routes.ts      which routes follow the theme (others forced light)
  theme.tsx             ThemeProvider (next-themes) + ThemeSwitch
  icons.tsx             re-export of the lucide icons used, one place
  button.tsx            Button, buttonClass()
  field.tsx             Field, Input, Textarea, InputGroup, Stepper
  choice.tsx            Checkbox, RadioGroup, Switch, OptionCards
  sheet.tsx             Sheet (vaul bottom sheet)
  option-list.tsx       OptionList (cmdk) shared by Select and Combobox
  select.tsx            Select
  combobox.tsx          Combobox
  date-picker.tsx       DatePicker, ShiftPicker, formatDate()
  status.tsx            StatusBadge, Alert, Toast, EmptyState, Skeleton
  overlay.tsx           Dialog, Drawer
  data-table.tsx        DataTable (+ toolbar, bulk bar, pager, phone cards)
  data.tsx              StatTile, ProgressBar, Money, formatINR(), History
  nav.tsx               PageHeader, Tabs, Chips, Steps
  app-shell.tsx         AppShell (top bar, side rail, bottom tab bar)
  work-cards.tsx        TaskCard, ApprovalCard, LotCard
  label.tsx             LabelPreview
  print-sheet.tsx       PrintSheet
  scan.tsx              ScanInput, PhotoUpload
  index.ts              barrel export
  *.test.tsx            unit tests next to each file
src/app/(app)/ui/page.tsx         gallery (server page)
src/app/(app)/ui/gallery.tsx      gallery body (client, fake data)
src/app/globals.css               tokens (rewritten)
src/app/layout.tsx                fonts + ThemeProvider
src/app/(app)/layout.tsx          AppShell
src/components/flash.tsx          shims
src/components/ui.tsx             shims
scripts/ui-check.ts               Playwright: screenshots, overflow, axe
vitest.setup.ts                   jest-dom matchers for jsdom tests
```

---

### Task 0: Tooling — packages, jsdom tests, `cn`, `useIsPhone`

**Files:**
- Modify: `package.json`, `vitest.config.mts`
- Create: `vitest.setup.ts`, `src/components/ui/cn.ts`, `src/components/ui/use-is-phone.ts`, `src/components/ui/cn.test.ts`

**Interfaces:**
- Produces: `cn(...classes: ClassValue[]): string`; `useIsPhone(): boolean` (true below 768px, false on the server and first render).

- [ ] **Step 1: Install packages**

```bash
cd ims
npm install radix-ui@1.8.4 vaul@1.1.2 cmdk@1.1.1 next-themes@0.4.6
npm install -D @testing-library/react@16.3.3 @testing-library/user-event@14.6.15 @testing-library/jest-dom jsdom@31.2.0 @axe-core/playwright@4.14.1
```

Expected: installs without peer-dependency errors (all list React 19 as supported).

- [ ] **Step 2: Wire jsdom tests**

`vitest.setup.ts`:

```ts
import "@testing-library/jest-dom/vitest";
```

`vitest.config.mts` — add the setup file (node stays the default environment; component tests opt in per file with `// @vitest-environment jsdom`):

```ts
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: { fileParallelism: false, testTimeout: 20000, setupFiles: ["./vitest.setup.ts"] },
});
```

- [ ] **Step 3: Write the failing test** — `src/components/ui/cn.test.ts`

```ts
import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("joins and lets the later Tailwind class win", () => {
    expect(cn("h-12 px-4", false && "hidden", "px-6")).toBe("h-12 px-6");
  });
});
```

- [ ] **Step 4: Run it** — `npx vitest run src/components/ui/cn.test.ts` → FAIL (module not found).

- [ ] **Step 5: Implement**

`src/components/ui/cn.ts`:

```ts
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...classes: ClassValue[]) => twMerge(clsx(classes));
```

`src/components/ui/use-is-phone.ts`:

```ts
"use client";
import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 767.98px)";
const subscribe = (cb: () => void) => {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** True below 768px. False on the server, so server HTML is the laptop variant and the phone variant swaps in after hydration. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
```

- [ ] **Step 6: Run** — `npx vitest run src/components/ui/cn.test.ts` → PASS. Then `npm run typecheck` → no errors.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json vitest.config.mts vitest.setup.ts src/components/ui/cn.ts src/components/ui/cn.test.ts src/components/ui/use-is-phone.ts
git commit -m "chore(ui): add Radix, vaul, cmdk, next-themes and jsdom test setup"
```

---

### Task 1: Tokens, fonts, theme provider, light-only area for old screens

**Files:**
- Modify: `src/app/globals.css` (token block and `@theme inline` block; keep the `aria-invalid` and `.stack-table` rules)
- Modify: `src/app/layout.tsx`
- Create: `src/components/ui/themed-routes.ts`, `src/components/ui/theme.tsx`, `src/components/ui/tokens.test.ts`, `src/components/ui/themed-routes.test.ts`

**Interfaces:**
- Produces: Tailwind colour classes `canvas surface surface-sunken ink ink-2 ink-3 line border-strong primary primary-hover on-primary primary-soft primary-ink focus ok-bg ok-ink warn-bg warn-ink danger-bg danger-ink danger on-danger info-bg info-ink scrim`; old names `accent accent-hover border ok shell shell-2 shell-line on-shell on-shell-2` still exist. Fonts `font-sans font-mono font-display` (display = Plex Sans). Shadows `shadow-sm shadow-md` re-pointed to tokens.
- Produces: `isThemedRoute(pathname: string): boolean`; `<ThemeProvider>` (client); `<ThemeSwitch labels={{system,light,dark}} />`.

- [ ] **Step 1: Write the failing contrast test** — `src/components/ui/tokens.test.ts`

```ts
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
  ...["ink", "ink-2", "ink-3"].flatMap((t) => ["canvas", "surface", "surface-sunken"].map((s) => [t, s])),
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
```

`src/components/ui/themed-routes.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isThemedRoute } from "./themed-routes";

describe("isThemedRoute", () => {
  it("lets the gallery follow the theme", () => { expect(isThemedRoute("/ui")).toBe(true); });
  it("keeps old screens light", () => {
    expect(isThemedRoute("/stock")).toBe(false);
    expect(isThemedRoute("/uix")).toBe(false);
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/tokens.test.ts src/components/ui/themed-routes.test.ts` → FAIL (no `[data-theme="dark"]` block; module missing).

- [ ] **Step 3: Replace the token blocks in `globals.css`**

Replace everything from the top of the file down to and including the `body { … }` rule with:

```css
@import "tailwindcss";

/* Design tokens: docs/superpowers/specs/2026-12-13-ui-foundation-design.md and the design page.
   Light is the default; [data-theme="dark"] on <html> switches. A [data-theme="light"] element inside a dark page
   re-declares the light values: the app frame uses it to keep old screens light until they are rebuilt. */
:root, [data-theme="light"] {
  color-scheme: light;
  --canvas: #f4f6f9;
  --surface: #ffffff;
  --surface-sunken: #eef1f5;
  --ink: #0f172a;
  --ink-2: #334155;
  --ink-3: #526077;
  --line: #e2e8f0;
  --border-strong: #7b8798;
  --primary: #1d4ed8;
  --primary-hover: #1e40af;
  --on-primary: #ffffff;
  --primary-soft: #e6edfc;
  --primary-ink: #1d4ed8;
  --focus: #2563eb;
  --ok-bg: #e3f5ea;
  --ok-ink: #166534;
  --warn-bg: #fdf1cf;
  --warn-ink: #7c4a03;
  --danger-bg: #fde7e7;
  --danger-ink: #b42318;
  --danger: #b42318;
  --on-danger: #ffffff;
  --info-bg: #e8eef6;
  --info-ink: #2f4a6b;
  --scrim: rgb(15 23 42 / 0.45);
  --shadow-sm: 0 1px 2px rgb(15 23 42 / 0.08);
  --shadow-md: 0 8px 24px rgb(15 23 42 / 0.14);
  /* Old names, kept until no screen uses them. */
  --accent: var(--primary);
  --accent-hover: var(--primary-hover);
  --border: #cbd5e1;
  --ok: #15803d;
  --shell: #0f172a;
  --shell-2: #1e293b;
  --shell-line: #475569;
  --on-shell: #f1f5f9;
  --on-shell-2: #b6c2d2;
  color: var(--ink);
  background: var(--canvas);
}

[data-theme="dark"] {
  color-scheme: dark;
  --canvas: #0b1120;
  --surface: #151d2e;
  --surface-sunken: #0f1626;
  --ink: #e6eaf1;
  --ink-2: #c3cad6;
  --ink-3: #97a3b6;
  --line: #243046;
  --border-strong: #6b7890;
  --primary: #6b9cff;
  --primary-hover: #8fb4ff;
  --on-primary: #0b1120;
  --primary-soft: #1b2b4d;
  --primary-ink: #a7c2ff;
  --focus: #8fb4ff;
  --ok-bg: #0f2e1d;
  --ok-ink: #86e0ab;
  --warn-bg: #36290a;
  --warn-ink: #f5cf6a;
  --danger-bg: #3a1414;
  --danger-ink: #fda4a4;
  --danger: #dc3b3b;
  --on-danger: #ffffff;
  --info-bg: #1a2638;
  --info-ink: #adc1db;
  --scrim: rgb(0 0 0 / 0.6);
  --shadow-sm: 0 1px 2px rgb(0 0 0 / 0.5);
  --shadow-md: 0 8px 24px rgb(0 0 0 / 0.6);
}

@theme inline {
  --color-canvas: var(--canvas);
  --color-surface: var(--surface);
  --color-surface-sunken: var(--surface-sunken);
  --color-ink: var(--ink);
  --color-ink-2: var(--ink-2);
  --color-ink-3: var(--ink-3);
  --color-line: var(--line);
  --color-border-strong: var(--border-strong);
  --color-primary: var(--primary);
  --color-primary-hover: var(--primary-hover);
  --color-on-primary: var(--on-primary);
  --color-primary-soft: var(--primary-soft);
  --color-primary-ink: var(--primary-ink);
  --color-focus: var(--focus);
  --color-ok-bg: var(--ok-bg);
  --color-ok-ink: var(--ok-ink);
  --color-warn-bg: var(--warn-bg);
  --color-warn-ink: var(--warn-ink);
  --color-danger-bg: var(--danger-bg);
  --color-danger-ink: var(--danger-ink);
  --color-danger: var(--danger);
  --color-on-danger: var(--on-danger);
  --color-info-bg: var(--info-bg);
  --color-info-ink: var(--info-ink);
  --color-scrim: var(--scrim);
  --color-accent: var(--accent);
  --color-accent-hover: var(--accent-hover);
  --color-border: var(--border);
  --color-ok: var(--ok);
  --color-shell: var(--shell);
  --color-shell-2: var(--shell-2);
  --color-shell-line: var(--shell-line);
  --color-on-shell: var(--on-shell);
  --color-on-shell-2: var(--on-shell-2);
  --shadow-sm: var(--shadow-sm);
  --shadow-md: var(--shadow-md);
  --font-sans: var(--font-plex-sans), var(--font-plex-deva), system-ui, sans-serif;
  --font-mono: var(--font-plex-mono), ui-monospace, monospace;
  --font-display: var(--font-plex-sans), system-ui, sans-serif;
}

body {
  background: var(--canvas);
  color: var(--ink);
  font-family: var(--font-plex-sans), var(--font-plex-deva), system-ui, sans-serif;
  font-size: 15px;
}

:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

@media print {
  :root, [data-theme] { color-scheme: light; }
  [data-theme="dark"] { --canvas: #ffffff; --surface: #ffffff; --ink: #000000; --ink-2: #222222; --ink-3: #444444; --line: #cccccc; }
}
```

Keep the existing `input[aria-invalid="true"]…` rule and the `.stack-table` media block below it unchanged.

- [ ] **Step 4: Fonts and provider**

`src/components/ui/themed-routes.ts`:

```ts
/** Pages that follow the light/dark theme. Every other page inside the app frame is kept light until it is rebuilt
 *  (old screens hard-code bg-white / text-white). A rebuilt screen adds its route here. */
export const THEMED_ROUTES = ["/ui"] as const;

export const isThemedRoute = (pathname: string) =>
  THEMED_ROUTES.some((r) => pathname === r || pathname.startsWith(r + "/"));
```

`src/components/ui/theme.tsx`:

```tsx
"use client";

import { ThemeProvider as NextThemes, useTheme } from "next-themes";
import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "./cn";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemes attribute="data-theme" defaultTheme="system" enableSystem themes={["light", "dark"]} disableTransitionOnChange>
      {children}
    </NextThemes>
  );
}

const useMounted = () => useSyncExternalStore(() => () => {}, () => true, () => false);

/** System / Light / Dark as a segmented control. */
export function ThemeSwitch({ labels = { system: "System", light: "Light", dark: "Dark" }, className }: {
  labels?: { system: string; light: string; dark: string }; className?: string;
}) {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  const opts = [
    { key: "system", label: labels.system, Icon: Monitor },
    { key: "light", label: labels.light, Icon: Sun },
    { key: "dark", label: labels.dark, Icon: Moon },
  ] as const;
  return (
    <div role="radiogroup" aria-label="Theme" className={cn("flex gap-1 rounded-[10px] bg-surface-sunken p-1", className)}>
      {opts.map(({ key, label, Icon }) => {
        const on = mounted && theme === key;
        return (
          <button key={key} type="button" role="radio" aria-checked={on} onClick={() => setTheme(key)}
            className={cn("flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium text-ink-2",
              on && "bg-surface font-semibold text-ink shadow-sm")}>
            <Icon size={16} aria-hidden />{label}
          </button>
        );
      })}
    </div>
  );
}
```

`src/app/layout.tsx`:

```tsx
import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Devanagari } from "next/font/google";
import { ThemeProvider } from "@/components/ui/theme";
import "./globals.css";

const plexSans = IBM_Plex_Sans({ variable: "--font-plex-sans", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const plexDeva = IBM_Plex_Sans_Devanagari({ variable: "--font-plex-deva", subsets: ["devanagari"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: "IMS · Moulding",
  description: "Inventory & traceability for the moulding shop",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning
      className={`${plexSans.variable} ${plexMono.variable} ${plexDeva.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
```

(`suppressHydrationWarning` is required by next-themes, which sets `data-theme` before React hydrates.)

- [ ] **Step 5: Run** — `npx vitest run src/components/ui/tokens.test.ts src/components/ui/themed-routes.test.ts` → PASS. `npm run typecheck` → PASS. `npm run build` → PASS.

- [ ] **Step 6: Look** — `npm run dev`, sign in as a demo role, open `/dashboard` and `/stock` on a laptop and in the browser's phone view. Expected: blue primary buttons in place of orange, Plex everywhere, no broken layout.

- [ ] **Step 7: Commit and push**

```bash
git add src/app/globals.css src/app/layout.tsx src/components/ui/themed-routes.ts src/components/ui/theme.tsx src/components/ui/tokens.test.ts src/components/ui/themed-routes.test.ts
git commit -m "feat(ui): design tokens with light and dark themes, Plex fonts, theme provider"
git push
```

---

### Task 2: Button and Field family

**Files:**
- Create: `src/components/ui/button.tsx`, `src/components/ui/field.tsx`, `src/components/ui/button.test.tsx`, `src/components/ui/field.test.tsx`

**Interfaces:**
- Produces:
  - `buttonClass({ variant?: "primary"|"secondary"|"ghost"|"danger"|"danger-outline", size?: "md"|"sm"|"icon", block?: boolean }): string`
  - `<Button variant size block loading loadingLabel type? {...button props}>` (default `type="button"`; `type="submit"` must be passed explicitly)
  - `<Field label required hint error htmlFor? children>` — renders label, child control, hint, error (role="alert")
  - `<Input invalid? {...input props}>`, `<Textarea>`, `<InputGroup suffix>`, `<Stepper name defaultValue min max step labels={{less,more}}>`
  - `inputClass` string (used by the `inputCls` shim)

- [ ] **Step 1: Write the failing tests**

`src/components/ui/button.test.tsx`:

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button, buttonClass } from "./button";

describe("Button", () => {
  it("is type=button unless told otherwise, so it never submits a form by accident", () => {
    render(<Button>Save draft</Button>);
    expect(screen.getByRole("button", { name: "Save draft" })).toHaveAttribute("type", "button");
  });
  it("while loading keeps its label for screen readers and is disabled", () => {
    render(<Button loading loadingLabel="Saving…">Accept lot</Button>);
    const b = screen.getByRole("button");
    expect(b).toBeDisabled();
    expect(b).toHaveTextContent("Saving…");
  });
  it("primary uses the primary token, phone and laptop heights", () => {
    expect(buttonClass({ variant: "primary" })).toMatch(/bg-primary/);
    expect(buttonClass({})).toMatch(/h-12/);
    expect(buttonClass({})).toMatch(/md:h-10/);
  });
});
```

`src/components/ui/field.test.tsx`:

```tsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Field, Input, InputGroup, Stepper } from "./field";

describe("Field", () => {
  it("ties the label to the input and shows the error as an alert", () => {
    render(<Field label="Quantity received" required error="Too much" htmlFor="q"><Input id="q" name="qty" /></Field>);
    expect(screen.getByLabelText(/Quantity received/)).toHaveAttribute("name", "qty");
    expect(screen.getByRole("alert")).toHaveTextContent("Too much");
  });
  it("shows the unit next to the input", () => {
    render(<InputGroup suffix="kg"><Input name="qty" aria-label="Qty" /></InputGroup>);
    expect(screen.getByText("kg")).toBeInTheDocument();
  });
});

describe("Stepper", () => {
  it("posts its value and respects min and max", () => {
    render(<form data-testid="f"><Stepper name="bags" defaultValue={1} min={0} max={2} labels={{ less: "Less", more: "More" }} /></form>);
    const form = screen.getByTestId("f") as HTMLFormElement;
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(new FormData(form).get("bags")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Less" }));
    fireEvent.click(screen.getByRole("button", { name: "Less" }));
    fireEvent.click(screen.getByRole("button", { name: "Less" }));
    expect(new FormData(form).get("bags")).toBe("0");
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/button.test.tsx src/components/ui/field.test.tsx` → FAIL (modules missing).

- [ ] **Step 3: Implement**

`src/components/ui/button.tsx`:

```tsx
import { forwardRef } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "danger-outline";
type Size = "md" | "sm" | "icon";

const VARIANT: Record<Variant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover",
  secondary: "border border-border-strong bg-surface text-ink hover:bg-surface-sunken",
  ghost: "bg-transparent text-primary-ink hover:bg-primary-soft",
  danger: "bg-danger text-on-danger hover:opacity-90",
  "danger-outline": "border border-danger-ink bg-surface text-danger-ink hover:bg-danger-bg",
};
const SIZE: Record<Size, string> = {
  md: "h-12 px-5 text-base md:h-10 md:px-4 md:text-[15px]",
  sm: "h-10 px-3.5 text-[15px] md:h-9",
  icon: "size-12 p-0 md:size-10",
};

export function buttonClass({ variant = "primary", size = "md", block = false }: { variant?: Variant; size?: Size; block?: boolean }) {
  return cn(
    "inline-flex max-w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-semibold",
    "disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-sunken disabled:text-ink-3",
    VARIANT[variant], SIZE[size], block && "w-full",
  );
}

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant; size?: Size; block?: boolean; loading?: boolean; loadingLabel?: string;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, block, loading = false, loadingLabel, className, children, type = "button", disabled, ...rest }, ref,
) {
  return (
    <button ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined}
      className={cn(buttonClass({ variant, size, block }), className)} {...rest}>
      {loading && <span aria-hidden className="size-[18px] animate-spin rounded-full border-2 border-current border-r-transparent" />}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
});
```

`src/components/ui/field.tsx`:

```tsx
"use client";

import { forwardRef, useState } from "react";
import { AlertTriangle, Minus, Plus } from "lucide-react";
import { cn } from "./cn";

export const inputClass = cn(
  "h-12 w-full min-w-0 rounded-[10px] border border-border-strong bg-surface px-3.5 text-base text-ink md:h-10",
  "placeholder:text-ink-3 focus:border-primary focus:shadow-[0_0_0_3px_var(--primary-soft)] focus:outline-none",
  "read-only:border-line read-only:bg-surface-sunken",
  "aria-[invalid=true]:border-danger-ink aria-[invalid=true]:bg-danger-bg",
);

export function Field({ label, required, hint, error, htmlFor, children, className }: {
  label: React.ReactNode; required?: boolean; hint?: React.ReactNode; error?: React.ReactNode; htmlFor?: string;
  children: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink-2">
        {label}{required && <span className="text-danger-ink" aria-hidden> *</span>}
      </label>
      {children}
      {hint && !error && <span className="text-sm text-ink-3">{hint}</span>}
      {error && (
        <span role="alert" className="flex items-center gap-1.5 text-sm font-medium text-danger-ink">
          <AlertTriangle size={16} aria-hidden />{error}
        </span>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ className, invalid, ...rest }, ref) {
    return <input ref={ref} aria-invalid={invalid || rest["aria-invalid"] || undefined} className={cn(inputClass, className)} {...rest} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={cn(inputClass, "h-auto min-h-22 py-3 md:h-auto", className)} {...rest} />;
  },
);

/** An input with a grey unit box on the right (kg, pcs, bags). */
export function InputGroup({ suffix, children }: { suffix: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 [&>input]:rounded-r-none">
      {children}
      <span className="flex items-center rounded-r-[10px] border border-l-0 border-border-strong bg-surface-sunken px-3.5 font-medium text-ink-2">
        {suffix}
      </span>
    </div>
  );
}

/** − / + counter for counts typed with gloves on. Posts a plain number under `name`. */
export function Stepper({ name, defaultValue = 0, min = 0, max = Number.MAX_SAFE_INTEGER, step = 1, labels = { less: "Less", more: "More" }, id }: {
  name: string; defaultValue?: number; min?: number; max?: number; step?: number; labels?: { less: string; more: string }; id?: string;
}) {
  const [v, setV] = useState(defaultValue);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const btn = "flex size-12 flex-none items-center justify-center bg-surface-sunken text-ink disabled:text-ink-3 md:size-10";
  return (
    <div className="flex h-12 overflow-hidden rounded-[10px] border border-border-strong bg-surface md:h-10">
      <button type="button" aria-label={labels.less} className={btn} disabled={v <= min} onClick={() => setV(clamp(v - step))}><Minus size={20} aria-hidden /></button>
      <input id={id} name={name} inputMode="numeric" value={v}
        onChange={(e) => { const n = Number(e.target.value); if (!Number.isNaN(n)) setV(clamp(n)); }}
        className="w-full min-w-0 border-x border-line bg-surface text-center font-mono text-lg font-semibold text-ink focus:outline-none" />
      <button type="button" aria-label={labels.more} className={btn} disabled={v >= max} onClick={() => setV(clamp(v + step))}><Plus size={20} aria-hidden /></button>
    </div>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/button.test.tsx src/components/ui/field.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/button.tsx src/components/ui/field.tsx src/components/ui/button.test.tsx src/components/ui/field.test.tsx
git commit -m "feat(ui): Button and Field, Input, Textarea, InputGroup, Stepper"
git push
```

---

### Task 3: Choice — Checkbox, RadioGroup, Switch, OptionCards

**Files:**
- Create: `src/components/ui/choice.tsx`, `src/components/ui/choice.test.tsx`

**Interfaces:**
- Produces:
  - `<Checkbox name label defaultChecked? value? />` (posts `value`, default `"on"`, when ticked)
  - `<RadioGroup name options={{value,label,hint?}[]} defaultValue? label />`
  - `<Switch name label defaultChecked? />`
  - `<OptionCards name options={{value,label,hint?,tone?: "ok"|"warn"|"danger"|"info", icon?: React.ReactNode}[]} defaultValue? label />`

- [ ] **Step 1: Write the failing test** — `src/components/ui/choice.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Checkbox, OptionCards, RadioGroup, Switch } from "./choice";

const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);

describe("choice controls post real form values", () => {
  it("Checkbox: the whole row toggles it", async () => {
    render(<form data-testid="f"><Checkbox name="sealed" label="Bags sealed and dry" /></form>);
    expect(data().get("sealed")).toBeNull();
    await userEvent.click(screen.getByText("Bags sealed and dry"));
    expect(data().get("sealed")).toBe("on");
  });
  it("RadioGroup keeps a pre-filled value when untouched", () => {
    render(<form data-testid="f"><RadioGroup name="shift" label="Shift" defaultValue="B" options={[{ value: "A", label: "A" }, { value: "B", label: "B" }]} /></form>);
    expect(data().get("shift")).toBe("B");
  });
  it("Switch posts on when on", async () => {
    render(<form data-testid="f"><Switch name="print" label="Print label after saving" defaultChecked /></form>);
    expect(data().get("print")).toBe("on");
    await userEvent.click(screen.getByRole("switch"));
    expect(data().get("print")).toBeNull();
  });
  it("OptionCards: one choice, posted by value, word always visible", async () => {
    render(<form data-testid="f"><OptionCards name="result" label="QC result" options={[
      { value: "ACCEPT", label: "Accept", tone: "ok" }, { value: "RETURN", label: "Return", tone: "danger" }]} /></form>);
    await userEvent.click(screen.getByText("Return"));
    expect(data().get("result")).toBe("RETURN");
    expect(screen.getByText("Accept")).toBeVisible();
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/choice.test.tsx` → FAIL (module missing).

- [ ] **Step 3: Implement** — `src/components/ui/choice.tsx`

```tsx
"use client";

import { useId } from "react";
import { Checkbox as CheckboxP, RadioGroup as RadioP, Switch as SwitchP } from "radix-ui";
import { Check } from "lucide-react";
import { cn } from "./cn";

const row = "flex min-h-12 w-full cursor-pointer items-center gap-3 text-base text-ink md:min-h-10";

export function Checkbox({ name, label, defaultChecked, value = "on", disabled }: {
  name: string; label: React.ReactNode; defaultChecked?: boolean; value?: string; disabled?: boolean;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className={row}>
      <CheckboxP.Root id={id} name={name} value={value} defaultChecked={defaultChecked} disabled={disabled}
        className="flex size-[22px] flex-none items-center justify-center rounded-md border-2 border-border-strong bg-surface text-on-primary data-[state=checked]:border-primary data-[state=checked]:bg-primary">
        <CheckboxP.Indicator><Check size={16} strokeWidth={3} aria-hidden /></CheckboxP.Indicator>
      </CheckboxP.Root>
      <span>{label}</span>
    </label>
  );
}

export function RadioGroup({ name, label, options, defaultValue, disabled }: {
  name: string; label: string; options: { value: string; label: React.ReactNode; hint?: React.ReactNode }[]; defaultValue?: string; disabled?: boolean;
}) {
  const base = useId();
  return (
    <RadioP.Root name={name} defaultValue={defaultValue} disabled={disabled} aria-label={label} className="flex flex-col">
      {options.map((o) => {
        const id = `${base}-${o.value}`;
        return (
          <label key={o.value} htmlFor={id} className={row}>
            <RadioP.Item id={id} value={o.value}
              className="flex size-[22px] flex-none items-center justify-center rounded-full border-2 border-border-strong bg-surface data-[state=checked]:border-primary">
              <RadioP.Indicator className="size-2.5 rounded-full bg-primary" />
            </RadioP.Item>
            <span className="flex flex-col">{o.label}{o.hint && <span className="text-sm text-ink-3">{o.hint}</span>}</span>
          </label>
        );
      })}
    </RadioP.Root>
  );
}

export function Switch({ name, label, defaultChecked, disabled }: { name: string; label: React.ReactNode; defaultChecked?: boolean; disabled?: boolean }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cn(row, "justify-between")}>
      <span>{label}</span>
      <SwitchP.Root id={id} name={name} defaultChecked={defaultChecked} disabled={disabled}
        className="relative h-[26px] w-11 flex-none rounded-full bg-border-strong data-[state=checked]:bg-primary">
        <SwitchP.Thumb className="block size-5 translate-x-[3px] rounded-full bg-surface transition-transform data-[state=checked]:translate-x-[21px] data-[state=checked]:bg-on-primary" />
      </SwitchP.Root>
    </label>
  );
}

const TONE_ON = {
  ok: "peer-checked:border-ok-ink peer-checked:bg-ok-bg peer-checked:text-ok-ink",
  warn: "peer-checked:border-warn-ink peer-checked:bg-warn-bg peer-checked:text-warn-ink",
  danger: "peer-checked:border-danger-ink peer-checked:bg-danger-bg peer-checked:text-danger-ink",
  info: "peer-checked:border-primary peer-checked:bg-primary-soft peer-checked:text-ink",
} as const;

/** Big cards for the 2–4 way decision a screen exists for (QC: Accept / Accept part / Return). Native radios underneath. */
export function OptionCards({ name, label, options, defaultValue, required }: {
  name: string; label: string; defaultValue?: string; required?: boolean;
  options: { value: string; label: React.ReactNode; hint?: React.ReactNode; tone?: keyof typeof TONE_ON; icon?: React.ReactNode }[];
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
        {options.map((o) => (
          <label key={o.value} className="relative min-w-0 cursor-pointer">
            <input type="radio" name={name} value={o.value} defaultChecked={defaultValue === o.value} required={required} className="peer sr-only" />
            <span className={cn(
              "flex min-h-16 items-center gap-3 rounded-[10px] border-2 border-line bg-surface p-3 font-semibold text-ink sm:min-h-22 sm:flex-col sm:justify-center sm:text-center",
              "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus",
              TONE_ON[o.tone ?? "info"])}>
              {o.icon}
              <span className="flex flex-col">{o.label}{o.hint && <span className="text-sm font-normal opacity-90">{o.hint}</span>}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/choice.test.tsx` → PASS. If Radix's hidden input is missing in jsdom, make sure the controls are inside a `<form>` (Radix renders its form input only inside one).

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/choice.tsx src/components/ui/choice.test.tsx
git commit -m "feat(ui): Checkbox, RadioGroup, Switch and OptionCards"
git push
```

---

### Task 4: Sheet, OptionList and Select (dropdown on laptop, bottom sheet on phone)

**Files:**
- Modify: `vitest.setup.ts` (browser stubs for jsdom)
- Create: `src/components/ui/sheet.tsx`, `src/components/ui/option-list.tsx`, `src/components/ui/use-invalid.ts`, `src/components/ui/select.tsx`, `src/components/ui/select.test.tsx`

**Interfaces:**
- Consumes: `useIsPhone()` (Task 0), `inputClass` (Task 2), `cn`.
- Produces:
  - `type Option = { value: string; label: string; hint?: string; disabled?: boolean; group?: string }`
  - `<Sheet open onOpenChange title children footer? />`
  - `<OptionList options value onPick(value) mode: "menu"|"sheet" search?: { value: string; onChange(v): void; placeholder: string } empty?: React.ReactNode footer?: React.ReactNode />`
  - `useInvalid(ref: RefObject<HTMLInputElement|null>): boolean` — true while the hidden input has `aria-invalid="true"`
  - `<Select name label options defaultValue? placeholder required? id? onChange?(value) />`

- [ ] **Step 1: jsdom stubs** — append to `vitest.setup.ts`:

```ts
if (typeof window !== "undefined") {
  // Tests switch the layout with: (globalThis as any).__IS_PHONE = true
  window.matchMedia = (query: string) => ({
    matches: Boolean((globalThis as { __IS_PHONE?: boolean }).__IS_PHONE) && query.includes("max-width"),
    media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  });
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= function () {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
}
```

- [ ] **Step 2: Write the failing test** — `src/components/ui/select.test.tsx`

```tsx
// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Select } from "./select";

const STORES = [
  { value: "RM", label: "RM store", hint: "14 bins" },
  { value: "REGRIND", label: "Regrind store" },
  { value: "FG", label: "FG store and a very long name that must not push the page sideways on a phone" },
];
const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);
afterEach(() => { (globalThis as { __IS_PHONE?: boolean }).__IS_PHONE = false; });

describe.each([["laptop", false], ["phone", true]])("Select on %s", (_, phone) => {
  it("posts the picked value", async () => {
    (globalThis as { __IS_PHONE?: boolean }).__IS_PHONE = phone;
    render(<form data-testid="f"><Select name="store" label="Move to store" placeholder="Pick a store" options={STORES} /></form>);
    await userEvent.click(screen.getByRole("combobox", { name: /Move to store/ }));
    await userEvent.click(await screen.findByRole("option", { name: /Regrind store/ }));
    expect(data().get("store")).toBe("REGRIND");
    expect(screen.getByRole("combobox")).toHaveTextContent("Regrind store");
  });
});

describe("Select", () => {
  it("posts a pre-filled value untouched", () => {
    render(<form data-testid="f"><Select name="store" label="Store" options={STORES} defaultValue="FG" /></form>);
    expect(data().get("store")).toBe("FG");
  });
  it("turns red when the form marks its hidden input invalid", async () => {
    render(<form data-testid="f"><Select name="store" label="Store" options={STORES} /></form>);
    const hidden = document.querySelector('input[name="store"]')!;
    await act(async () => { hidden.setAttribute("aria-invalid", "true"); });
    expect(screen.getByRole("combobox")).toHaveAttribute("data-invalid", "true");
  });
  it("keeps a long label from widening the trigger", async () => {
    render(<form data-testid="f"><Select name="store" label="Store" options={STORES} defaultValue="FG" /></form>);
    expect(screen.getByRole("combobox").querySelector("span")).toHaveClass("truncate");
  });
});
```

- [ ] **Step 3: Run** — `npx vitest run src/components/ui/select.test.tsx` → FAIL (module missing).

- [ ] **Step 4: Implement**

`src/components/ui/sheet.tsx`:

```tsx
"use client";

import { Drawer } from "vaul";

/** Bottom sheet for phones: drag handle, title, scrolling body, optional footer pinned at the bottom. */
export function Sheet({ open, onOpenChange, title, children, footer }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; children: React.ReactNode; footer?: React.ReactNode;
}) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <Drawer.Content aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-2xl bg-surface text-ink shadow-md outline-none">
          <Drawer.Handle className="mx-auto mb-3 mt-2 h-1 w-10 rounded-full bg-border-strong" />
          <Drawer.Title className="px-4 pb-2 text-xl font-semibold">{title}</Drawer.Title>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
          {footer && <div className="border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
```

`src/components/ui/use-invalid.ts`:

```ts
"use client";
import { useEffect, useState, type RefObject } from "react";

/** <Form> marks fields with aria-invalid; custom pickers mirror their hidden input's mark onto the visible trigger. */
export function useInvalid(ref: RefObject<HTMLInputElement | null>): boolean {
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBad(el.getAttribute("aria-invalid") === "true");
    read();
    const obs = new MutationObserver(read);
    obs.observe(el, { attributes: true, attributeFilter: ["aria-invalid"] });
    return () => obs.disconnect();
  }, [ref]);
  return bad;
}
```

`src/components/ui/option-list.tsx`:

```tsx
"use client";

import { Command } from "cmdk";
import { Check, Search } from "lucide-react";
import { cn } from "./cn";

export type Option = { value: string; label: string; hint?: string; disabled?: boolean; group?: string };

/** The list inside Select and Combobox. cmdk gives arrow keys, Enter and type-to-jump. `menu` rows are 44px, `sheet` rows 56px with radios. */
export function OptionList({ options, value, onPick, mode, search, empty, footer, label }: {
  options: Option[]; value: string; onPick: (value: string) => void; mode: "menu" | "sheet"; label: string;
  search?: { value: string; onChange: (v: string) => void; placeholder: string };
  empty?: React.ReactNode; footer?: React.ReactNode;
}) {
  const groups = [...new Set(options.map((o) => o.group ?? ""))];
  return (
    <Command label={label} shouldFilter={!search} loop className="flex flex-col outline-none" autoFocus={!search} tabIndex={-1}>
      {search && (
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={18} className="text-ink-3" aria-hidden />
          <Command.Input autoFocus value={search.value} onValueChange={search.onChange} placeholder={search.placeholder}
            className="h-12 w-full min-w-0 bg-transparent text-base text-ink placeholder:text-ink-3 focus:outline-none" />
        </div>
      )}
      <Command.List className={cn("overflow-y-auto p-1", mode === "menu" && "max-h-72")}>
        {empty && <Command.Empty className="px-3 py-6 text-center text-sm text-ink-3">{empty}</Command.Empty>}
        {groups.map((g) => (
          <Command.Group key={g} heading={g || undefined}
            className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.04em] [&_[cmdk-group-heading]]:text-ink-3">
            {options.filter((o) => (o.group ?? "") === g).map((o) => {
              const on = o.value === value;
              return (
                <Command.Item key={o.value} value={`${o.label} ${o.value}`} disabled={o.disabled} onSelect={() => onPick(o.value)}
                  role="option" aria-selected={on}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-md px-3 text-ink data-[selected=true]:bg-primary-soft data-[disabled=true]:cursor-not-allowed data-[disabled=true]:text-ink-3",
                    mode === "menu" ? "min-h-11 py-2" : "min-h-14 border-b border-line last:border-b-0")}>
                  {mode === "sheet" && (
                    <span aria-hidden className={cn("flex size-[22px] flex-none items-center justify-center rounded-full border-2", on ? "border-primary" : "border-border-strong")}>
                      {on && <span className="size-2.5 rounded-full bg-primary" />}
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{o.label}</span>
                    {o.hint && <span className="truncate text-sm text-ink-3">{o.hint}</span>}
                  </span>
                  {mode === "menu" && on && <Check size={18} className="flex-none text-primary-ink" aria-hidden />}
                </Command.Item>
              );
            })}
          </Command.Group>
        ))}
      </Command.List>
      {footer && <div className="border-t border-line p-1">{footer}</div>}
    </Command>
  );
}
```

`src/components/ui/select.tsx`:

```tsx
"use client";

import { useId, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { ChevronDown } from "lucide-react";
import { cn } from "./cn";
import { inputClass } from "./field";
import { OptionList, type Option } from "./option-list";
import { Sheet } from "./sheet";
import { useInvalid } from "./use-invalid";
import { useIsPhone } from "./use-is-phone";

export type { Option };

/** Pick one of a short list. Laptop: dropdown under the field. Phone: bottom sheet with big rows. Posts `name` via a hidden input. */
export function Select({ name, label, options, defaultValue = "", placeholder = "", required, id, onChange, showLabel = true }: {
  name: string; label: string; options: Option[]; defaultValue?: string; placeholder?: string; required?: boolean; id?: string;
  onChange?: (value: string) => void; showLabel?: boolean;
}) {
  const auto = useId();
  const triggerId = id ?? auto;
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const hidden = useRef<HTMLInputElement>(null);
  const invalid = useInvalid(hidden);
  const phone = useIsPhone();
  const picked = options.find((o) => o.value === value);
  const pick = (v: string) => {
    setValue(v); setOpen(false); onChange?.(v);
    hidden.current?.removeAttribute("aria-invalid");
  };

  const trigger = (
    <button id={triggerId} type="button" role="combobox" aria-expanded={open} aria-haspopup="listbox" aria-label={showLabel ? undefined : label}
      data-invalid={invalid || undefined} onClick={phone ? () => setOpen(true) : undefined}
      className={cn(inputClass, "flex cursor-pointer items-center justify-between gap-2 text-left", invalid && "border-danger-ink bg-danger-bg")}>
      <span className={cn("truncate", !picked && "text-ink-3")}>{picked?.label ?? placeholder}</span>
      <ChevronDown size={20} className="flex-none text-ink-3" aria-hidden />
    </button>
  );
  const list = (mode: "menu" | "sheet") => <OptionList label={label} options={options} value={value} onPick={pick} mode={mode} />;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {showLabel && <label htmlFor={triggerId} className="text-sm font-medium text-ink-2">{label}{required && <span className="text-danger-ink" aria-hidden> *</span>}</label>}
      <input ref={hidden} type="hidden" name={name} value={value} required={required} />
      {phone ? (
        <>
          {trigger}
          <Sheet open={open} onOpenChange={setOpen} title={label}>{list("sheet")}</Sheet>
        </>
      ) : (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>{trigger}</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="start" sideOffset={6}
              className="z-50 w-[var(--radix-popover-trigger-width)] min-w-56 rounded-[10px] border border-line bg-surface text-ink shadow-md">
              {list("menu")}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Run** — `npx vitest run src/components/ui/select.test.tsx` → PASS (both laptop and phone cases).

- [ ] **Step 6: Commit and push**

```bash
git add vitest.setup.ts src/components/ui/sheet.tsx src/components/ui/use-invalid.ts src/components/ui/option-list.tsx src/components/ui/select.tsx src/components/ui/select.test.tsx
git commit -m "feat(ui): Select with dropdown on laptop and bottom sheet on phone"
git push
```

---

### Task 5: Combobox (search and pick)

**Files:**
- Create: `src/components/ui/combobox.tsx`, `src/components/ui/combobox.test.tsx`

**Interfaces:**
- Consumes: `OptionList`, `Option`, `Sheet`, `useInvalid`, `useIsPhone`, `inputClass`.
- Produces: `<Combobox name label options defaultValue? placeholder searchPlaceholder emptyText recent?: string[] recentLabel? allLabel? create?: { label: (query: string) => string; onCreate: (query: string) => void } required? onChange? />`

- [ ] **Step 1: Write the failing test** — `src/components/ui/combobox.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Combobox } from "./combobox";

const MATERIALS = [
  { value: "m1", label: "PP grey granules H110MA", hint: "RM-PP-0012 · 1,240 kg" },
  { value: "m2", label: "ABS natural", hint: "RM-ABS-0004" },
  { value: "m3", label: "PP black masterbatch", hint: "RM-MB-0031" },
];
const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);

describe("Combobox", () => {
  it("finds by any part of the name or code and posts the value", async () => {
    render(<form data-testid="f"><Combobox name="itemId" label="Material" options={MATERIALS} placeholder="Pick a material"
      searchPlaceholder="Type name or code" emptyText="No material matches" /></form>);
    await userEvent.click(screen.getByRole("combobox", { name: /Material/ }));
    await userEvent.type(screen.getByPlaceholderText("Type name or code"), "MB-0031");
    expect(screen.queryByRole("option", { name: /ABS natural/ })).toBeNull();
    await userEvent.click(screen.getByRole("option", { name: /PP black masterbatch/ }));
    expect(data().get("itemId")).toBe("m3");
  });
  it("lists recent picks first", async () => {
    render(<form data-testid="f"><Combobox name="itemId" label="Material" options={MATERIALS} recent={["m2"]} recentLabel="Recent" allLabel="All"
      placeholder="Pick" searchPlaceholder="Type" emptyText="None" /></form>);
    await userEvent.click(screen.getByRole("combobox"));
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("ABS natural");
  });
  it("offers Add new with what was typed", async () => {
    const onCreate = vi.fn();
    render(<form data-testid="f"><Combobox name="itemId" label="Material" options={MATERIALS} placeholder="Pick" searchPlaceholder="Type"
      emptyText="None" create={{ label: (q) => `Add new material "${q}"`, onCreate }} /></form>);
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.type(screen.getByPlaceholderText("Type"), "PC clear");
    await userEvent.click(screen.getByRole("button", { name: 'Add new material "PC clear"' }));
    expect(onCreate).toHaveBeenCalledWith("PC clear");
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/combobox.test.tsx` → FAIL.

- [ ] **Step 3: Implement** — `src/components/ui/combobox.tsx`

```tsx
"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { ChevronDown, Plus } from "lucide-react";
import { cn } from "./cn";
import { inputClass } from "./field";
import { OptionList, type Option } from "./option-list";
import { Sheet } from "./sheet";
import { useInvalid } from "./use-invalid";
import { useIsPhone } from "./use-is-phone";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Search-and-pick for long lists (materials, parts, suppliers, lots). Matches any part of the label, value or hint. */
export function Combobox({ name, label, options, defaultValue = "", placeholder, searchPlaceholder, emptyText, recent = [],
  recentLabel = "Recent", allLabel = "All", create, required, onChange }: {
  name: string; label: string; options: Option[]; defaultValue?: string; placeholder: string; searchPlaceholder: string; emptyText: string;
  recent?: string[]; recentLabel?: string; allLabel?: string; required?: boolean; onChange?: (value: string) => void;
  create?: { label: (query: string) => string; onCreate: (query: string) => void };
}) {
  const id = useId();
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const hidden = useRef<HTMLInputElement>(null);
  const invalid = useInvalid(hidden);
  const phone = useIsPhone();
  const picked = options.find((o) => o.value === value);

  const shown = useMemo(() => {
    const words = norm(q).split(" ").filter(Boolean);
    const hit = (o: Option) => words.every((w) => norm(`${o.label} ${o.value} ${o.hint ?? ""}`).includes(w));
    const matches = options.filter(hit);
    if (words.length || recent.length === 0) return matches;
    const rec = recent.map((v) => matches.find((o) => o.value === v)).filter((o): o is Option => !!o);
    return [...rec.map((o) => ({ ...o, group: recentLabel })), ...matches.filter((o) => !recent.includes(o.value)).map((o) => ({ ...o, group: allLabel }))];
  }, [q, options, recent, recentLabel, allLabel]);

  const pick = (v: string) => { setValue(v); setOpen(false); setQ(""); onChange?.(v); hidden.current?.removeAttribute("aria-invalid"); };
  const footer = create && q.trim() ? (
    <button type="button" onClick={() => { create.onCreate(q.trim()); setOpen(false); }}
      className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left font-semibold text-primary-ink hover:bg-primary-soft">
      <Plus size={18} aria-hidden />{create.label(q.trim())}
    </button>
  ) : undefined;
  const list = (mode: "menu" | "sheet") => (
    <OptionList label={label} options={shown} value={value} onPick={pick} mode={mode} empty={emptyText} footer={footer}
      search={{ value: q, onChange: setQ, placeholder: searchPlaceholder }} />
  );
  const trigger = (
    <button id={id} type="button" role="combobox" aria-expanded={open} aria-haspopup="listbox" data-invalid={invalid || undefined}
      onClick={phone ? () => setOpen(true) : undefined}
      className={cn(inputClass, "flex cursor-pointer items-center justify-between gap-2 text-left", invalid && "border-danger-ink bg-danger-bg")}>
      <span className={cn("truncate", !picked && "text-ink-3")}>{picked?.label ?? placeholder}</span>
      <ChevronDown size={20} className="flex-none text-ink-3" aria-hidden />
    </button>
  );

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink-2">{label}{required && <span className="text-danger-ink" aria-hidden> *</span>}</label>
      <input ref={hidden} type="hidden" name={name} value={value} required={required} />
      {phone ? (
        <>{trigger}<Sheet open={open} onOpenChange={setOpen} title={label}>{list("sheet")}</Sheet></>
      ) : (
        <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
          <Popover.Trigger asChild>{trigger}</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="start" sideOffset={6}
              className="z-50 w-[max(var(--radix-popover-trigger-width),20rem)] max-w-[calc(100vw-2rem)] rounded-[10px] border border-line bg-surface text-ink shadow-md">
              {list("menu")}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/combobox.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/combobox.tsx src/components/ui/combobox.test.tsx
git commit -m "feat(ui): Combobox with search, recent picks and add-new"
git push
```

---

### Task 6: DatePicker and ShiftPicker

**Files:**
- Create: `src/components/ui/date-picker.tsx`, `src/components/ui/date-picker.test.tsx`

**Interfaces:**
- Consumes: `Sheet`, `useIsPhone`, `useInvalid`, `inputClass`, `RadioGroup` is NOT used (segmented look instead).
- Produces:
  - `formatDate(iso: string, locale?: string): string` → `"12 Dec 2026"`
  - `addDays(iso: string, n: number): string`, `todayIso(): string` (local date, not UTC)
  - `<DatePicker name label defaultValue? (yyyy-mm-dd) placeholder quick?: { label: string; days: number }[] min? max? required? labels={{prev,next}} />`
  - `<ShiftPicker name label shifts={{ value: string; label: string; hint: string }[]} defaultValue? />`

- [ ] **Step 1: Write the failing test** — `src/components/ui/date-picker.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { addDays, DatePicker, formatDate, ShiftPicker, todayIso } from "./date-picker";

const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);

describe("dates", () => {
  it("formats the factory way", () => { expect(formatDate("2026-12-12")).toBe("12 Dec 2026"); });
  it("adds days across a month end", () => { expect(addDays("2026-12-31", 1)).toBe("2027-01-01"); });
});

describe("DatePicker", () => {
  it("posts yyyy-mm-dd from a quick chip", async () => {
    render(<form data-testid="f"><DatePicker name="day" label="Received on" placeholder="Pick a day" quick={[{ label: "Yesterday", days: -1 }]} /></form>);
    await userEvent.click(screen.getByRole("button", { name: /Received on/ }));
    await userEvent.click(screen.getByRole("button", { name: "Yesterday" }));
    expect(data().get("day")).toBe(addDays(todayIso(), -1));
  });
  it("posts a pre-filled value and shows it in words", () => {
    render(<form data-testid="f"><DatePicker name="day" label="Received on" placeholder="Pick" defaultValue="2026-12-12" /></form>);
    expect(data().get("day")).toBe("2026-12-12");
    expect(screen.getByRole("button", { name: /Received on/ })).toHaveTextContent("12 Dec 2026");
  });
  it("picks a day from the month grid", async () => {
    render(<form data-testid="f"><DatePicker name="day" label="Received on" placeholder="Pick" defaultValue="2026-12-12" /></form>);
    await userEvent.click(screen.getByRole("button", { name: /Received on/ }));
    await userEvent.click(screen.getByRole("button", { name: "3 Dec 2026" }));
    expect(data().get("day")).toBe("2026-12-03");
  });
});

describe("ShiftPicker", () => {
  it("posts the shift", async () => {
    render(<form data-testid="f"><ShiftPicker name="shift" label="Shift" shifts={[
      { value: "A", label: "A", hint: "6 am – 2 pm" }, { value: "B", label: "B", hint: "2 pm – 10 pm" }]} /></form>);
    await userEvent.click(screen.getByRole("radio", { name: /B/ }));
    expect(data().get("shift")).toBe("B");
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/date-picker.test.tsx` → FAIL.

- [ ] **Step 3: Implement** — `src/components/ui/date-picker.tsx`

```tsx
"use client";

import { useId, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "./cn";
import { inputClass } from "./field";
import { Sheet } from "./sheet";
import { useInvalid } from "./use-invalid";
import { useIsPhone } from "./use-is-phone";

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };

export const todayIso = () => toIso(new Date());
export const addDays = (iso: string, n: number) => { const d = fromIso(iso); d.setDate(d.getDate() + n); return toIso(d); };
export const formatDate = (iso: string, locale = "en-GB") =>
  fromIso(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });

function Month({ value, onPick, min, max, labels }: { value: string; onPick: (iso: string) => void; min?: string; max?: string; labels: { prev: string; next: string } }) {
  const [view, setView] = useState(() => { const d = fromIso(value || todayIso()); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const first = (view.getDay() + 6) % 7; // Monday first
  const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const today = todayIso();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => toIso(new Date(view.getFullYear(), view.getMonth(), i + 1)))];
  const move = (n: number) => setView(new Date(view.getFullYear(), view.getMonth() + n, 1));
  return (
    <div className="w-full max-w-80">
      <div className="mb-2 flex items-center justify-between font-semibold">
        <button type="button" aria-label={labels.prev} onClick={() => move(-1)} className="flex size-10 items-center justify-center rounded-md hover:bg-surface-sunken"><ChevronLeft size={20} aria-hidden /></button>
        {view.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
        <button type="button" aria-label={labels.next} onClick={() => move(1)} className="flex size-10 items-center justify-center rounded-md hover:bg-surface-sunken"><ChevronRight size={20} aria-hidden /></button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-sm">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} aria-hidden className="py-1 text-xs font-semibold text-ink-3">{d}</span>)}
        {cells.map((iso, i) => iso ? (
          <button key={iso} type="button" aria-label={formatDate(iso)} aria-pressed={iso === value}
            disabled={(min && iso < min) || (max && iso > max) || undefined} onClick={() => onPick(iso)}
            className={cn("h-10 rounded-md disabled:text-ink-3 disabled:opacity-60",
              iso === value ? "bg-primary font-semibold text-on-primary" : "hover:bg-surface-sunken",
              iso === today && iso !== value && "ring-1 ring-inset ring-border-strong")}>
            {Number(iso.slice(8))}
          </button>
        ) : <span key={`b${i}`} />)}
      </div>
    </div>
  );
}

export function DatePicker({ name, label, defaultValue = "", placeholder, quick = [], min, max, required, labels = { prev: "Previous month", next: "Next month" } }: {
  name: string; label: string; defaultValue?: string; placeholder: string; quick?: { label: string; days: number }[];
  min?: string; max?: string; required?: boolean; labels?: { prev: string; next: string };
}) {
  const id = useId();
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const hidden = useRef<HTMLInputElement>(null);
  const invalid = useInvalid(hidden);
  const phone = useIsPhone();
  const pick = (iso: string) => { setValue(iso); setOpen(false); hidden.current?.removeAttribute("aria-invalid"); };
  const body = (
    <div className="flex flex-col gap-2">
      <Month value={value} onPick={pick} min={min} max={max} labels={labels} />
      {quick.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {quick.map((q) => (
            <button key={q.label} type="button" onClick={() => pick(addDays(todayIso(), q.days))}
              className="min-h-9 rounded-full border border-border-strong bg-surface px-3 text-sm font-medium text-ink">{q.label}</button>
          ))}
        </div>
      )}
    </div>
  );
  const trigger = (
    <button id={id} type="button" aria-haspopup="dialog" aria-expanded={open} data-invalid={invalid || undefined}
      onClick={phone ? () => setOpen(true) : undefined}
      className={cn(inputClass, "flex cursor-pointer items-center justify-between gap-2 text-left", invalid && "border-danger-ink bg-danger-bg")}>
      <span className={cn("truncate", !value && "text-ink-3")}>{value ? formatDate(value) : placeholder}</span>
      <CalendarDays size={20} className="flex-none text-ink-3" aria-hidden />
    </button>
  );
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink-2">{label}{required && <span className="text-danger-ink" aria-hidden> *</span>}</label>
      <input ref={hidden} type="hidden" name={name} value={value} required={required} />
      {phone ? (
        <>{trigger}<Sheet open={open} onOpenChange={setOpen} title={label}>{body}</Sheet></>
      ) : (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>{trigger}</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="start" sideOffset={6} className="z-50 rounded-[10px] border border-line bg-surface p-3 text-ink shadow-md">{body}</Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

/** A / B / C as one row of big segments; times come from plant settings via `shifts`. */
export function ShiftPicker({ name, label, shifts, defaultValue }: {
  name: string; label: string; shifts: { value: string; label: string; hint: string }[]; defaultValue?: string;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium text-ink-2">{label}</legend>
      <div className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
        {shifts.map((s) => (
          <label key={s.value} className="flex-1 cursor-pointer">
            <input type="radio" name={name} value={s.value} defaultChecked={defaultValue === s.value} className="peer sr-only" aria-label={`${s.label} ${s.hint}`} />
            <span className="flex min-h-12 flex-col items-center justify-center rounded-md px-2 text-center font-semibold text-ink-2 peer-checked:bg-surface peer-checked:text-ink peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-focus md:min-h-10">
              {s.label}<span className="text-xs font-normal text-ink-3">{s.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/date-picker.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/date-picker.tsx src/components/ui/date-picker.test.tsx
git commit -m "feat(ui): DatePicker with quick chips and ShiftPicker"
git push
```

---

### Task 7: StatusBadge, Alert, Toast, EmptyState, Skeleton

**Files:**
- Create: `src/components/ui/status.tsx`, `src/components/ui/status.test.tsx`

**Interfaces:**
- Produces:
  - `type Tone = "ok" | "warn" | "danger" | "info" | "neutral"`
  - `<StatusBadge tone children icon?: LucideIcon size?: "md"|"lg" />` — default icon per tone (ok CheckCircle2, warn Clock, danger XCircle, info Info, neutral FileText)
  - `<Alert tone title children? action?: React.ReactNode icon? />` (role="alert" for danger, "status" otherwise)
  - `<Toast message action?: { label: string; onClick(): void } durationMs=5000 onDone? />` (role="status", fixed bottom)
  - `<EmptyState icon title children? action? />`, `<Skeleton className />`

- [ ] **Step 1: Write the failing test** — `src/components/ui/status.test.tsx`

```tsx
// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Alert, StatusBadge, Toast } from "./status";

describe("status", () => {
  it("a badge always has its word and an icon", () => {
    const { container } = render(<StatusBadge tone="danger">Rejected</StatusBadge>);
    expect(screen.getByText("Rejected")).toBeInTheDocument();
    expect(container.querySelector("svg")).not.toBeNull();
  });
  it("a danger alert is announced", () => {
    render(<Alert tone="danger" title="This lot is already issued">Scan another lot.</Alert>);
    expect(screen.getByRole("alert")).toHaveTextContent("This lot is already issued");
  });
  it("a toast goes away by itself", () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(<Toast message="Moved 1,500 kg" onDone={onDone} />);
    expect(screen.getByRole("status")).toHaveTextContent("Moved 1,500 kg");
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onDone).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/status.test.tsx` → FAIL.

- [ ] **Step 3: Implement** — `src/components/ui/status.tsx`

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, FileText, Info, XCircle, AlertTriangle, type LucideIcon } from "lucide-react";
import { cn } from "./cn";

export type Tone = "ok" | "warn" | "danger" | "info" | "neutral";

export const TONE_CLASS: Record<Tone, string> = {
  ok: "bg-ok-bg text-ok-ink",
  warn: "bg-warn-bg text-warn-ink",
  danger: "bg-danger-bg text-danger-ink",
  info: "bg-info-bg text-info-ink",
  neutral: "bg-surface-sunken text-ink-2",
};
const TONE_ICON: Record<Tone, LucideIcon> = { ok: CheckCircle2, warn: Clock, danger: XCircle, info: Info, neutral: FileText };

/** One or two words of state, always with an icon. Colours mean status only. */
export function StatusBadge({ tone, children, icon, size = "md" }: { tone: Tone; children: React.ReactNode; icon?: LucideIcon; size?: "md" | "lg" }) {
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-md font-semibold", TONE_CLASS[tone],
      size === "lg" ? "px-3 py-1.5 text-base" : "px-2 py-0.5 text-sm")}>
      <Icon size={size === "lg" ? 20 : 16} aria-hidden className="flex-none" />
      <span className="truncate">{children}</span>
    </span>
  );
}

export function Alert({ tone, title, children, action, icon }: { tone: Exclude<Tone, "neutral">; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; icon?: LucideIcon }) {
  const Icon = icon ?? (tone === "warn" ? AlertTriangle : TONE_ICON[tone]);
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-[10px] px-4 py-3 text-[15px] leading-[22px]", TONE_CLASS[tone])}>
      <Icon size={20} aria-hidden className="mt-0.5 flex-none" />
      <div className="min-w-0 flex-1"><b className="block">{title}</b>{children}</div>
      {action && <div className="flex-none font-semibold underline">{action}</div>}
    </div>
  );
}

/** Confirms an action for a few seconds. Bottom of the screen on phone (above the tab bar), bottom-right on laptop. */
export function Toast({ message, action, durationMs = 5000, onDone }: { message: React.ReactNode; action?: { label: string; onClick: () => void }; durationMs?: number; onDone?: () => void }) {
  const [shown, setShown] = useState(true);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    // The timer starts once; a parent re-render (a new onDone function) must not restart it.
    const t = setTimeout(() => { setShown(false); done.current?.(); }, durationMs);
    return () => clearTimeout(t);
  }, [durationMs]);
  if (!shown) return null;
  return (
    <div role="status" className="fixed inset-x-4 bottom-24 z-50 flex items-center gap-3 rounded-[10px] bg-ink px-4 py-3 text-[15px] text-surface shadow-md md:inset-x-auto md:bottom-6 md:right-6 md:max-w-md">
      <CheckCircle2 size={20} aria-hidden className="flex-none" />
      <span className="min-w-0 flex-1">{message}</span>
      {action && <button type="button" onClick={action.onClick} className="font-semibold underline">{action.label}</button>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <span className="flex size-14 items-center justify-center rounded-[10px] bg-primary-soft text-primary-ink"><Icon size={24} aria-hidden /></span>
      <b>{title}</b>
      {children && <p className="max-w-sm text-sm text-ink-3">{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-md bg-surface-sunken", className)} />;
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/status.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/status.tsx src/components/ui/status.test.tsx
git commit -m "feat(ui): StatusBadge, Alert, Toast, EmptyState, Skeleton"
git push
```

---

### Task 8: Dialog and Drawer

**Files:**
- Create: `src/components/ui/overlay.tsx`, `src/components/ui/overlay.test.tsx`

**Interfaces:**
- Produces:
  - `<Dialog open onOpenChange title description? children? actions: React.ReactNode />` — centred card; on phone it is still centred (short confirms only)
  - `<Drawer open onOpenChange overline? title children footer? closeLabel="Close" />` — right panel ≥ 768px, full screen below

- [ ] **Step 1: Write the failing test** — `src/components/ui/overlay.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Dialog, Drawer } from "./overlay";

describe("overlays", () => {
  it("Dialog shows its question and actions", () => {
    render(<Dialog open onOpenChange={() => {}} title="Reject 500 pcs?" description="They go to the reject area." actions={<button>Reject 500</button>} />);
    expect(screen.getByRole("dialog", { name: "Reject 500 pcs?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject 500" })).toBeInTheDocument();
  });
  it("Drawer closes with its close button", async () => {
    const onOpenChange = vi.fn();
    render(<Drawer open onOpenChange={onOpenChange} overline="Machine" title="M-07 · 250T">Body</Drawer>);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/overlay.test.tsx` → FAIL.

- [ ] **Step 3: Implement** — `src/components/ui/overlay.tsx`

```tsx
"use client";

import { Dialog as D } from "radix-ui";
import { X } from "lucide-react";

export function Dialog({ open, onOpenChange, title, description, children, actions }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: React.ReactNode; children?: React.ReactNode; actions: React.ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <D.Content aria-describedby={description ? undefined : undefined}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-surface px-4 pb-4 pt-6 text-ink shadow-md">
          <D.Title className="text-xl font-semibold">{title}</D.Title>
          {description && <D.Description className="mt-1 text-sm text-ink-3">{description}</D.Description>}
          {children && <div className="mt-3">{children}</div>}
          <div className="mt-4 flex gap-2 [&>*]:flex-1">{actions}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function Drawer({ open, onOpenChange, overline, title, children, footer, closeLabel = "Close" }: {
  open: boolean; onOpenChange: (o: boolean) => void; overline?: string; title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; closeLabel?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 hidden bg-scrim md:block" />
        <D.Content aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col bg-surface text-ink shadow-md md:inset-y-0 md:left-auto md:right-0 md:w-[min(440px,92vw)]">
          <div className="flex items-start justify-between gap-3 border-b border-line p-4">
            <div className="min-w-0">
              {overline && <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{overline}</div>}
              <D.Title className="truncate font-mono text-xl font-semibold">{title}</D.Title>
            </div>
            <D.Close aria-label={closeLabel} className="flex size-12 flex-none items-center justify-center rounded-full text-ink-2 hover:bg-surface-sunken md:size-10"><X size={20} aria-hidden /></D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/overlay.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/overlay.tsx src/components/ui/overlay.test.tsx
git commit -m "feat(ui): Dialog and Drawer"
git push
```

---

### Task 9: DataTable (table on laptop, cards on phone)

**Files:**
- Create: `src/components/ui/data-table.tsx`, `src/components/ui/data-table.test.tsx`

**Interfaces:**
- Consumes: `cn`, `Checkbox` look (own markup here, not the Radix one, because rows need controlled state), `buttonClass`.
- Produces:

```ts
export type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  align?: "left" | "right";
  mono?: boolean;
  /** Where the column goes on the phone card. "title" = big line, "badge" = top-right, "meta" = small line; omitted = hidden on phone. */
  card?: "code" | "title" | "badge" | "meta";
  sortable?: boolean;
};
export type BulkAction = { label: string; icon?: React.ReactNode; onRun: (ids: string[]) => void; primary?: boolean };
export function DataTable<T>(props: {
  rows: T[]; rowId: (row: T) => string; columns: Column<T>[]; caption: string;
  onOpen?: (row: T) => void;            // tap a card / click a row
  selectable?: boolean; bulk?: BulkAction[];
  labels: { selected: (n: number) => string; clear: string; selectAll: string; selectRow: (id: string) => string };
  sort?: { key: string; dir: "asc" | "desc"; onSort: (key: string) => void };
  toolbar?: React.ReactNode;            // search box, filter chips (page supplies)
  footer?: React.ReactNode;             // pager (page supplies)
  empty?: React.ReactNode;
}): React.JSX.Element;
export function Pager(props: { from: number; to: number; total: number; prevHref?: string; nextHref?: string; labels: { of: string; prev: string; next: string } }): React.JSX.Element;
```

Both the table and the card list are rendered; CSS shows one (`hidden md:block` / `md:hidden`), so it needs no JavaScript to choose and the server HTML is right on both screens.

- [ ] **Step 1: Write the failing test** — `src/components/ui/data-table.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DataTable, type Column } from "./data-table";

type Lot = { id: string; lot: string; material: string; qty: string };
const ROWS: Lot[] = [
  { id: "1", lot: "RM-2412-0087", material: "PP grey granules", qty: "1,500 kg" },
  { id: "2", lot: "RM-2412-0086", material: "ABS natural", qty: "750 kg" },
];
const COLS: Column<Lot>[] = [
  { key: "lot", header: "Lot no.", cell: (r) => r.lot, mono: true, card: "code" },
  { key: "material", header: "Material", cell: (r) => r.material, card: "title" },
  { key: "qty", header: "Qty", cell: (r) => r.qty, align: "right", card: "meta" },
];
const LABELS = { selected: (n: number) => `${n} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };

describe("DataTable", () => {
  it("renders the same rows as a table and as phone cards", () => {
    render(<DataTable caption="Lots" rows={ROWS} rowId={(r) => r.id} columns={COLS} labels={LABELS} />);
    const table = screen.getByRole("table", { name: "Lots" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("list", { name: "Lots" }).querySelectorAll("li")).toHaveLength(2);
  });
  it("selecting rows shows the bulk bar and runs the action with the ids", async () => {
    const onRun = vi.fn();
    render(<DataTable caption="Lots" rows={ROWS} rowId={(r) => r.id} columns={COLS} labels={LABELS} selectable bulk={[{ label: "Move", onRun, primary: true }]} />);
    const table = screen.getByRole("table");
    await userEvent.click(within(table).getByRole("checkbox", { name: "Select 1" }));
    expect(screen.getAllByText("1 selected").length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Move" })[0]);
    expect(onRun).toHaveBeenCalledWith(["1"]);
  });
  it("select all ticks every row and Clear empties it", async () => {
    render(<DataTable caption="Lots" rows={ROWS} rowId={(r) => r.id} columns={COLS} labels={LABELS} selectable bulk={[{ label: "Move", onRun: () => {} }]} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getAllByText("2 selected").length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Clear" })[0]);
    expect(screen.queryByText("2 selected")).toBeNull();
  });
  it("shows the empty message when there are no rows", () => {
    render(<DataTable caption="Lots" rows={[]} rowId={(r: Lot) => r.id} columns={COLS} labels={LABELS} empty={<p>No lots match</p>} />);
    expect(screen.getAllByText("No lots match").length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/data-table.test.tsx` → FAIL.

- [ ] **Step 3: Implement** — `src/components/ui/data-table.tsx`

```tsx
"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Check, ChevronRight } from "lucide-react";
import { buttonClass } from "./button";
import { cn } from "./cn";

export type Column<T> = {
  key: string; header: string; cell: (row: T) => React.ReactNode; align?: "left" | "right"; mono?: boolean;
  card?: "code" | "title" | "badge" | "meta"; sortable?: boolean;
};
export type BulkAction = { label: string; icon?: React.ReactNode; onRun: (ids: string[]) => void; primary?: boolean };
type Labels = { selected: (n: number) => string; clear: string; selectAll: string; selectRow: (id: string) => string };

function Tick({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} onClick={(e) => { e.stopPropagation(); onToggle(); }}
      className="flex size-12 flex-none items-center justify-center md:size-10">
      <span className={cn("flex size-[22px] items-center justify-center rounded-md border-2", on ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface")}>
        {on && <Check size={16} strokeWidth={3} aria-hidden />}
      </span>
    </button>
  );
}

function BulkBar({ ids, bulk, labels, onClear }: { ids: string[]; bulk: BulkAction[]; labels: Labels; onClear: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 bg-ink px-3 py-2 text-surface">
      <b className="mr-auto">{labels.selected(ids.length)}</b>
      {bulk.map((a) => (
        <button key={a.label} type="button" onClick={() => a.onRun(ids)}
          className={cn(buttonClass({ variant: a.primary ? "primary" : "secondary", size: "sm" }), !a.primary && "border-ink-3 bg-transparent text-surface hover:bg-transparent")}>
          {a.icon}{a.label}
        </button>
      ))}
      <button type="button" onClick={onClear} className="min-h-10 px-2 underline">{labels.clear}</button>
    </div>
  );
}

export function DataTable<T>({ rows, rowId, columns, caption, onOpen, selectable = false, bulk = [], labels, sort, toolbar, footer, empty }: {
  rows: T[]; rowId: (row: T) => string; columns: Column<T>[]; caption: string; onOpen?: (row: T) => void;
  selectable?: boolean; bulk?: BulkAction[]; labels: Labels;
  sort?: { key: string; dir: "asc" | "desc"; onSort: (key: string) => void };
  toolbar?: React.ReactNode; footer?: React.ReactNode; empty?: React.ReactNode;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const allOn = rows.length > 0 && sel.length === rows.length;
  const byCard = (k: Column<T>["card"]) => columns.filter((c) => c.card === k);
  const bar = selectable && sel.length > 0 && bulk.length > 0 ? <BulkBar ids={sel} bulk={bulk} labels={labels} onClear={() => setSel([])} /> : null;

  return (
    <div className="min-w-0 overflow-hidden rounded-[10px] border border-line bg-surface">
      {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">{toolbar}</div>}

      {/* Laptop */}
      <div className="hidden md:block">
        {bar}
        <div className="overflow-x-auto">
          <table aria-label={caption} className="w-full border-collapse text-sm">
            <thead>
              <tr>
                {selectable && <th className="w-12 bg-surface-sunken px-1"><Tick on={allOn} label={labels.selectAll} onToggle={() => setSel(allOn ? [] : rows.map(rowId))} /></th>}
                {columns.map((c) => {
                  const sorted = sort?.key === c.key;
                  return (
                    <th key={c.key} scope="col" aria-sort={sorted ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                      className={cn("whitespace-nowrap border-b border-line bg-surface-sunken px-3 py-2.5 text-xs font-semibold uppercase tracking-[0.04em] text-ink-2",
                        c.align === "right" ? "text-right" : "text-left", sorted && "text-ink")}>
                      {c.sortable && sort ? (
                        <button type="button" onClick={() => sort.onSort(c.key)} className="inline-flex items-center gap-1 uppercase">
                          {c.header}{sorted && (sort.dir === "asc" ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />)}
                        </button>
                      ) : c.header}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const id = rowId(r);
                const on = sel.includes(id);
                return (
                  <tr key={id} onClick={onOpen ? () => onOpen(r) : undefined} className={cn("border-b border-line last:border-b-0", on && "bg-primary-soft", onOpen && "cursor-pointer hover:bg-surface-sunken")}>
                    {selectable && <td className="px-1"><Tick on={on} label={labels.selectRow(id)} onToggle={() => toggle(id)} /></td>}
                    {columns.map((c) => (
                      <td key={c.key} className={cn("h-10 whitespace-nowrap px-3", c.align === "right" && "text-right tabular-nums", c.mono && "font-mono font-medium")}>{c.cell(r)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Phone */}
      <ul aria-label={caption} className="md:hidden">
        {rows.map((r) => {
          const id = rowId(r);
          const on = sel.includes(id);
          return (
            <li key={id} onClick={onOpen ? () => onOpen(r) : undefined}
              className={cn("flex items-center gap-2 border-b border-line px-3 py-3", on && "bg-primary-soft", onOpen && "cursor-pointer")}>
              {selectable && <Tick on={on} label={labels.selectRow(id)} onToggle={() => toggle(id)} />}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-mono text-[15px] font-medium">{byCard("code").map((c) => <span key={c.key}>{c.cell(r)}</span>)}</span>
                  {byCard("badge").map((c) => <span key={c.key} className="flex-none">{c.cell(r)}</span>)}
                </div>
                {byCard("title").map((c) => <div key={c.key} className="mt-0.5 font-semibold [overflow-wrap:anywhere]">{c.cell(r)}</div>)}
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-3">
                  {byCard("meta").map((c) => <span key={c.key} className={cn(c.align === "right" && "font-medium text-ink-2 tabular-nums")}>{c.cell(r)}</span>)}
                </div>
              </div>
              {onOpen && <ChevronRight size={20} aria-hidden className="flex-none text-ink-3" />}
            </li>
          );
        })}
      </ul>
      <div className="md:hidden">{bar}</div>

      {rows.length === 0 && empty}
      {footer}
    </div>
  );
}

export function Pager({ from, to, total, prevHref, nextHref, labels }: { from: number; to: number; total: number; prevHref?: string; nextHref?: string; labels: { of: string; prev: string; next: string } }) {
  const link = (href: string | undefined, text: string) => href
    ? <Link href={href} scroll={false} className={buttonClass({ variant: "secondary", size: "sm" })}>{text}</Link>
    : <span aria-disabled className={cn(buttonClass({ variant: "secondary", size: "sm" }), "pointer-events-none opacity-50")}>{text}</span>;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-sm text-ink-3">
      <span>{from}–{to} {labels.of} {total}</span>
      <span className="flex gap-2">{link(prevHref, labels.prev)}{link(nextHref, labels.next)}</span>
    </div>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/data-table.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/data-table.tsx src/components/ui/data-table.test.tsx
git commit -m "feat(ui): DataTable with bulk actions, table on laptop and cards on phone"
git push
```

---

### Task 10: StatTile, ProgressBar, Money, History

**Files:**
- Create: `src/components/ui/data.tsx`, `src/components/ui/data.test.tsx`

**Interfaces:**
- Produces:
  - `formatINR(amount: number, opts?: { decimals?: 0 | 2 }): string` → `"₹ 1,24,500.00"`, negative `"−₹ 1,200.00"` (U+2212 minus)
  - `<Money amount unit? canSee hiddenLabel="Hidden" decimals? />`
  - `<StatTile label value unit? note? noteTone?: "ok"|"warn"|"danger"|"neutral" progress?: { value: number; max: number } href? />`
  - `<ProgressBar value max tone?: "primary"|"ok"|"warn"|"danger" label />` (role="progressbar")
  - `<History items={{ id: string; title: React.ReactNode; when: string; who?: string; detail?: string; tone?: "ok"|"bad"|"plain" }[]} />`

- [ ] **Step 1: Write the failing test** — `src/components/ui/data.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { formatINR, Money, ProgressBar } from "./data";

describe("formatINR", () => {
  it.each([
    [124500, "₹ 1,24,500.00"],
    [0, "₹ 0.00"],
    [-1200, "−₹ 1,200.00"],
    [83.456, "₹ 83.46"],
    [12345678.9, "₹ 1,23,45,678.90"],
  ])("%s → %s", (n, s) => { expect(formatINR(n)).toBe(s); });
  it("drops paise when asked", () => { expect(formatINR(124500, { decimals: 0 })).toBe("₹ 1,24,500"); });
});

describe("Money", () => {
  it("hides the amount from people without cost access", () => {
    render(<Money amount={48600} canSee={false} hiddenLabel="Hidden" />);
    expect(screen.getByText("Hidden")).toBeInTheDocument();
    expect(screen.queryByText(/48,600/)).toBeNull();
  });
  it("shows the rate with its unit", () => {
    render(<Money amount={83} unit="/ kg" canSee />);
    expect(screen.getByText("₹ 83.00")).toBeInTheDocument();
    expect(screen.getByText("/ kg")).toBeInTheDocument();
  });
});

describe("ProgressBar", () => {
  it("never draws past 100%", () => {
    render(<ProgressBar value={130} max={100} label="Output" />);
    const bar = screen.getByRole("progressbar", { name: "Output" });
    expect((bar.firstChild as HTMLElement).style.width).toBe("100%");
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/data.test.tsx` → FAIL.

- [ ] **Step 3: Implement** — `src/components/ui/data.tsx`

```tsx
import Link from "next/link";
import { Lock } from "lucide-react";
import { cn } from "./cn";

export function formatINR(amount: number, { decimals = 2 }: { decimals?: 0 | 2 } = {}): string {
  const n = Math.abs(amount);
  const s = new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n);
  return `${amount < 0 ? "−" : ""}₹ ${s}`;
}

/** Rupees in Indian grouping. The caller decides `canSee` from the `cost.view` permission and must not send the amount
 *  to a browser that cannot see it: pass amount 0 with canSee=false from the server. */
export function Money({ amount, unit, canSee, hiddenLabel = "Hidden", decimals = 2 }: { amount: number; unit?: string; canSee: boolean; hiddenLabel?: string; decimals?: 0 | 2 }) {
  if (!canSee) return <span className="inline-flex items-center gap-1.5 text-sm text-ink-3"><Lock size={16} aria-hidden />{hiddenLabel}</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="font-mono font-semibold tabular-nums">{formatINR(amount, { decimals })}</span>
      {unit && <> <span className="text-sm text-ink-3">{unit}</span></>}
    </span>
  );
}

const BAR = { primary: "bg-primary", ok: "bg-ok-ink", warn: "bg-warn-ink", danger: "bg-danger-ink" } as const;

export function ProgressBar({ value, max, tone = "primary", label }: { value: number; max: number; tone?: keyof typeof BAR; label: string }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-2 overflow-hidden rounded-full bg-surface-sunken">
      <span className={cn("block h-full rounded-full", BAR[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

const NOTE = { ok: "text-ok-ink", warn: "text-warn-ink", danger: "text-danger-ink", neutral: "text-ink-3" } as const;

export function StatTile({ label, value, unit, note, noteTone = "neutral", progress, href }: {
  label: string; value: React.ReactNode; unit?: string; note?: React.ReactNode; noteTone?: keyof typeof NOTE; progress?: { value: number; max: number }; href?: string;
}) {
  const body = (
    <>
      <span className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{label}</span>
      <span className="font-mono text-[28px] font-semibold leading-[34px]">{value}{unit && <small className="ml-1 text-sm font-medium text-ink-3">{unit}</small>}</span>
      {progress && <ProgressBar value={progress.value} max={progress.max} tone={progress.value >= progress.max * 0.9 ? "ok" : progress.value >= progress.max * 0.6 ? "warn" : "danger"} label={label} />}
      {note && <span className={cn("text-[13px] font-semibold", NOTE[noteTone])}>{note}</span>}
    </>
  );
  const cls = "flex min-w-0 flex-col gap-1 rounded-[10px] border border-line bg-surface px-4 py-3";
  return href ? <Link href={href} className={cn(cls, "hover:border-border-strong")}>{body}</Link> : <div className={cls}>{body}</div>;
}

export function History({ items }: { items: { id: string; title: React.ReactNode; when: string; who?: string; detail?: string; tone?: "ok" | "bad" | "plain" }[] }) {
  return (
    <ol className="flex flex-col">
      {items.map((it, i) => (
        <li key={it.id} className="relative grid grid-cols-[20px_1fr] gap-3 pb-4">
          {i < items.length - 1 && <span aria-hidden className="absolute bottom-0 left-[9px] top-[22px] w-0.5 bg-line" />}
          <span aria-hidden className={cn("mt-0.5 size-5 rounded-full border-2",
            it.tone === "ok" ? "border-ok-ink bg-ok-ink" : it.tone === "bad" ? "border-danger-ink bg-danger-ink" : "border-border-strong bg-surface-sunken")} />
          <div className="min-w-0">
            <b className="block">{it.title}</b>
            <span className="text-[13px] text-ink-3">{[it.when, it.who, it.detail].filter(Boolean).join(" · ")}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/data.test.tsx` → PASS. If `Intl` in Node prints `1,24,500.00` correctly the test passes as written; if Node lacks full ICU (it ships with it since v13), stop and report.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/data.tsx src/components/ui/data.test.tsx
git commit -m "feat(ui): StatTile, ProgressBar, Money in Indian grouping, History"
git push
```

---

### Task 11: PageHeader, Tabs, Chips, Steps

**Files:**
- Create: `src/components/ui/nav.tsx`, `src/components/ui/nav.test.tsx`

**Interfaces:**
- Produces (all server-friendly, links not buttons):
  - `<PageHeader crumbs?={{ href: string; label: string }[]} title subtitle? actions? backLabel? />` — breadcrumb on laptop, back arrow to the last crumb on phone
  - `<Tabs variant: "segmented"|"underline" label items={{ href: string; label: string; active: boolean; count?: number }[]} />`
  - `<Chips label items={{ href: string; label: string; active: boolean; count?: number }[]} />`
  - `<Steps steps={{ label: string; state: "done"|"now"|"todo"; href?: string }[]} label />`

- [ ] **Step 1: Write the failing test** — `src/components/ui/nav.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Chips, PageHeader, Steps, Tabs } from "./nav";

describe("nav", () => {
  it("PageHeader: breadcrumb and a back link to the parent", () => {
    render(<PageHeader crumbs={[{ href: "/stock", label: "Stock" }, { href: "/stock?store=RM", label: "RM store" }]} title="Bin A-03" backLabel="Back to" />);
    expect(screen.getByRole("heading", { level: 1, name: "Bin A-03" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to RM store" })).toHaveAttribute("href", "/stock?store=RM");
  });
  it("Tabs mark the current one for screen readers, not by colour only", () => {
    render(<Tabs variant="segmented" label="Lists" items={[{ href: "?t=todo", label: "To do", active: true, count: 6 }, { href: "?t=done", label: "Done", active: false }]} />);
    expect(screen.getByRole("link", { name: /To do/ })).toHaveAttribute("aria-current", "page");
  });
  it("Chips mark the active filter", () => {
    render(<Chips label="Store" items={[{ href: "?s=RM", label: "RM store", active: true }]} />);
    expect(screen.getByRole("link", { name: /RM store/ })).toHaveAttribute("aria-current", "true");
  });
  it("Steps say which step is current", () => {
    render(<Steps label="Receive" steps={[{ label: "Truck", state: "done" }, { label: "Count bags", state: "now" }, { label: "Label", state: "todo" }]} />);
    expect(screen.getByText("Count bags").closest("li")).toHaveAttribute("aria-current", "step");
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/nav.test.tsx` → FAIL.

- [ ] **Step 3: Implement** — `src/components/ui/nav.tsx`

```tsx
import Link from "next/link";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "./cn";

export function PageHeader({ crumbs = [], title, subtitle, actions, backLabel = "Back to" }: {
  crumbs?: { href: string; label: string }[]; title: string; subtitle?: React.ReactNode; actions?: React.ReactNode; backLabel?: string;
}) {
  const parent = crumbs.at(-1);
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3 md:mb-6">
      <div className="min-w-0">
        {parent && (
          <Link href={parent.href} className="mb-1 flex min-h-10 items-center gap-1 text-sm font-medium text-primary-ink md:hidden">
            <ChevronLeft size={18} aria-hidden /><span>{backLabel} {parent.label}</span>
          </Link>
        )}
        {crumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="hidden md:block">
            <ol className="flex flex-wrap items-center gap-1.5 text-sm text-ink-3">
              {crumbs.map((c) => (
                <li key={c.href} className="flex items-center gap-1.5">
                  <Link href={c.href} className="text-primary-ink">{c.label}</Link><ChevronRight size={14} aria-hidden />
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">{title}</h1>
        {subtitle && <p className="text-sm text-ink-3">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

const Count = ({ n }: { n?: number }) => n === undefined ? null : (
  <span className="min-w-5 rounded-full bg-ink-2 px-1.5 text-center text-xs font-semibold leading-[18px] text-surface">{n}</span>
);

export function Tabs({ variant, label, items }: { variant: "segmented" | "underline"; label: string; items: { href: string; label: string; active: boolean; count?: number }[] }) {
  if (variant === "segmented") return (
    <nav aria-label={label} className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
      {items.map((t) => (
        <Link key={t.href} href={t.href} scroll={false} aria-current={t.active ? "page" : undefined}
          className={cn("flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-[15px] font-medium text-ink-2",
            t.active && "bg-surface font-semibold text-ink shadow-sm")}>
          <span className="truncate">{t.label}</span><Count n={t.count} />
        </Link>
      ))}
    </nav>
  );
  return (
    <nav aria-label={label} className="flex gap-6 overflow-x-auto border-b border-line">
      {items.map((t) => (
        <Link key={t.href} href={t.href} scroll={false} aria-current={t.active ? "page" : undefined}
          className={cn("flex min-h-12 items-center gap-1.5 whitespace-nowrap border-b-[3px] border-transparent font-medium text-ink-3",
            t.active && "border-primary font-semibold text-ink")}>
          {t.label}<Count n={t.count} />
        </Link>
      ))}
    </nav>
  );
}

export function Chips({ label, items }: { label: string; items: { href: string; label: string; active: boolean; count?: number }[] }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {items.map((c) => (
        <Link key={c.href} href={c.href} scroll={false} aria-current={c.active ? "true" : undefined}
          className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium text-ink",
            c.active ? "border-primary bg-primary-soft" : "border-border-strong bg-surface")}>
          {c.active && <Check size={14} aria-hidden />}{c.label}
          {c.count !== undefined && <span className="font-mono text-xs text-ink-3">{c.count}</span>}
        </Link>
      ))}
    </div>
  );
}

export function Steps({ steps, label }: { steps: { label: string; state: "done" | "now" | "todo"; href?: string }[]; label: string }) {
  return (
    <nav aria-label={label} className="overflow-x-auto pb-1">
      <ol className="flex items-center gap-2">
        {steps.map((s, i) => {
          const dot = (
            <span className={cn("flex size-7 flex-none items-center justify-center rounded-full border-2 text-[13px] font-bold",
              s.state === "done" && "border-ok-ink bg-ok-ink text-surface",
              s.state === "now" && "border-primary bg-primary text-on-primary",
              s.state === "todo" && "border-border-strong text-ink-3")}>
              {s.state === "done" ? <Check size={14} strokeWidth={3} aria-hidden /> : i + 1}
            </span>
          );
          const text = <span className={cn("whitespace-nowrap text-sm", s.state === "now" ? "font-semibold text-ink" : s.state === "done" ? "text-ok-ink" : "text-ink-3")}>{s.label}</span>;
          return (
            <li key={s.label} aria-current={s.state === "now" ? "step" : undefined} className="flex items-center gap-2">
              {i > 0 && <span aria-hidden className={cn("h-0.5 w-6 flex-none", steps[i - 1].state === "done" ? "bg-ok-ink" : "bg-line")} />}
              {s.href && s.state === "done" ? <Link href={s.href} className="flex items-center gap-2">{dot}{text}</Link> : <span className="flex items-center gap-2">{dot}{text}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/nav.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/nav.tsx src/components/ui/nav.test.tsx
git commit -m "feat(ui): PageHeader, Tabs, Chips, Steps"
git push
```

---

### Task 12: AppShell — top bar, side rail, bottom tab bar, light-only area

**Files:**
- Create: `src/components/ui/nav-icons.ts`, `src/components/ui/app-shell.tsx`, `src/components/ui/app-shell.test.tsx`
- Modify: `src/app/(app)/layout.tsx`, `src/components/sign-out.tsx`, `src/app/(app)/account/page.tsx` (add a Theme section with `<ThemeSwitch />`, as the spec says the theme is chosen on Account)
- Delete (after the layout no longer imports them): `src/components/side-nav.tsx`, `src/components/bottom-nav.tsx`

**Interfaces:**
- Consumes: `NavGroup`, `Tab`, `litPath` from `src/components/nav-data.ts` (unchanged); `ScanButton` from `src/components/scan-button.tsx` (`{ onScan(code): void|string|Promise; title; hint?; label?; className?; size? }`); `isThemedRoute` (Task 1); `ThemeSwitch` (Task 1).
- Produces: `<AppShell plantName groups tabs user={{ name, roleName }} signOut: React.ReactNode labels />` where

```ts
type ShellLabels = {
  plant: string; home: string; search: string; scanTitle: string; scanHint: string; scanLabel: string;
  notifications: string; account: string; theme: string; menu: string;
};
```

- `ICONS: Partial<Record<ViewKey | "home" | "more", LucideIcon>>` in `nav-icons.ts`.

- [ ] **Step 1: Write the failing test** — `src/components/ui/app-shell.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";

let path = "/stock";
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", setTheme: vi.fn() }) }));

const LABELS = { plant: "Plant", home: "My work", search: "Scan or search lot, GRN, part", scanTitle: "Scan", scanHint: "Point at a label",
  scanLabel: "Scan", notifications: "Notifications", account: "Account", theme: "Theme", menu: "Main" };
const shell = () => render(
  <AppShell plantName="Bhiwadi Unit 1" user={{ name: "Ravi Sharma", roleName: "Store incharge" }} signOut={<button>Sign out</button>}
    labels={LABELS}
    groups={[{ name: "STORE & SHOP FLOOR", items: [{ href: "/stock", name: "Stores", what: "", bar: "", view: "stock" }] }]}
    tabs={[{ href: "/dashboard", label: "Home" }, { href: "/stock", label: "Stores", view: "stock" }, { href: "/more", label: "More" }]}>
    <p>Page body</p>
  </AppShell>,
);

describe("AppShell", () => {
  it("shows the plant, the menu with the current page marked, and the page", () => {
    shell();
    expect(screen.getByText("Bhiwadi Unit 1")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Stores/ })[0]).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("Page body")).toBeInTheDocument();
  });
  it("keeps an old screen light even when the theme is dark", () => {
    path = "/stock";
    shell();
    expect(screen.getByText("Page body").closest("main")).toHaveAttribute("data-theme", "light");
  });
  it("lets a rebuilt screen follow the theme", () => {
    path = "/ui";
    shell();
    expect(screen.getByText("Page body").closest("main")).not.toHaveAttribute("data-theme");
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/app-shell.test.tsx` → FAIL.

- [ ] **Step 3: Implement**

`src/components/ui/nav-icons.ts` (moved from `bottom-nav.tsx`, plus home and more):

```ts
import {
  BarChart3, Boxes, ClipboardList, Factory, FileText, FlaskConical, GitBranch, Home, LayoutGrid, PackageCheck, PackageOpen,
  Route, ScanLine, Settings, Users, Wrench, type LucideIcon,
} from "lucide-react";
import type { ViewKey } from "@/lib/views";

export const ICONS: Partial<Record<ViewKey | "home" | "more", LucideIcon>> = {
  home: Home, more: LayoutGrid,
  process: GitBranch, orders: FileText, metrics: BarChart3, masters: Settings, settings: Users,
  partners: Users, bom: ClipboardList, demand: ClipboardList, mrp: ClipboardList,
  grn: PackageOpen, quality: FlaskConical, stock: Boxes, requests: ClipboardList, scan: ScanLine,
  production: Factory, fg: PackageCheck, planning: ClipboardList, maintenance: Wrench, trace: Route,
};
export const iconFor = (key?: string) => (key && ICONS[key as keyof typeof ICONS]) || LayoutGrid;
```

`src/components/ui/app-shell.tsx`:

```tsx
"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { DropdownMenu } from "radix-ui";
import { Bell, ChevronDown, Factory, Search } from "lucide-react";
import { ScanButton } from "@/components/scan-button";
import { litPath, type NavGroup, type Tab } from "@/components/nav-data";
import { cn } from "./cn";
import { iconFor } from "./nav-icons";
import { ThemeSwitch } from "./theme";
import { isThemedRoute } from "./themed-routes";

export type ShellLabels = {
  plant: string; home: string; search: string; scanTitle: string; scanHint: string; scanLabel: string;
  notifications: string; account: string; theme: string; menu: string;
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

export function AppShell({ plantName, groups, tabs, user, signOut, labels, children }: {
  plantName: string; groups: NavGroup[]; tabs: Tab[]; user: { name: string; roleName: string }; signOut: React.ReactNode;
  labels: ShellLabels; children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const toTrace = (code: string) => { router.push(`/trace?q=${encodeURIComponent(code)}`); };
  const railHrefs = ["/dashboard", ...groups.flatMap((g) => g.items.map((i) => i.href))];
  const lit = litPath(pathname, railHrefs);
  const tabHrefs = tabs.filter((t) => t.href !== "/more").map((t) => t.href);
  const tabLit = litPath(pathname, tabHrefs);

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface px-3 print:hidden">
        <div className="flex min-w-0 items-center gap-2 rounded-[10px] px-2">
          <Factory size={20} aria-hidden className="hidden flex-none text-ink-2 md:block" />
          <div className="min-w-0 leading-tight">
            <div className="text-xs font-medium text-ink-3">{labels.plant}</div>
            <div className="truncate font-semibold">{plantName}</div>
          </div>
        </div>
        <form role="search" className="ml-3 hidden max-w-sm flex-1 items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-3 md:flex"
          onSubmit={(e) => { e.preventDefault(); const q = new FormData(e.currentTarget).get("q"); if (typeof q === "string" && q.trim()) toTrace(q.trim()); }}>
          <Search size={18} aria-hidden className="text-ink-3" />
          <input name="q" aria-label={labels.search} placeholder={labels.search} className="h-10 w-full min-w-0 bg-transparent text-[15px] placeholder:text-ink-3 focus:outline-none" />
          <ScanButton onScan={toTrace} title={labels.scanTitle} hint={labels.scanHint} label={labels.scanLabel} size="sm" />
        </form>
        <div className="ml-auto flex items-center gap-1">
          <Link href="/dashboard" aria-label={labels.notifications} className="flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-surface-sunken">
            <Bell size={20} aria-hidden />
          </Link>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger aria-label={labels.account} className="flex items-center gap-1 rounded-full p-1 hover:bg-surface-sunken">
              <span className="flex size-9 items-center justify-center rounded-full bg-info-bg text-sm font-semibold text-info-ink">{initials(user.name)}</span>
              <ChevronDown size={16} aria-hidden className="hidden text-ink-3 md:block" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={8} className="z-50 w-72 rounded-[10px] border border-line bg-surface p-2 text-ink shadow-md">
                <div className="px-2 pb-2"><b className="block truncate">{user.name}</b><span className="text-sm text-ink-3">{user.roleName}</span></div>
                <DropdownMenu.Item asChild><Link href="/account" className="flex min-h-11 items-center rounded-md px-2 outline-none data-[highlighted]:bg-surface-sunken">{labels.account}</Link></DropdownMenu.Item>
                <div className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{labels.theme}</div>
                <ThemeSwitch className="mx-1" />
                <DropdownMenu.Separator className="my-2 h-px bg-line" />
                <div className="px-1">{signOut}</div>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Side rail (laptop) */}
        <nav aria-label={labels.menu} className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-60 flex-none flex-col gap-4 overflow-y-auto border-r border-line bg-surface p-3 md:flex print:hidden">
          <RailLink href="/dashboard" label={labels.home} icon="home" on={lit === "/dashboard"} />
          {groups.map((g) => (
            <div key={g.name} className="flex flex-col gap-0.5">
              <div className="px-3 pb-1 text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{g.name}</div>
              {g.items.map((n) => <RailLink key={n.href} href={n.href} label={n.name} icon={n.view} on={n.href === lit} />)}
            </div>
          ))}
        </nav>

        {/* Page. Old screens are kept light until rebuilt (themed-routes.ts). */}
        <main data-theme={isThemedRoute(pathname) ? undefined : "light"}
          className="relative min-w-0 flex-1 bg-canvas p-4 pb-28 text-ink md:p-8 md:pb-8 print:p-0">
          {children}
        </main>
      </div>

      {/* Bottom tab bar (phone) with a raised Scan button in the middle */}
      <nav aria-label={labels.menu} className="fixed inset-x-0 bottom-0 z-30 grid h-[68px] items-center border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
        style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
        {tabs.flatMap((t, i) => {
          const key = t.href === "/dashboard" ? "home" : t.href === "/more" ? "more" : t.view;
          const Icon = iconFor(key);
          const on = t.href === "/more" ? !tabLit : t.href === tabLit;
          const link = (
            <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined}
              className={cn("flex min-h-12 flex-col items-center justify-center gap-0.5 text-xs font-medium text-ink-3", on && "font-semibold text-primary-ink")}>
              <Icon size={22} aria-hidden /><span className="max-w-full truncate px-1">{t.label}</span>
            </Link>
          );
          if (i !== Math.floor(tabs.length / 2)) return [link];
          return [
            <div key="scan" className="flex justify-center">
              <ScanButton onScan={toTrace} title={labels.scanTitle} hint={labels.scanHint} label={labels.scanLabel}
                className="-mt-6 flex size-14 items-center justify-center rounded-full bg-primary text-on-primary shadow-md" />
            </div>,
            link,
          ];
        })}
      </nav>
    </div>
  );
}

function RailLink({ href, label, icon, on }: { href: string; label: string; icon?: string; on: boolean }) {
  const Icon = iconFor(icon);
  return (
    <Link href={href} aria-current={on ? "page" : undefined}
      className={cn("flex min-h-10 items-center gap-2.5 rounded-md px-3 text-[15px] font-medium text-ink-2 hover:bg-surface-sunken", on && "bg-primary-soft font-semibold text-ink")}>
      <Icon size={18} aria-hidden className="flex-none" /><span className="truncate">{label}</span>
    </Link>
  );
}
```

Check `ScanButton`'s markup before wiring: if it renders its own visible text/icon inside the button and ignores `className` for size, give it a `variant="fab"` prop in `scan-button.tsx` that renders only the `ScanLine` icon with `aria-label={label}`; keep the default unchanged for existing callers.

`src/components/sign-out.tsx` — new look, same server action:

```tsx
import { LogOut } from "lucide-react";
import { signOut } from "@/auth";

/** Sign out, shown inside the account menu of the app frame. */
export function SignOutButton({ label = "Sign out" }: { label?: string }) {
  return (
    <form action={async () => { "use server"; await signOut({ redirectTo: "/login" }); }}>
      <button className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left font-medium text-danger-ink hover:bg-danger-bg">
        <LogOut size={18} aria-hidden /> {label}
      </button>
    </form>
  );
}
```

`src/app/(app)/layout.tsx`:

```tsx
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { navFor, tabsFor } from "@/components/nav-data";
import { SignOutButton } from "@/components/sign-out";
import { AppShell } from "@/components/ui/app-shell";

export const instant = false;

const LABELS = {
  plant: "Plant", home: "My work", search: "Scan or search lot, box, heat no.", scanTitle: "Scan a label",
  scanHint: "Point the camera at a lot tag, box label or bin label.", scanLabel: "Scan",
  notifications: "Notifications", account: "Account", theme: "Theme", menu: "Main menu",
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await connection(); // session reads are request-time; opt out of prerendering
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { views, roleName, name } = session.user;
  return (
    <AppShell plantName={process.env.PLANT_NAME ?? "Plant 2 · Moulding shop"} user={{ name, roleName }}
      groups={navFor(views)} tabs={tabsFor(views)} signOut={<SignOutButton />} labels={LABELS}>
      {children}
    </AppShell>
  );
}
```

Add `PLANT_NAME=` with a comment to `.env.example`.

In `src/app/(app)/account/page.tsx` add, near the top of the page body:

```tsx
<section className="flex flex-col gap-2"><h2 className="text-[17px] font-semibold">Theme</h2><ThemeSwitch /></section>
```

with `import { ThemeSwitch } from "@/components/ui/theme";`, and add `"/account"` to `THEMED_ROUTES` only if the whole page reads well in dark (check it; otherwise leave it light).

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/app-shell.test.tsx` → PASS. Then `grep -rn "side-nav\|bottom-nav" src` → only the two files themselves; delete them. `npm run typecheck && npm run build` → PASS.

- [ ] **Step 5: Look** — `npm run dev`; on a laptop: white top bar, side rail, Stores lit on `/stock`; in the phone view: tab bar with the Scan button in the middle; account menu switches theme; `/stock` stays light when Dark is chosen.

- [ ] **Step 6: Commit and push**

```bash
git add -A src/components/ui/nav-icons.ts src/components/ui/app-shell.tsx src/components/ui/app-shell.test.tsx "src/app/(app)/layout.tsx" "src/app/(app)/account/page.tsx" src/components/sign-out.tsx src/components/side-nav.tsx src/components/bottom-nav.tsx src/components/scan-button.tsx .env.example
git commit -m "feat(ui): new app frame with top bar, side rail, phone tab bar and theme menu"
git push
```

---

### Task 13: Shims — old helpers take the new look

**Files:**
- Modify: `src/components/flash.tsx`, `src/components/ui.tsx`
- Create: `src/components/shims.test.tsx`

**Interfaces:**
- Consumes: `inputClass` (Task 2), `buttonClass` (Task 2), `TONE_CLASS` (Task 7).
- Produces: unchanged export names and props of `flash.tsx` and `ui.tsx`; `PageHeader` keeps `{ eyebrow, title, subtitle, right, children }`.

- [ ] **Step 1: Write the failing test** — `src/components/shims.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { btnCls, btnDangerCls, btnSecondaryCls, inputCls } from "./flash";
import { Badge, Card, PageHeader } from "./ui";

describe("old helpers wear the new look", () => {
  it("class helpers point at the new tokens", () => {
    expect(btnCls).toMatch(/bg-primary/);
    expect(btnSecondaryCls).toMatch(/border-border-strong/);
    expect(btnDangerCls).toMatch(/bg-danger/);
    expect(inputCls).toMatch(/border-border-strong/);
    expect(inputCls).toMatch(/mt-1/); // old callers rely on the gap under the label
  });
  it("PageHeader is no longer the dark band and keeps its slots", () => {
    render(<PageHeader eyebrow="STORES" title="Stock" subtitle="RM store" right={<button>Count</button>} />);
    const h = screen.getByRole("banner");
    expect(h.className).not.toMatch(/bg-shell/);
    expect(screen.getByRole("heading", { name: "Stock" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Count" })).toBeInTheDocument();
  });
  it("Card and Badge use surface and status tokens", () => {
    render(<Card>x</Card>);
    expect(screen.getByText("x").className).toMatch(/bg-surface/);
    render(<Badge tone="ok">Passed</Badge>);
    expect(screen.getByText("Passed").className).toMatch(/bg-ok-bg/);
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/shims.test.tsx` → FAIL.

- [ ] **Step 3: Implement**

In `src/components/flash.tsx` replace the class constants (keep `Flash`, but give it token classes `bg-danger-bg text-danger-ink` / `bg-ok-bg text-ok-ink`):

```tsx
import { buttonClass } from "./ui/button";
import { inputClass } from "./ui/field";
import { cn } from "./ui/cn";

export const inputCls = cn("mt-1", inputClass);
export const btnCls = buttonClass({ variant: "primary" });
export const btnSecondaryCls = buttonClass({ variant: "secondary" });
export const btnOkCls = cn(buttonClass({ variant: "primary" }), "bg-ok-ink text-surface hover:bg-ok-ink");
export const btnWarnCls = cn(buttonClass({ variant: "secondary" }), "border-warn-ink bg-warn-bg text-warn-ink hover:bg-warn-bg");
export const btnDangerCls = buttonClass({ variant: "danger" });
```

In `src/components/ui.tsx`:
- `TONE` → `import { TONE_CLASS } from "./ui/status"` and use it (`neutral` maps to `bg-surface-sunken text-ink-2`).
- `PageHeader` → light header, same props:

```tsx
export function PageHeader({ eyebrow, title, subtitle, right, children }: {
  eyebrow?: string; title: string; subtitle?: string; right?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <header className="mb-4 border-b border-line pb-3 md:mb-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {eyebrow && <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{eyebrow}</div>}
          <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">{title}</h1>
          {subtitle && <p className="text-sm text-ink-3">{subtitle}</p>}
        </div>
        {right && <div className="flex flex-wrap gap-2">{right}</div>}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </header>
  );
}
```

- `headerBtnCls` → `buttonClass({ variant: "secondary", size: "sm" })` (it sat on the dark band; now it sits on the page).
- `Card` → `rounded-[10px] border border-line bg-surface p-4 shadow-sm`.
- `SectionTitle` → `text-[17px] font-semibold`; `Eyebrow` → `text-xs font-semibold uppercase tracking-[0.04em] text-ink-3`.
- `Badge` → `inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${TONE_CLASS[tone]}`.
- `Chip` → `rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-[11px] text-ink-2`.
- `ListRow` → replace the coloured `bar` span with nothing visible (keep the prop for callers, ignore it: left colour bars are retired); row classes `border-line`.
- `SegmentedTabs` → `bg-surface-sunken` container; active `bg-surface text-ink shadow-sm font-semibold`; inactive `text-ink-2`.
- `DataTable` / `ScrollArea` → `rounded-[10px] border border-line bg-surface` instead of `rounded-[14px] bg-white`; `focus-visible:outline-focus`.
- `MinMaxBar`, `ProgressBar`, `StackedBar` → `bg-surface-sunken` track; `ProgressBar` default colour `var(--primary)`.
- `Chips` → active `border-primary bg-primary-soft text-ink`, inactive `border-border-strong bg-surface text-ink`.

- [ ] **Step 4: Run** — `npx vitest run src/components/shims.test.tsx` → PASS; `npm test` (whole suite) → PASS; `npm run typecheck && npx eslint src && npm run build` → PASS.

- [ ] **Step 5: Look** — open Home, Stores, GRN, Quality, Orders as Admin on a laptop and in phone view. Expected: no dark header bands, blue buttons, no text that disappears (white on white). Fix any page-level `text-on-shell`/`bg-shell` leftovers that now look wrong by switching them to `text-ink` / `bg-surface` in that page only — record each file touched in the commit message.

- [ ] **Step 6: Commit and push**

```bash
git add src/components/flash.tsx src/components/ui.tsx src/components/shims.test.tsx
git commit -m "feat(ui): old helpers take the new look so every screen updates at once"
git push
```

---

### Task 14: Work cards — TaskCard, ApprovalCard, LotCard

**Files:**
- Create: `src/components/ui/work-cards.tsx`, `src/components/ui/work-cards.test.tsx`

**Interfaces:**
- Consumes: `StatusBadge`, `Tone` (Task 7), `buttonClass` (Task 2), `Money` (Task 10).
- Produces:
  - `<TaskCard icon: LucideIcon title meta?: string[] urgency?: { tone: Tone; label: string } action?: { href: string; label: string; primary?: boolean } href? />`
  - `<ApprovalCard kind title facts={{ label: string; value: React.ReactNode }[]} reason? limitNote? urgency? approve: React.ReactNode sendBack: React.ReactNode />` (the page passes its own form buttons, so the server action stays in the page)
  - `<LotCard lot name source? qty unit location status={{ tone: Tone; label: string }} hint? journey={{ label: string; state: "done"|"now"|"todo" }[]} actions? />`

- [ ] **Step 1: Write the failing test** — `src/components/ui/work-cards.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { Truck } from "lucide-react";
import { describe, expect, it } from "vitest";
import { ApprovalCard, LotCard, TaskCard } from "./work-cards";

describe("work cards", () => {
  it("TaskCard: the title, the wait and the button that starts the job", () => {
    render(<TaskCard icon={Truck} title="Unload truck MH 04 KX 2291 from a supplier with an unusually long trading name"
      meta={["Shree Polymers", "PO-2412-031"]} urgency={{ tone: "danger", label: "Waiting 35 min" }}
      action={{ href: "/grn?truck=1", label: "Start unloading", primary: true }} />);
    expect(screen.getByRole("heading", { name: /Unload truck/ })).toHaveClass("[overflow-wrap:anywhere]");
    expect(screen.getByText("Waiting 35 min")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start unloading" })).toHaveAttribute("href", "/grn?truck=1");
  });
  it("ApprovalCard shows the reason and both decisions", () => {
    render(<ApprovalCard kind="Debit note" title="Return 12,000 brass inserts" facts={[{ label: "Lot", value: "RM-2412-0081" }]}
      reason="Thread depth out of tolerance" approve={<button>Approve</button>} sendBack={<button>Send back</button>} />);
    expect(screen.getByText("Thread depth out of tolerance")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });
  it("LotCard marks where the lot is now", () => {
    render(<LotCard lot="RM-2412-0087" name="PP grey granules" qty="1,500" unit="kg" location="RM store › A-03"
      status={{ tone: "ok", label: "Passed QC" }} journey={[{ label: "Gate", state: "done" }, { label: "RM store", state: "now" }]} />);
    expect(screen.getByText("RM store").closest("li")).toHaveAttribute("aria-current", "step");
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/work-cards.test.tsx` → FAIL.

- [ ] **Step 3: Implement** — `src/components/ui/work-cards.tsx`

```tsx
import Link from "next/link";
import { Check, ChevronRight, type LucideIcon } from "lucide-react";
import { buttonClass } from "./button";
import { cn } from "./cn";
import { StatusBadge, type Tone } from "./status";

const card = "flex min-w-0 flex-col gap-3 rounded-[10px] border border-line bg-surface p-4 shadow-sm";

export function TaskCard({ icon: Icon, title, meta = [], urgency, action, href }: {
  icon: LucideIcon; title: string; meta?: string[]; urgency?: { tone: Tone; label: string };
  action?: { href: string; label: string; primary?: boolean }; href?: string;
}) {
  const head = (
    <div className="flex items-start gap-3">
      <span className="flex size-10 flex-none items-center justify-center rounded-[10px] bg-primary-soft text-primary-ink"><Icon size={20} aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[17px] font-semibold leading-6 [overflow-wrap:anywhere]">{title}</h3>
        {meta.length > 0 && <div className="flex flex-wrap gap-x-4 text-sm text-ink-3">{meta.map((m) => <span key={m}>{m}</span>)}</div>}
        {urgency && <div className="mt-1.5"><StatusBadge tone={urgency.tone}>{urgency.label}</StatusBadge></div>}
      </div>
      {!action && href && <ChevronRight size={20} aria-hidden className="mt-2 flex-none text-ink-3" />}
    </div>
  );
  if (!action && href) return <Link href={href} className={cn(card, "hover:border-border-strong")}>{head}</Link>;
  return (
    <section className={card}>
      {head}
      {action && <Link href={action.href} className={buttonClass({ variant: action.primary ? "primary" : "secondary", block: true })}>{action.label}</Link>}
    </section>
  );
}

export function ApprovalCard({ kind, title, facts, reason, limitNote, urgency, approve, sendBack }: {
  kind: string; title: string; facts: { label: string; value: React.ReactNode }[]; reason?: React.ReactNode; limitNote?: React.ReactNode;
  urgency?: { tone: Tone; label: string }; approve: React.ReactNode; sendBack: React.ReactNode;
}) {
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{kind}</div>
          <h3 className="text-[17px] font-semibold leading-6 [overflow-wrap:anywhere]">{title}</h3>
        </div>
        {urgency && <StatusBadge tone={urgency.tone}>{urgency.label}</StatusBadge>}
      </div>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-3">
        {facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{f.label}</dt>
            <dd className="[overflow-wrap:anywhere]">{f.value}</dd>
          </div>
        ))}
      </dl>
      {reason && <div className="rounded-[10px] bg-info-bg px-3 py-2.5 text-[15px] text-info-ink">{reason}</div>}
      {limitNote && <div className="text-sm text-ink-3">{limitNote}</div>}
      <div className="flex gap-2 [&>*:first-child]:flex-1 [&>*:last-child]:flex-[2]">{sendBack}{approve}</div>
    </section>
  );
}

export function LotCard({ lot, name, source, qty, unit, location, status, hint, journey, actions }: {
  lot: string; name: string; source?: string; qty: string; unit: string; location: string; status: { tone: Tone; label: string };
  hint?: { tone: Tone; label: string }; journey: { label: string; state: "done" | "now" | "todo" }[]; actions?: React.ReactNode;
}) {
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">Lot</div>
          <div className="truncate font-mono text-lg font-medium">{lot}</div>
        </div>
        <StatusBadge tone={status.tone} size="lg">{status.label}</StatusBadge>
      </div>
      <div><div className="font-semibold [overflow-wrap:anywhere]">{name}</div>{source && <div className="text-sm text-ink-3">{source}</div>}</div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="font-mono text-[32px] font-semibold leading-9 tabular-nums">{qty}<small className="ml-1 text-base font-medium text-ink-2">{unit}</small></div>
        <div className="text-right"><div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">Location</div><b>{location}</b></div>
      </div>
      {hint && <div><StatusBadge tone={hint.tone}>{hint.label}</StatusBadge></div>}
      <ol className="flex flex-wrap items-center gap-1.5 text-[13px] text-ink-3">
        {journey.map((j, i) => (
          <li key={j.label} aria-current={j.state === "now" ? "step" : undefined} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden>›</span>}
            <span className={cn(j.state === "done" && "inline-flex items-center gap-1 font-semibold text-ok-ink", j.state === "now" && "font-semibold text-ink")}>
              {j.state === "done" && <Check size={14} aria-hidden />}{j.label}
            </span>
          </li>
        ))}
      </ol>
      {actions && <div className="flex gap-2 [&>*]:flex-1">{actions}</div>}
    </section>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/work-cards.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/work-cards.tsx src/components/ui/work-cards.test.tsx
git commit -m "feat(ui): TaskCard, ApprovalCard and LotCard"
git push
```

---

### Task 15: Labels and scanning — LabelPreview, PrintSheet, ScanInput, PhotoUpload

**Files:**
- Create: `src/components/ui/label.tsx`, `src/components/ui/print-sheet.tsx`, `src/components/ui/scan.tsx`, `src/components/ui/labels-scan.test.tsx`

**Interfaces:**
- Consumes: `ScanButton` (`src/components/scan-button.tsx`), `Stepper`, `Input`, `InputGroup`, `buttonClass`, `Alert`, `cn`. QR images come from the existing `GET /api/v1/barcode` route (read it first for its query parameters; it renders with `bwip-js`).
- Produces:
  - `<LabelPreview kind: "lot"|"wip"|"hold"|"box"|"bin" code name facts={{ label: string; value: string }[]} band={{ text: string; right?: string; outline?: boolean }} qrSrc? />` — 100×75 mm proportions (bin: 60×30 with a linear barcode), always black on white, ignores the theme.
  - `<PrintSheet printers={{ id: string; name: string; where: string; online: boolean; offlineSince?: string }[]} defaultPrinterId? copies={{ name: string; defaultValue: number; hint?: string }} pdf={{ label: string; hint: string }} reprint?: { lastPrinted: string; reasons: { value: string; label: string }[] } submitLabel: (copies: number) => string labels />` — a form body: radio list of printers + "PDF on A4", copies stepper, reprint reason (radio) when `reprint` is set. Posts `printer`, `copies`, `reason`.
  - `<ScanInput name label defaultValue? placeholder findLabel scanTitle scanHint result?: { tone: "ok"|"danger"; title: string; detail: string } />` — big Scan button (camera via `ScanButton`), "or type the number" field that posts `name`.
  - `<PhotoUpload name label hint takeLabel removeLabel max=6 />` — `<input type="file" accept="image/*" capture="environment" multiple>`, shrinks each photo to 1600 px on the long side in the browser before it is attached, thumbnails with remove.

- [ ] **Step 1: Write the failing test** — `src/components/ui/labels-scan.test.tsx`

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { LabelPreview } from "./label";
import { PrintSheet } from "./print-sheet";
import { ScanInput } from "./scan";

const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);

describe("labels and scanning", () => {
  it("a label states its status in words in the band", () => {
    render(<LabelPreview kind="hold" code="RM-2412-0081" name="Brass insert M4" facts={[{ label: "Qty", value: "12,000 pcs" }]}
      band={{ text: "ON HOLD · DO NOT USE", outline: true }} />);
    expect(screen.getByText("ON HOLD · DO NOT USE")).toBeInTheDocument();
    expect(screen.getByText("RM-2412-0081").closest("[data-label]")).toHaveAttribute("data-theme", "light");
  });
  it("PrintSheet posts the printer and copies, offline printers are marked", async () => {
    render(<form data-testid="f"><PrintSheet
      printers={[{ id: "p1", name: "Store printer", where: "near gate", online: true }, { id: "p2", name: "QC printer", where: "QC lab", online: false, offlineSince: "09:10" }]}
      defaultPrinterId="p1" copies={{ name: "copies", defaultValue: 2 }} pdf={{ label: "PDF on A4", hint: "8 per sheet" }}
      submitLabel={(n) => `Print ${n} labels`} labels={{ printer: "Printer", copies: "Copies", ready: "Ready", offline: "Offline since", reason: "Why reprint?", less: "Less", more: "More" }} /></form>);
    expect(data().get("printer")).toBe("p1");
    expect(data().get("copies")).toBe("2");
    expect(screen.getByText(/Offline since 09:10/)).toBeInTheDocument();
    await userEvent.click(screen.getByText("PDF on A4"));
    expect(data().get("printer")).toBe("pdf");
  });
  it("ScanInput accepts a typed number when the camera cannot read the tag", async () => {
    render(<form data-testid="f"><ScanInput name="lot" label="Lot" placeholder="RM-…" findLabel="Find" scanTitle="Scan lot tag" scanHint="Hold the QR inside the frame" orTypeLabel="or type the number" /></form>);
    await userEvent.type(screen.getByLabelText("Lot"), "RM-2412-0087");
    expect(data().get("lot")).toBe("RM-2412-0087");
  });
});
```

- [ ] **Step 2: Run** — `npx vitest run src/components/ui/labels-scan.test.tsx` → FAIL.

- [ ] **Step 3: Implement**

`src/components/ui/label.tsx`:

```tsx
/* Physical labels print black on white on thermal printers; the preview never follows the dark theme. */
export function LabelPreview({ kind, code, name, facts, band, qrSrc }: {
  kind: "lot" | "wip" | "hold" | "box" | "bin"; code: string; name: string; facts: { label: string; value: string }[];
  band?: { text: string; right?: string; outline?: boolean }; qrSrc?: string;
}) {
  if (kind === "bin") return (
    <div data-label data-theme="light" className="flex aspect-[60/30] w-full max-w-[300px] flex-col justify-between rounded border border-[#9aa3b0] bg-[#fff] p-3 text-[#000] shadow-md">
      <div className="font-mono text-[30px] font-bold leading-8">{code}</div>
      {qrSrc && <img src={qrSrc} alt="" className="h-11 w-full object-fill" />}
      <div className="flex justify-between text-[11px]"><span>{name}</span>{facts[0] && <span>{facts[0].value}</span>}</div>
    </div>
  );
  return (
    <div data-label data-theme="light" className="grid aspect-[100/75] w-full max-w-[400px] grid-cols-[1fr_auto] grid-rows-[auto_1fr_auto] gap-x-3 gap-y-1.5 rounded border border-[#9aa3b0] bg-[#fff] p-3.5 text-[#000] shadow-md">
      <div className="min-w-0"><div className="truncate font-mono text-[26px] font-bold leading-7">{code}</div><div className="text-[13px] font-semibold leading-4">{name}</div></div>
      <div className="row-span-2 size-[108px]">{qrSrc ? <img src={qrSrc} alt="" className="size-full" /> : <div className="size-full border-4 border-[#000]" aria-hidden />}</div>
      <dl className="grid grid-cols-[auto_1fr] content-start gap-x-2 gap-y-0.5 text-xs">
        {facts.map((f) => <div key={f.label} className="contents"><dt className="opacity-70">{f.label}</dt><dd className="m-0 font-mono font-bold">{f.value}</dd></div>)}
      </dl>
      {band && (
        <div className={`col-span-2 flex justify-between px-2.5 py-1 text-[15px] font-bold tracking-[0.04em] ${band.outline ? "border-[3px] border-[#000] bg-[#fff] text-[#000]" : "bg-[#000] text-[#fff]"}`}>
          <span>{band.text}</span>{band.right && <span>{band.right}</span>}
        </div>
      )}
    </div>
  );
}
```

(This is the one file allowed hex colours: a label is paper, not UI. Add `// eslint-disable-next-line` only if a lint rule objects.)

`src/components/ui/print-sheet.tsx`:

```tsx
"use client";

import { Check, FileText, Printer } from "lucide-react";
import { cn } from "./cn";
import { Stepper } from "./field";

type L = { printer: string; copies: string; ready: string; offline: string; reason: string; less: string; more: string };

export function PrintSheet({ printers, defaultPrinterId, copies, pdf, reprint, submitLabel, labels }: {
  printers: { id: string; name: string; where: string; online: boolean; offlineSince?: string }[]; defaultPrinterId?: string;
  copies: { name: string; defaultValue: number; hint?: string }; pdf: { label: string; hint: string };
  reprint?: { lastPrinted: string; reasons: { value: string; label: string }[] }; submitLabel?: (n: number) => string; labels: L;
}) {
  const row = "flex min-h-14 cursor-pointer items-center gap-3 rounded-[10px] border border-line bg-surface px-3 peer-checked:border-2 peer-checked:border-primary peer-checked:bg-primary-soft";
  const opts = [...printers.map((p) => ({ id: p.id, title: p.name, Icon: Printer, note: p.online ? `${labels.ready} · ${p.where}` : `${labels.offline} ${p.offlineSince ?? ""}`.trim(), ok: p.online })),
    { id: "pdf", title: pdf.label, Icon: FileText, note: pdf.hint, ok: true }];
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium text-ink-2">{labels.printer}</legend>
        {opts.map((o) => (
          <label key={o.id} className="block">
            <input type="radio" name="printer" value={o.id} defaultChecked={o.id === (defaultPrinterId ?? printers.find((p) => p.online)?.id ?? "pdf")} className="peer sr-only" />
            <span className={row}>
              <o.Icon size={20} aria-hidden className="flex-none text-ink-2" />
              <span className="flex min-w-0 flex-1 flex-col"><b className="truncate">{o.title}</b>
                <span className={cn("flex items-center gap-1.5 text-sm", o.ok ? "text-ink-3" : "text-danger-ink")}>
                  <span aria-hidden className={cn("size-2.5 rounded-full", o.ok ? "bg-ok-ink" : "bg-danger-ink")} />{o.note}
                </span>
              </span>
              <Check size={18} aria-hidden className="invisible flex-none text-primary-ink [.peer:checked+span_&]:visible" />
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink-2">{labels.copies}</span>
        <Stepper name={copies.name} defaultValue={copies.defaultValue} min={1} max={99} labels={{ less: labels.less, more: labels.more }} />
        {copies.hint && <span className="text-sm text-ink-3">{copies.hint}</span>}
      </div>
      {reprint && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink-2">{labels.reason}</legend>
          <p className="mb-2 text-sm text-ink-3">{reprint.lastPrinted}</p>
          <div className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
            {reprint.reasons.map((r) => (
              <label key={r.value} className="flex-1 cursor-pointer">
                <input type="radio" name="reason" value={r.value} required className="peer sr-only" />
                <span className="flex min-h-11 items-center justify-center rounded-md px-2 text-center font-medium text-ink-2 peer-checked:bg-surface peer-checked:font-semibold peer-checked:text-ink peer-checked:shadow-sm">{r.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {submitLabel && <span className="sr-only">{submitLabel(copies.defaultValue)}</span>}
    </div>
  );
}
```

The page that uses `PrintSheet` wraps it in `<Form>` with its own submit button (`submitLabel` is for that button's text); the server action keeps calling `sendZpl` / the print bridge.

`src/components/ui/scan.tsx`:

```tsx
"use client";

import { useRef, useState } from "react";
import { Camera, CheckCircle2, X, XCircle } from "lucide-react";
import { ScanButton } from "@/components/scan-button";
import { cn } from "./cn";
import { inputClass } from "./field";

export function ScanInput({ name, label, defaultValue = "", placeholder, findLabel, scanTitle, scanHint, orTypeLabel, result }: {
  name: string; label: string; defaultValue?: string; placeholder: string; findLabel: string; scanTitle: string; scanHint: string; orTypeLabel: string;
  result?: { tone: "ok" | "danger"; title: string; detail: string };
}) {
  const [v, setV] = useState(defaultValue);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ScanButton onScan={(code) => { setV(code); queueMicrotask(() => input.current?.form?.requestSubmit()); }} title={scanTitle} hint={scanHint} label={scanTitle}
        className="flex min-h-22 w-full items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-primary-soft text-lg font-semibold text-ink" />
      <div className="flex items-center gap-3 text-sm text-ink-3 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{orTypeLabel}</div>
      <label className="flex flex-col gap-1.5">
        <span className="sr-only">{label}</span>
        <span className="flex">
          <input ref={input} name={name} value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={label}
            autoCapitalize="characters" autoComplete="off" className={cn(inputClass, "rounded-r-none font-mono")} />
          <button type="submit" className="rounded-r-[10px] bg-primary px-4 font-semibold text-on-primary">{findLabel}</button>
        </span>
      </label>
      {result && (
        <div role={result.tone === "danger" ? "alert" : "status"} className={cn("flex gap-3 rounded-[10px] px-4 py-3", result.tone === "ok" ? "bg-ok-bg text-ok-ink" : "bg-danger-bg text-danger-ink")}>
          {result.tone === "ok" ? <CheckCircle2 size={20} aria-hidden /> : <XCircle size={20} aria-hidden />}
          <span><b className="block">{result.title}</b>{result.detail}</span>
        </div>
      )}
    </div>
  );
}

/** Shrinks a photo so its long side is at most `max` px, as JPEG. */
async function shrink(file: File, max = 1600): Promise<File> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/jpeg", 0.82));
  return new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" });
}

export function PhotoUpload({ name, label, hint, takeLabel, removeLabel, max = 6 }: { name: string; label: string; hint?: string; takeLabel: string; removeLabel: string; max?: number }) {
  const [files, setFiles] = useState<File[]>([]);
  const field = useRef<HTMLInputElement>(null);
  const sync = (next: File[]) => {
    setFiles(next);
    const dt = new DataTransfer(); next.forEach((f) => dt.items.add(f));
    if (field.current) field.current.files = dt.files;
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink-2">{label}</span>
      <input ref={field} type="file" name={name} multiple hidden readOnly />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
        {files.map((f, i) => (
          <div key={i} className="relative aspect-square overflow-hidden rounded-[10px] border border-line bg-surface-sunken">
            <img src={URL.createObjectURL(f)} alt="" className="size-full object-cover" />
            <button type="button" aria-label={`${removeLabel} ${i + 1}`} onClick={() => sync(files.filter((_, j) => j !== i))}
              className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full bg-ink text-surface"><X size={16} aria-hidden /></button>
          </div>
        ))}
        {files.length < max && (
          <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] border-2 border-dashed border-primary bg-primary-soft text-sm font-semibold text-primary-ink">
            <Camera size={22} aria-hidden />{takeLabel}
            <input type="file" accept="image/*" capture="environment" multiple className="sr-only"
              onChange={async (e) => { const picked = await Promise.all([...(e.target.files ?? [])].map((f) => shrink(f))); sync([...files, ...picked].slice(0, max)); e.target.value = ""; }} />
          </label>
        )}
      </div>
      {hint && <span className="text-sm text-ink-3">{hint}</span>}
    </div>
  );
}
```

- [ ] **Step 4: Run** — `npx vitest run src/components/ui/labels-scan.test.tsx` → PASS.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/label.tsx src/components/ui/print-sheet.tsx src/components/ui/scan.tsx src/components/ui/labels-scan.test.tsx
git commit -m "feat(ui): label preview, print sheet, scan input and photo upload"
git push
```

---

### Task 16: Barrel export and the `/ui` gallery

**Files:**
- Create: `src/components/ui/index.ts`, `src/app/(app)/ui/page.tsx`, `src/app/(app)/ui/gallery.tsx`

**Interfaces:**
- Consumes: every component above.
- Produces: `import { Button, Select, DataTable, … } from "@/components/ui"`; page `/ui`.

- [ ] **Step 1: Barrel** — `src/components/ui/index.ts`

```ts
export { cn } from "./cn";
export { useIsPhone } from "./use-is-phone";
export { ThemeProvider, ThemeSwitch } from "./theme";
export { isThemedRoute, THEMED_ROUTES } from "./themed-routes";
export { Button, buttonClass, type ButtonProps } from "./button";
export { Field, Input, Textarea, InputGroup, Stepper, inputClass } from "./field";
export { Checkbox, RadioGroup, Switch, OptionCards } from "./choice";
export { Sheet } from "./sheet";
export { OptionList, type Option } from "./option-list";
export { Select } from "./select";
export { Combobox } from "./combobox";
export { DatePicker, ShiftPicker, formatDate, addDays, todayIso } from "./date-picker";
export { StatusBadge, Alert, Toast, EmptyState, Skeleton, TONE_CLASS, type Tone } from "./status";
export { Dialog, Drawer } from "./overlay";
export { DataTable, Pager, type Column, type BulkAction } from "./data-table";
export { StatTile, ProgressBar, Money, formatINR, History } from "./data";
export { PageHeader, Tabs, Chips, Steps } from "./nav";
export { AppShell, type ShellLabels } from "./app-shell";
export { TaskCard, ApprovalCard, LotCard } from "./work-cards";
export { LabelPreview } from "./label";
export { PrintSheet } from "./print-sheet";
export { ScanInput, PhotoUpload } from "./scan";
```

- [ ] **Step 2: Page** — `src/app/(app)/ui/page.tsx`

```tsx
import { connection } from "next/server";
import { requireUser } from "@/server/auth/guard";
import { Gallery } from "./gallery";

export const instant = false;

/** Every component with fake data, for checking on a phone. Open to any signed-in user; not in any menu. */
export default async function UiPage() {
  await connection();
  await requireUser();
  return <Gallery />;
}
```

(Confirm `requireUser` is exported from `src/server/auth/guard.ts`; CLAUDE.md says Home, Account and Sync use it.)

- [ ] **Step 3: Gallery** — `src/app/(app)/ui/gallery.tsx`, a client component with one `<section id="…">` per group, in this order and with these fixtures (long names on purpose, see Review Focus 2):

```tsx
"use client";

import { useState } from "react";
import { Inbox, Move, Printer, Truck, Box } from "lucide-react";
import {
  Alert, ApprovalCard, Button, Checkbox, Chips, Combobox, DataTable, DatePicker, Dialog, Drawer, EmptyState, Field, History, Input,
  InputGroup, LabelPreview, LotCard, Money, OptionCards, PageHeader, PhotoUpload, PrintSheet, ProgressBar, RadioGroup, ScanInput, Select,
  ShiftPicker, Skeleton, StatTile, StatusBadge, Stepper, Steps, Switch, Tabs, TaskCard, Textarea, ThemeSwitch, Toast, type Column,
} from "@/components/ui";

const LONG = "Polypropylene grey granules H110MA from Shree Polymers Private Limited, 25 kg bags";
type Lot = { id: string; lot: string; material: string; qty: string; bin: string; tone: "ok" | "warn" | "danger"; status: string };
const LOTS: Lot[] = [
  { id: "1", lot: "RM-2412-0087", material: LONG, qty: "1,500 kg", bin: "RM · A-03", tone: "warn", status: "Waiting QC" },
  { id: "2", lot: "RM-2412-0086", material: "ABS natural", qty: "750 kg", bin: "RM · B-11", tone: "ok", status: "Passed" },
  { id: "3", lot: "RM-2412-0081", material: "Brass insert M4", qty: "12,000 pcs", bin: "RM · C-02", tone: "danger", status: "Rejected" },
];
const COLS: Column<Lot>[] = [
  { key: "lot", header: "Lot no.", cell: (r) => r.lot, mono: true, card: "code" },
  { key: "material", header: "Material", cell: (r) => r.material, card: "title" },
  { key: "qty", header: "Qty", cell: (r) => r.qty, align: "right", card: "meta" },
  { key: "bin", header: "Store · Bin", cell: (r) => r.bin, card: "meta" },
  { key: "status", header: "Status", cell: (r) => <StatusBadge tone={r.tone}>{r.status}</StatusBadge>, card: "badge" },
];
const STORES = [{ value: "RM", label: "RM store", hint: "Raw material · 14 bins" }, { value: "REGRIND", label: "Regrind store" },
  { value: "WIP", label: "WIP store" }, { value: "FG", label: "FG store with a deliberately long name for the phone check" }];
const MATERIALS = [{ value: "m1", label: LONG, hint: "RM-PP-0012 · 1,240 kg" }, { value: "m2", label: "ABS natural", hint: "RM-ABS-0004 · 750 kg" },
  { value: "m3", label: "PP black masterbatch", hint: "RM-MB-0031 · 60 kg" }];

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return <section id={id} className="flex flex-col gap-3"><h2 className="text-xl font-semibold">{title}</h2>{children}</section>;
}

export function Gallery() {
  const [dialog, setDialog] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState(false);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-10">
      <PageHeader crumbs={[{ href: "/dashboard", label: "Home" }]} title="UI components" subtitle="Every part of the app, with sample data"
        actions={<ThemeSwitch />} />

      <Section id="buttons" title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button>Accept lot</Button><Button variant="secondary">Save draft</Button><Button variant="ghost">Cancel</Button>
          <Button variant="danger">Reject 500 pcs</Button><Button variant="danger-outline">Put on hold</Button>
          <Button loading loadingLabel="Saving…">Accept lot</Button><Button disabled>Accept lot</Button>
        </div>
        <Button block>Confirm and move 1,500 kg</Button>
      </Section>

      <Section id="forms" title="Forms">
        <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
          <Field label="Supplier invoice no." required hint="As printed on the bill" htmlFor="inv"><Input id="inv" name="inv" placeholder="SP/24-25/1187" /></Field>
          <Field label="Quantity received" required hint="PO balance: 2,000 kg"><InputGroup suffix="kg"><Input name="qty" aria-label="Quantity received" defaultValue="1500" /></InputGroup></Field>
          <Field label="Bags counted" error="62 × 25 kg = 1,550 kg, not 1,500 kg" htmlFor="bags"><Input id="bags" name="bags" defaultValue="62" invalid /></Field>
          <Field label="Good pieces"><Stepper name="good" defaultValue={480} /></Field>
          <Select name="store" label="Move to store" options={STORES} placeholder="Pick a store" />
          <Combobox name="material" label="Material" options={MATERIALS} recent={["m2"]} placeholder="Pick a material" searchPlaceholder="Type name or code" emptyText="No material matches" />
          <DatePicker name="day" label="Received on" placeholder="Pick a day" quick={[{ label: "Today", days: 0 }, { label: "Yesterday", days: -1 }]} />
          <ShiftPicker name="shift" label="Shift" defaultValue="B" shifts={[{ value: "A", label: "A", hint: "6 am – 2 pm" }, { value: "B", label: "B", hint: "2 pm – 10 pm" }, { value: "C", label: "C", hint: "10 pm – 6 am" }]} />
          <div><Checkbox name="sealed" label="Bags sealed and dry" defaultChecked /><Switch name="print" label="Print label after saving" defaultChecked /></div>
          <RadioGroup name="dest" label="Send to" defaultValue="RM" options={[{ value: "RM", label: "RM store" }, { value: "QC", label: "QC hold area" }]} />
          <div className="md:col-span-2"><OptionCards name="result" label="QC result" options={[
            { value: "ACCEPT", label: "Accept", hint: "All 1,500 kg", tone: "ok" }, { value: "PART", label: "Accept part", hint: "Split the lot", tone: "warn" },
            { value: "RETURN", label: "Return", hint: "All to supplier", tone: "danger" }]} /></div>
          <Field label="Remarks" htmlFor="rem" className="md:col-span-2"><Textarea id="rem" name="remarks" placeholder="Torn bags, wet packing, anything QC should know" /></Field>
          <div className="md:col-span-2"><PhotoUpload name="photos" label="Photos of the defect" hint="Shrunk on the phone before upload" takeLabel="Take photo" removeLabel="Remove photo" /></div>
        </form>
      </Section>

      <Section id="table" title="Data table">
        <DataTable caption="Lots" rows={LOTS} rowId={(r) => r.id} columns={COLS} selectable onOpen={() => setDrawer(true)}
          labels={{ selected: (n) => `${n} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id) => `Select lot ${id}` }}
          bulk={[{ label: "Move", icon: <Move size={16} />, onRun: () => setToast(true), primary: true }, { label: "Print labels", icon: <Printer size={16} />, onRun: () => {} }]}
          toolbar={<Chips label="Store" items={[{ href: "#table", label: "RM store", active: true }, { href: "#table", label: "FG store", active: false }]} />} />
      </Section>

      <Section id="status" title="Status and feedback">
        <div className="flex flex-wrap gap-2">
          <StatusBadge tone="ok">Passed</StatusBadge><StatusBadge tone="warn">Waiting QC</StatusBadge><StatusBadge tone="danger">Rejected</StatusBadge>
          <StatusBadge tone="info">In transit</StatusBadge><StatusBadge tone="neutral">Draft</StatusBadge>
        </div>
        <Alert tone="warn" title="PP grey granules below reorder point" action="Raise PR">620 kg left, reorder at 1,000 kg.</Alert>
        <Alert tone="danger" title="This lot is already issued">RM-2412-0075 went to M-04 at 10:42. Scan another lot.</Alert>
        <EmptyState icon={Inbox} title="Nothing waiting for you">New GRNs for QC will show up here.</EmptyState>
        <div className="flex flex-col gap-2"><Skeleton className="h-5 w-3/5" /><Skeleton className="h-12 w-full" /></div>
        <Button variant="secondary" onClick={() => setToast(true)}>Show a toast</Button>
        {toast && <Toast message="Moved 1,500 kg to RM › A-03" action={{ label: "Undo", onClick: () => setToast(false) }} onDone={() => setToast(false)} />}
      </Section>

      <Section id="data" title="Numbers">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] gap-3">
          <StatTile label="Machines running" value="9" unit="of 12" note="2 stopped" noteTone="danger" />
          <StatTile label="Today's output" value="18,240" unit="pcs" progress={{ value: 18240, max: 24000 }} note="76% of plan" />
          <StatTile label="Lot value" value={<Money amount={124500} canSee />} />
          <StatTile label="Lot value" value={<Money amount={124500} canSee={false} />} />
        </div>
        <ProgressBar value={18} max={24} label="Boxes loaded" />
        <History items={[{ id: "1", title: "Moved to RM › A-03", when: "13 Dec, 10:42", who: "Suresh (Store)", tone: "ok" },
          { id: "2", title: "QC passed", when: "13 Dec, 10:15", who: "Anita (QC)", tone: "ok" }, { id: "3", title: "GRN-1043 created", when: "13 Dec, 09:20", who: "Suresh (Store)" }]} />
      </Section>

      <Section id="nav" title="Navigation">
        <Tabs variant="segmented" label="My work" items={[{ href: "#nav", label: "To do", active: true, count: 6 }, { href: "#nav", label: "Waiting", active: false, count: 3 }, { href: "#nav", label: "Done", active: false }]} />
        <Tabs variant="underline" label="Stores" items={[{ href: "#nav", label: "Lots", active: true }, { href: "#nav", label: "Bins", active: false }, { href: "#nav", label: "Counts", active: false, count: 2 }]} />
        <Steps label="Receive" steps={[{ label: "Truck", state: "done" }, { label: "Weigh", state: "done" }, { label: "Count bags", state: "now" }, { label: "Label", state: "todo" }]} />
      </Section>

      <Section id="cards" title="Work cards">
        <TaskCard icon={Truck} title={`Unload truck MH 04 KX 2291 · ${LONG}`} meta={["Shree Polymers", "PO-2412-031"]} urgency={{ tone: "danger", label: "Waiting 35 min" }} action={{ href: "#cards", label: "Start unloading", primary: true }} />
        <TaskCard icon={Box} title="Put away 2 lots after QC" meta={["RM-2412-0086", "+1 more"]} urgency={{ tone: "warn", label: "Due by 6 pm" }} href="#cards" />
        <ApprovalCard kind="Debit note · needs your approval" title="Return 12,000 brass inserts to Mehta Metals"
          facts={[{ label: "Value", value: <Money amount={48600} canSee /> }, { label: "Lot", value: "RM-2412-0081" }, { label: "Raised by", value: "Anita (QC)" }]}
          reason="Thread depth out of tolerance on 3 of 5 samples. 2 photos attached." limitNote="Within your limit of ₹ 1,00,000" urgency={{ tone: "warn", label: "2 h left" }}
          sendBack={<Button variant="danger-outline" onClick={() => setDialog(true)}>Send back</Button>} approve={<Button>Approve</Button>} />
        <LotCard lot="RM-2412-0087" name={LONG} source="GRN-1043 · 12 Dec" qty="1,500" unit="kg" location="RM store › A-03"
          status={{ tone: "ok", label: "Passed QC" }} hint={{ tone: "info", label: "Use first (FIFO)" }}
          journey={[{ label: "Gate", state: "done" }, { label: "IQC", state: "done" }, { label: "RM store", state: "now" }, { label: "Issued", state: "todo" }]}
          actions={<><Button variant="secondary">History</Button><Button>Move</Button></>} />
      </Section>

      <Section id="labels" title="Labels and scanning">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(260px,100%),1fr))] gap-6">
          <LabelPreview kind="lot" code="RM-2412-0087" name="PP grey granules H110MA" facts={[{ label: "Qty", value: "1,500 kg · 60 bags" }, { label: "GRN", value: "GRN-1043" }]} band={{ text: "QC PASSED", right: "USE BY 13 JUN 27" }} />
          <LabelPreview kind="hold" code="RM-2412-0081" name="Brass insert M4" facts={[{ label: "Qty", value: "12,000 pcs" }]} band={{ text: "ON HOLD · DO NOT USE", outline: true }} />
          <LabelPreview kind="bin" code="RM-A-03" name="RM store · Rack A · Level 3" facts={[{ label: "Plant", value: "Bhiwadi 1" }]} />
        </div>
        <form onSubmit={(e) => e.preventDefault()} className="grid gap-6 md:grid-cols-2">
          <PrintSheet printers={[{ id: "p1", name: "Store printer", where: "near gate", online: true }, { id: "p2", name: "QC printer", where: "QC lab", online: false, offlineSince: "09:10" }]}
            copies={{ name: "copies", defaultValue: 2, hint: "1 per 30 bags" }} pdf={{ label: "PDF on A4", hint: "For any office printer · 8 per sheet" }}
            reprint={{ lastPrinted: "Last printed 13 Dec 09:24 by Suresh", reasons: [{ value: "TORN", label: "Torn / wet" }, { value: "LOST", label: "Lost" }, { value: "WRONG", label: "Wrong" }] }}
            labels={{ printer: "Printer", copies: "Copies", ready: "Ready", offline: "Offline since", reason: "Why reprint?", less: "Less", more: "More" }} />
          <ScanInput name="lot" label="Lot number" placeholder="RM-…" findLabel="Find" scanTitle="Scan lot tag" scanHint="Hold the QR inside the frame" orTypeLabel="or type the number"
            result={{ tone: "ok", title: "RM-2412-0087", detail: "PP grey granules · 1,500 kg · RM › A-03" }} />
        </form>
      </Section>

      <Dialog open={dialog} onOpenChange={setDialog} title="Send back to Anita?" description="She will be told and can raise it again."
        actions={<><Button variant="secondary" onClick={() => setDialog(false)}>Cancel</Button><Button variant="danger" onClick={() => setDialog(false)}>Send back</Button></>} />
      <Drawer open={drawer} onOpenChange={setDrawer} overline="Lot" title="RM-2412-0087" footer={<Button onClick={() => setDrawer(false)}>Move</Button>}>
        <History items={[{ id: "1", title: "Moved to RM › A-03", when: "13 Dec, 10:42", who: "Suresh", tone: "ok" }]} />
      </Drawer>
    </div>
  );
}
```

- [ ] **Step 4: Run** — `npm run typecheck && npx eslint src && npm run build` → PASS. `npm run dev`, open `/ui` signed in: every section renders, theme switch flips the whole page, Select opens a dropdown on laptop and a bottom sheet in phone view, Drawer opens from a table row.

- [ ] **Step 5: Commit and push**

```bash
git add src/components/ui/index.ts "src/app/(app)/ui"
git commit -m "feat(ui): /ui gallery with every component and long sample data"
git push
```

---

### Task 17: `ui:check` — screenshots, phone overflow and accessibility

**Files:**
- Create: `scripts/ui-check.ts`
- Modify: `package.json` (script), `.gitignore` (`ui-check-output/`)

**Interfaces:**
- Consumes: a running app (`npm run dev` or `npm start`) at `UI_CHECK_URL` (default `http://localhost:3000`), a demo login from the seed (`UI_CHECK_EMAIL`, `UI_CHECK_PASSWORD`).
- Produces: `npm run ui:check` → exits 1 on any overflow or serious/critical axe issue; screenshots in `ui-check-output/<page>-<width>-<theme>.png`.

- [ ] **Step 1: Write the script** — `scripts/ui-check.ts`

```ts
// Usage: UI_CHECK_EMAIL=… UI_CHECK_PASSWORD=… npm run ui:check   (app running at UI_CHECK_URL, default http://localhost:3000)
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const BASE = process.env.UI_CHECK_URL ?? "http://localhost:3000";
const PAGES = ["/ui", "/dashboard", "/stock", "/grn", "/quality", "/orders"];
const WIDTHS = [390, 1280];
const THEMES = ["light", "dark"] as const;
const OUT = "ui-check-output";
const SCROLLERS = ".overflow-x-auto, [data-scroll-x]";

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
  const browser = await chromium.launch();
  let failed = false;
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
      const page = await ctx.newPage();
      await page.goto(`${BASE}/login`);
      await page.getByLabel(/email/i).fill(process.env.UI_CHECK_EMAIL ?? "");
      await page.getByLabel(/password/i).fill(process.env.UI_CHECK_PASSWORD ?? "");
      await page.getByRole("button", { name: /sign in/i }).click();
      await page.waitForURL((u) => !u.pathname.startsWith("/login"));
      await page.evaluate((t) => localStorage.setItem("theme", t), theme);
      for (const path of PAGES) {
        await page.goto(BASE + path, { waitUntil: "networkidle" });
        const name = `${path.replaceAll("/", "_") || "_root"}-${width}-${theme}`;
        await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
        const bad = await overflow(page);
        if (bad.length) { failed = true; console.error(`OVERFLOW ${name}: ${bad.join(" | ")}`); }
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
        const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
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
```

Add to `package.json` scripts: `"ui:check": "tsx scripts/ui-check.ts"`, and `ui-check-output/` to `.gitignore`. Read `src/app/(auth)/login` first and adjust the three login selectors to its real labels and button text.

- [ ] **Step 2: Run it against the dev server**

```bash
npm run dev   # separate terminal
UI_CHECK_EMAIL=<seeded admin email> UI_CHECK_PASSWORD=<its password> npm run ui:check
```

Expected on the first run: it may report issues on old screens. Fix every `/ui` issue in the component that causes it (add a test to that component's test file that pins the fix). For old screens, fix only overflow and colour-contrast problems caused by the shims; log anything else in the PR description for step 3.

- [ ] **Step 3: Re-run** until `ui:check passed`. Open a few screenshots (`ui-check-output/_ui-390-dark.png`, `_stock-390-light.png`) and look at them.

- [ ] **Step 4: Commit, push, open the pull request**

```bash
git add scripts/ui-check.ts package.json .gitignore
git commit -m "test(ui): ui:check — phone overflow, axe and screenshots for /ui and five screens"
git push
gh pr create --base main --title "UI foundation: components, app frame, /ui gallery" --body "$(cat <<'EOF'
Step 1 of the go-live plan. Spec: docs/superpowers/specs/2026-12-13-ui-foundation-design.md. Plan: docs/superpowers/plans/2026-12-13-ui-foundation.md.

- New components in src/components/ui (tokens, light/dark, phone + laptop)
- New app frame (top bar, side rail, phone tab bar with Scan, theme menu)
- Old helpers re-styled so every screen updates; old screens stay light until rebuilt
- /ui gallery; npm run ui:check (overflow, axe, screenshots)

No database changes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

- [ ] **Step 5: Owner check** — send the Vercel preview link from the PR to the owner to open `/ui` and two old screens on a phone before merging.
