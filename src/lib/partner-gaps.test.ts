import { describe, expect, it } from "vitest";
import { missingDetails } from "./partner-gaps";

const full = { active: true, contactName: "Asha", phone: "+91 1", email: "a@example.com", address: "Pune", gstin: "27ABCDE1234F1Z5" };

describe("what a customer or supplier still lacks", () => {
  it("is nothing when every detail is there", () => expect(missingDetails(full)).toEqual([]));
  it("names each one, blanks included", () => expect(missingDetails({ ...full, phone: " ", gstin: null })).toEqual(["phone", "GSTIN"]));
  it("asks a supplier for its items, never a customer", () => {
    expect(missingDetails({ ...full, items: 0 })).toEqual(["items they supply"]);
    expect(missingDetails({ ...full, items: 2 })).toEqual([]);
  });
  it("leaves the inactive alone", () => expect(missingDetails({ ...full, active: false, phone: null })).toEqual([]));
});
