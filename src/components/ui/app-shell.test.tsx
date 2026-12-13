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
