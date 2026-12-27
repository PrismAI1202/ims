# UI foundation: components, app frame and gallery

Date: 13 Dec 2026 · Status: for owner review · Step 1 of the go-live plan

## Why

Today's screens are hard to use on the floor. Before rebuilding the store screens for the pilot, the app needs one set of easy, consistent building blocks that work on a phone and a laptop, in light and dark. The look was approved on the design page: https://claude.ai/artifact/ABQa26jyenhPNrHy9g8fYw (33 components, tokens, brand book).

Go-live plan this step belongs to:

1. **UI foundation** (this spec)
2. Go-live readiness (separate spec, runs in parallel): staging, production clean-up, backups, print bridge, firm/plant columns
3. Store screens + pilot in the RM store: My work, Scan, Gate & receive, incoming QC, Put away / move
4. Machine tracking and the hour-by-hour plan
5. Rest of the floor
6. PRD v3

## Success looks like

- Every existing screen gets the new colours, type, buttons and fields on day one, without being rewritten (shims, below).
- A new app frame: slim white top bar, side menu on laptop, bottom tab bar with a Scan button on phone, light/dark/system theme.
- A `/ui` page shows every component in both themes, so the owner can check them on a phone.
- Nothing on any screen sticks out past a 390px-wide phone screen.
- CI stays green and every merge to `main` deploys to Vercel as today.

## Not in this step

- Rebuilding screens or flows (steps 3 and 5).
- The machine components (MachineBoard, PlanTimeline) and the Excel components (EditableGrid, ImportExcel). They need new data and come with step 4 and the screens that use them. BatchScan comes with the dispatch screens.
- The print bridge, multi-plant data, and the plant switcher's behaviour (step 2 / PRD v3). In this step the top bar shows the plant name as plain text.
- Hindi text. Components take all text through props, so it can be added later.

## Design decisions

### 1. Tokens and theme

- The colour, type, spacing and radius tokens from the design page's `tokens.json` become CSS variables in `src/app/globals.css`, mapped into Tailwind 4 with `@theme inline` (as today). Light values sit on `:root`; dark values sit on `[data-theme="dark"]`.
- Theme switching uses `next-themes` with `attribute="data-theme"` and System / Light / Dark. A Tailwind custom variant `dark` matches `[data-theme=dark]`. The theme is chosen on the Account page.
- Print stylesheets force light. Labels are never themed.
- **Old screens stay light until they are rebuilt.** They hard-code `bg-white`, `text-white` and hex colours in about 130 places, so the app frame wraps them in a light-only area (`data-theme="light"` re-declares the light values). The frame, `/ui` and every rebuilt screen follow the chosen theme. A route list in `src/components/ui/themed-routes.ts` says which pages follow the theme; each rebuilt screen adds itself there.
- Components use the tokens only, never Tailwind `dark:` utilities, so the light-only area works without exceptions.
- Fonts: IBM Plex Sans, IBM Plex Mono and IBM Plex Sans Devanagari, loaded with `next/font/google` (self-hosted at build, no runtime call to Google). Archivo is removed.
- **Old token names keep working.** `canvas`, `ink`, `ink-2`, `ink-3`, `line`, `border`, `accent`, `accent-hover`, `danger`, `ok`, `warn-bg`, `info-bg` and the `shell` family are re-pointed to the new values (e.g. `accent` → `primary`). That way the 37 existing pages change look without edits. They are removed when the last screen stops using them.

### 2. Components

New folder `src/components/ui/`, one file per component, shadcn/ui style: Radix primitives (the `radix-ui` package) are copied into our own files and styled with Tailwind. We own the code; there is no component-library dependency to fight.

| Group | Components (this step) | Built on |
|---|---|---|
| Actions | Button (primary, secondary, ghost, danger, danger-outline; sizes phone/laptop; loading) | — |
| Forms | Field (label, hint, error, unit suffix), Input, Textarea, Stepper (− / +), Select, Combobox, Checkbox, Radio, Switch, OptionCards, DatePicker + ShiftPicker, PhotoUpload, ScanInput | Select and Combobox share one `cmdk` option list (keyboard for free), shown in a Radix Popover on laptop and a `vaul` bottom sheet on phone; Radix Checkbox / RadioGroup / Switch |
| Data | DataTable (toolbar, filter chips, sort, row select, bulk bar, pagination, phone cards), StatTile, ProgressBar, Money, History | the current `StackTable` idea, rebuilt |
| Status & feedback | StatusBadge, Alert, Toast, EmptyState, Skeleton | Radix Toast |
| Overlays | Dialog, Sheet (bottom sheet on phone), Drawer (side panel on laptop, full screen on phone) | Radix Dialog, `vaul` |
| Navigation | AppShell (top bar, side rail, bottom tab bar), PageHeader (breadcrumb, actions), Tabs (segmented, underline), Chips, Steps | Radix Tabs |
| Work cards | TaskCard, ApprovalCard, LotCard | composed from the above |
| Labels & scanning | Label (on-screen preview of RM / WIP / hold / FG box / bin labels), PrintSheet (printer, copies, reprint reason, PDF fallback), Scanner (camera view with instant OK/wrong answer) | existing `zpl.ts`, `scan-button.tsx` (zxing) |

