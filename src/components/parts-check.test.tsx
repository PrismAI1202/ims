// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { BopRecovery, useBopRecovery, type RegrindRules } from "./bop-recovery";
import { FailedSplit, num } from "./parts-check";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/quality", useSearchParams: () => new URLSearchParams() }));

const insert = { itemId: "i1", code: "INS-M6", name: "Brass insert M6", uom: "NOS", perPart: 4 };
/** The failed rows with what comes out of them, as PDI shows them. */
function Rows({ rules }: { rules: RegrindRules }) {
  const [split, setSplit] = useState({ regrind: "", scrap: "" }), bop = useBopRecovery(rules, num(split.regrind));
  return <><FailedSplit split={split} setSplit={setSplit} max={10} rules={rules} /><BopRecovery rules={rules} state={bop} /></>;
}
const form = (rules: RegrindRules) => render(<Rows rules={rules} />);

describe("regrind of parts with bought-out parts in them", () => {
  it("asks how many came out good once parts go to regrind, and shows the rest as damaged", async () => {
    form({ bops: [insert] });
    expect(screen.queryByText(/Take these out/)).toBeNull();
    await userEvent.type(screen.getByLabelText("Extract BOPs, then regrind"), "5");
    expect(screen.getByText("Extract BOPs, then regrind")).toBeInTheDocument();
    expect(screen.getByText(/20 in these parts, 4 in each/)).toBeInTheDocument();
    const good = screen.getByLabelText("Extracted");
    expect(good).toBeRequired();
    expect(good).toHaveValue(null); // counted, never suggested
    await userEvent.type(good, "18");
    expect(screen.getByText("2")).toBeInTheDocument();
    await userEvent.clear(good);
    await userEvent.type(good, "21");
    expect(screen.getByText(/Only 20 INS-M6/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("scraps the parts something couldn't be taken out of, and says how many are left to regrind", async () => {
    form({ bops: [insert] });
    await userEvent.type(screen.getByLabelText("Extract BOPs, then regrind"), "5");
    await userEvent.type(screen.getByLabelText("Extracted"), "12");
    expect(screen.queryByLabelText(/^Still have BOPs/)).toBeNull();
    await userEvent.type(screen.getByLabelText("Not extracted"), "5");
    const held = screen.getByLabelText(/^Still have BOPs/);
    expect(held).toHaveValue(2); // 5 at 4 in each part: 2 parts at least
    expect(screen.getByText("Regrind / Scrap").parentElement).toHaveTextContent("Regrind:3 partsScrap:2 parts and 8 BOPs");
    await userEvent.type(held, "{backspace}1");
    expect(screen.getByText(/in at least 2 parts/)).toBeInTheDocument();
  });

  it("spells out what happens: 2 parts with 4 each, 6 extracted, 1 not extracted, so 2 damaged", async () => {
    form({ bops: [insert] });
    await userEvent.type(screen.getByLabelText("Extract BOPs, then regrind"), "2");
    await userEvent.type(screen.getByLabelText("Extracted"), "6");
    await userEvent.type(screen.getByLabelText("Not extracted"), "1");
    expect(screen.getByLabelText(/^Still have BOPs/)).toHaveValue(1);
    expect(screen.getAllByRole("status").at(-1)).toHaveTextContent("2");
    const said = screen.getByText("Regrind / Scrap").parentElement!;
    expect(said).toHaveTextContent("Store:6 BOPsRegrind:1 partScrap:1 part and 2 BOPs");
  });

  it("asks nothing more of plain parts, and says why when they can't be reground", async () => {
    const { unmount } = form({ bops: [] });
    await userEvent.type(screen.getByLabelText("Regrind"), "5");
    expect(screen.queryByRole("checkbox")).toBeNull();
    unmount();
    form({ why: "The BOM has no resin.", bops: [] });
    expect(screen.getByLabelText("Regrind")).toBeDisabled();
    expect(screen.getByText("The BOM has no resin.")).toBeInTheDocument();
  });
});
