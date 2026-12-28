// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PressSplit } from "./parts-check";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/quality", useSearchParams: () => new URLSearchParams() }));

const insert = { itemId: "i1", code: "INS-M6", name: "Brass insert M6", uom: "NOS", perPart: 4 };
const form = (rules: Parameters<typeof PressSplit>[0]["rules"]) => render(<PressSplit action={async () => undefined} bookingId="b1" qty={10} rules={rules} />);

describe("regrind of parts with bought-out parts in them", () => {
  it("asks how many came out good once parts go to regrind, and shows the rest as scrapped", async () => {
    form({ bops: [insert] });
    expect(screen.queryByText(/Take these out/)).toBeNull();
    await userEvent.type(screen.getByLabelText("Loose parts to regrind"), "5");
    expect(screen.getByText("Extract BOPs, then regrind")).toBeInTheDocument();
    expect(screen.getByText(/20 in these parts, 4 in each/)).toBeInTheDocument();
    const good = screen.getByLabelText("Came out good");
    expect(good).toBeRequired();
    expect(good).toHaveValue(null); // counted, never suggested
    await userEvent.type(good, "18");
    expect(screen.getByText("2")).toBeInTheDocument();
    await userEvent.clear(good);
    await userEvent.type(good, "21");
    expect(screen.getByText(/Only 20 INS-M6/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /All of them are out/ })).toBeRequired();
  });

  it("asks nothing more of plain parts, and says why when they can't be reground", async () => {
    const { unmount } = form({ bops: [] });
    await userEvent.type(screen.getByLabelText("Loose parts to regrind"), "5");
    expect(screen.queryByRole("checkbox")).toBeNull();
    unmount();
    form({ why: "The BOM has no resin.", bops: [] });
    expect(screen.getByLabelText("Loose parts to regrind")).toBeDisabled();
    expect(screen.getByText("The BOM has no resin.")).toBeInTheDocument();
  });
});