Rules every component follows:

- **One component, two sizes of screen.** Below 768px: Select, DatePicker and Combobox open as bottom sheets; DataTable shows cards; Drawer is full screen; AppShell shows the bottom tab bar. Above: dropdowns, tables, side panel, side rail. This uses CSS where possible, and otherwise one `useIsPhone()` hook (matchMedia), so server rendering stays simple.
- **Sizes:** 48px controls on phone, 40px on laptop. Input text is never below 16px.
- **Forms stay real forms.** Every input takes `name` and posts a normal form value. Select, Combobox and DatePicker render a hidden `<input>`. They work inside the existing `<Form>` (`components/form.tsx`), which keeps its job: browser required-checks, in-place server errors, `aria-invalid` highlighting, `inert` while sending. Field reads `aria-invalid` to show its error state, so server-named fields light up as they do today.
- **Words with colours.** StatusBadge, Alert and Label always carry a word and an icon; the status colours are used for nothing else.
- **All text comes in through props** (no strings inside components), ready for Hindi later.
- **Accessible:** visible focus ring, labels tied to inputs, icon-only buttons carry `aria-label`, contrast ≥ 4.5:1 in both themes (checked on the design page).

### 3. App frame

`src/app/(app)/layout.tsx` switches from the dark sidebar to `AppShell`:

- **Top bar** (white / surface): plant name (plain text this step), global "Scan or search" box on laptop that opens Traceability (`/trace?q=<code>`, which already finds any lot, box or heat number), notifications bell (links to Home; its count comes with step 3), avatar menu (Account, Theme, Sign out). Sign out moves out of the page corner and into this menu.
- **Laptop:** side rail built from `navFor(views)`. Waiting counts per entry come in step 3, with the My work screen.
- **Phone:** bottom tab bar from `tabsFor(views)`, with a raised Scan button in the middle that opens the camera (existing `ScanButton`) and goes to `/trace?q=<code>`. The tabs stay role-based, as today.
- Print: the frame is hidden.

### 4. Gallery

`/ui` (open to any signed-in user, not in any menu, no new view or migration) renders every component in all its states with fake data. It has a Light / Dark / System switch, and the same sections and examples as the design page. It is the place to check a component on a phone before a screen uses it.

### 5. Moving existing screens over

1. **Shims first (same release as the tokens):** `inputCls`, `btnCls`, `btnSecondaryCls`, `btnOkCls`, `btnWarnCls`, `btnDangerCls` in `flash.tsx`, and `PageHeader`, `Card`, `Badge`, `Chip`, `StatTile`, `DataTable`, `SegmentedTabs` in `ui.tsx`, keep their names and props but take the new look (class strings re-pointed, or a thin wrapper over the new component). Every screen improves without edits.
2. **Screens are then rebuilt one by one in steps 3–5** using `src/components/ui/` directly.
3. **The old helpers and old token names are deleted** once nothing imports them (a lint rule `no-restricted-imports` warns on new uses from step 3 on).

### 6. New dependencies

`radix-ui`, `vaul`, `cmdk`, `next-themes`. Dev: `@testing-library/react`, `@testing-library/user-event`, `jsdom`, `@axe-core/playwright`. Each is checked for React 19 / Next 16 support before it is added. Before writing code, the Next 16 docs in `node_modules/next/dist/docs/` are read for `next/font` and anything else unfamiliar (AGENTS.md).

## Testing

- **Unit (Vitest + Testing Library, jsdom set per file):** each form component posts the right `name`/value inside a real `<form>`; Select/Combobox keyboard use; Field shows the error for `aria-invalid`; DataTable selection and bulk bar; Money formats Indian grouping and hides without `cost.view`; StatusBadge always renders its word.
- **Screens (Playwright, new `npm run ui:check`):** `/ui` and five existing pages (Home, Stores, GRN, Quality, Orders) at 390px and 1280px, light and dark:
  - screenshots saved for review;
  - a check that nothing extends past the screen edge outside the scroll areas (the same check used on the design page);
  - an axe scan with no serious or critical issues.
- **Existing tests:** the whole current suite (unit + integration) must still pass. CI already runs typecheck, eslint, tests and build before the Vercel deploy. `ui:check` is added to CI after the first release, once its baseline is stable.

## Release

- Work happens on a branch, `feature/ui-foundation`, in small pull requests, each one green in CI and checked on its Vercel preview link on a phone before merging:
  1. tokens + fonts + theme + shims;
  2. form components;
  3. data, status and overlay components;
  4. app frame;
  5. work cards, labels and scanning;
  6. `/ui` gallery and `ui:check`.
- Merging to `main` deploys to production. The app is not yet in daily use, so the risk is low. Every merge still gets a quick look at the live site afterwards.
- Rollback is the usual Vercel "promote previous deployment". This step has no database changes.

## Open points

- The plant switcher stays plain text until multi-plant data exists (step 2).
- Wall-screen (TV) mode for the machine board is decided in step 4.
- Which printers and label sizes are in the factory (asked of the owner) affects PrintSheet's printer list. The component itself does not depend on it.
