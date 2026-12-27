// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Alert, StatusBadge } from "./status";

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
});
