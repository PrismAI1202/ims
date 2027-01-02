// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CheckForm, PressForm } from "./check-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const insert = { itemId: "i1", code: "INS", name: "Brass insert", uom: "NOS", perPart: 2 };
const save = () => screen.getByRole("button", { name: "Save" });
const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const count = (name: string | RegExp, v: string) => fireEvent.change(screen.getByRole("spinbutton", { name }), { target: { value: v } });
const allOk = () => userEvent.click(screen.getByRole("switch", { name: /All OK/ }));

describe("the First QC form", () => {
  it("waits for the checklist, works out the good parts and posts what was entered", async () => {
    const sent: FormData[] = [];
    render(<CheckForm stage="FIRST_QC" action={async (f) => { sent.push(f); return undefined; }} lotNumber="L-1" qty={10000} rules={{ bops: [] }} />);
    expect(screen.queryByText("Insert seated")).toBeNull();
    expect(save()).toBeDisabled();
    expect(screen.getByText("Tick or cross every check.")).toBeInTheDocument();
    await allOk();
    expect(save()).toBeEnabled();
    count(/^Parts checked/, "5000");
    await click("One more: Deviation");
    expect(screen.getByLabelText("Good")).toHaveTextContent("4,999");
    expect(screen.getByText("Pick a deviation reason.")).toBeInTheDocument();
    await click("Shade");
    count("Scrap", "3");
    expect(screen.getByText(/Cross the failed check/)).toBeInTheDocument();
    await click("No flash: not OK");
    expect(screen.getByText("4,997 go to WIP staging. 0 regrind, 3 scrap. 5,000 stay in QC.")).toBeInTheDocument();
    await click("Save");
    expect(Object.fromEntries(sent[0])).toMatchObject({ lot: "L-1", checked: "5000", deviated: "1", deviationNote: "Shade", scrapLoose: "3", reason: "Flash", check_flash: "bad", check_shot: "ok" });
    expect(sent[0].has("check_insert")).toBe(false);
  });

  it("refuses more than was checked, and asks for the words behind Other", async () => {
    render(<CheckForm stage="FINAL_QC" action={async () => undefined} lotNumber="L-1" qty={10} rules={{ bops: [] }} />);
    await allOk();
    count("Scrap", "11");
    expect(screen.getByText("Too many. Only 10 checked.")).toBeInTheDocument();
    count("Scrap", "1");
    await click("Other");
    expect(screen.getByText("Say what the other reason is.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Other reason, in words"), "oil on it");
    expect(save()).toBeEnabled();
  });

  it("has the BOPs counted, never suggested, and shows where they and the parts go", async () => {
    render(<CheckForm stage="FIRST_QC" action={async () => undefined} lotNumber="L-1" qty={100} rules={{ bops: [insert] }} />);
    expect(screen.getByText("Insert seated")).toBeInTheDocument();
    await allOk();
    count("Remove BOPs", "4");
    await click("Damaged");
    expect(screen.getByText("8 total · 2 per part")).toBeInTheDocument();
    expect(screen.getByText(/Count the BOPs taken out/)).toBeInTheDocument();
    expect(save()).toBeDisabled();
    count("Good Brass insert", "5");
    count("Stuck Brass insert", "2");
    expect(screen.getByLabelText("Damaged Brass insert")).toHaveTextContent("1");
    expect(screen.getByRole("spinbutton", { name: "Parts with BOPs still in" })).toHaveValue(1);
    expect(screen.getByText("RM store").parentElement).toHaveTextContent("5 BOPs");
    expect(screen.getByText("1 part + 3 BOPs")).toBeInTheDocument();
    expect(screen.getByText("96 go to WIP staging. 3 regrind, 1 scrap.")).toBeInTheDocument();
    expect(save()).toBeEnabled();
  });
});

describe("press rejects", () => {
  it("asks only where they go, and leaves the rest waiting", async () => {
    render(<PressForm action={async () => undefined} bookingId="b1" qty={10} rules={{ why: "The BOM has no resin.", bops: [] }} />);
    expect(save()).toBeDisabled();
    expect(screen.getByRole("spinbutton", { name: "Regrind" })).toBeDisabled();
    count("Scrap", "4");
    expect(screen.getByText("0 regrind, 4 scrap. 6 keep waiting.")).toBeInTheDocument();
    count("Scrap", "11");
    expect(screen.getByText(/Too many/)).toBeInTheDocument();
  });
});
