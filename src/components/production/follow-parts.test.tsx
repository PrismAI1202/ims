// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FollowParts } from "./follow-parts";

afterEach(cleanup);

const feed = [{ itemId: "resin", regrind: false, pct: 98, lots: ["LOT-1"] }, { itemId: "mb", regrind: false, pct: 2, lots: [] }];
const setup = () => {
  const { container } = render(
    <form>
      <FollowParts cavities={4} partWeightG={25} runnerWeightG={10} feed={feed} />
      <input name="goodParts" defaultValue={1000} /><input name="rejectParts" defaultValue={0} /><input name="shots" defaultValue={250} />
      <input name="lotqty_0" defaultValue={26.95} /><input name="lotqty_1" />
    </form>,
  );
  const box = (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  return { box, type: (name: string, value: string) => fireEvent.input(box(name), { target: { value } }) };
};

describe("FollowParts", () => {
  it("moves shots and material with the parts, rejects included", () => {
    const { box, type } = setup();
    type("goodParts", "390"); type("rejectParts", "10");
    expect(box("shots").value).toBe("100"); // 400 parts / 4 cavities
    expect(box("lotqty_0").value).toBe("10.78"); // 98% of 100 shots x 110 g
    expect(box("lotqty_1").value).toBe(""); // no lot at the machine: nothing is guessed
  });
  it("leaves a box someone typed in, and keeps the last figures while Good parts is empty", () => {
    const { box, type } = setup();
    type("lotqty_0", "12"); type("goodParts", "400"); type("goodParts", "");
    expect(box("lotqty_0").value).toBe("12");
    expect(box("shots").value).toBe("100");
  });
});
