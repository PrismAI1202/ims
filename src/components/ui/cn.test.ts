import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("joins and lets the later Tailwind class win", () => {
    expect(cn("h-12 px-4", false && "hidden", "px-6")).toBe("h-12 px-6");
  });
});
