import { describe, expect, it } from "vitest";
import { poClose } from "./pod";

const line = (qty: number, sent: number) => ({ qty, sent }), yes = { proved: true }, no = { proved: false };
describe("poClose", () => {
  it("closes only when all is sent and every delivery is proved", () => {
    expect(poClose({ lines: [line(10, 10), line(5, 5)], deliveries: [yes, yes], proofs: 1 })).toBe("closed");
    expect(poClose({ lines: [line(10, 10)], deliveries: [yes, no], proofs: 1 })).toBe("waiting");
    expect(poClose({ lines: [line(10, 10), line(5, 4)], deliveries: [yes], proofs: 1 })).toBe("sending");
  });
  it("takes one POD for the whole PO when no dispatch was recorded", () => {
    expect(poClose({ lines: [line(10, 10)], deliveries: [], proofs: 0 })).toBe("waiting");
    expect(poClose({ lines: [line(10, 10)], deliveries: [], proofs: 1 })).toBe("closed");
  });
  it("is never closed without anything ordered", () => expect(poClose({ lines: [], deliveries: [], proofs: 1 })).toBe("sending"));
});
