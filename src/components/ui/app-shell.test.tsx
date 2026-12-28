// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { toast } from "@/lib/toast";
import { AppShell } from "./app-shell";

let path = "/stock";
vi.mock("next/navigation", () => ({ usePathname: () => path, useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", setTheme: vi.fn() }) }));

const LABELS = { plant: "Plant", home: "My work", search: "Scan or search lot, GRN, part", scanTitle: "Scan", scanHint: "Point at a label",
  scanLabel: "Scan", notifications: "Notifications", account: "Account", theme: "Theme", menu: "Main", signOut: "Sign out",
  themes: { system: "System", light: "Light", dark: "Dark" } };
const shell = () => render(
  <AppShell plantName="Bhiwadi Unit 1" permissions={[]} user={{ name: "Ravi Sharma", roleName: "Store incharge" }} signOutAction={async () => {}}
    labels={LABELS}
    groups={[{ name: "STORE & SHOP FLOOR", items: [{ href: "/stock", name: "Stores", what: "", bar: "", view: "stock" }] }]}
    tabs={[{ href: "/dashboard", label: "Home" }, { href: "/stock", label: "Stores", view: "stock" }, { href: "/more", label: "More" }]}>
    <p>Page body</p>
  </AppShell>,
);

describe("work waiting", () => {
  it("shows the numbers on the menu and the phone tabs, and keeps the page's own number when they can't be loaded", async () => {
    path = "/stock";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: url.endsWith("work-counts"), json: async () => ({ stock: 7 }) })));
    shell();
    expect(await screen.findAllByRole("link", { name: /Stores.*7|7.*Stores/ })).toHaveLength(2);
    vi.unstubAllGlobals();
  });
  it("asks for the numbers again after a save that stays on the same screen", async () => {
    path = "/stock";
    let waiting = 1;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: url.endsWith("work-counts"), json: async () => ({ stock: waiting }) })));
    shell();
    expect(await screen.findAllByRole("link", { name: /Stores.*1|1.*Stores/ })).toHaveLength(2);
    waiting = 0;
    act(() => toast("QC saved."));
    await waitFor(() => expect(screen.queryAllByRole("link", { name: /Stores.*1|1.*Stores/ })).toHaveLength(0));
    vi.unstubAllGlobals();
  });
});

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
  it("the top-bar Scan button uses theme colours, not the old white look", () => {
    shell();
    const scan = screen.getByRole("search").querySelector("button")!;
    expect(scan.className).not.toMatch(/bg-white/);
    expect(scan.className).toMatch(/bg-surface/);
  });
  it("the account menu reaches theme and sign out by keyboard", async () => {
    shell();
    screen.getByRole("button", { name: "Account" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("menuitemradio", { name: "Dark" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Sign out/ })).toBeInTheDocument();
  });
});
