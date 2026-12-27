import { describe, expect, it } from "vitest";
import { adminKpis, pipelineTiles, type AdminTask, type Pipeline } from "./admin-home";

const task = (key: string, kind: "act" | "watch", count: number): AdminTask => ({ key, kind, count, title: key, sub: "", href: `/${key}` });
const idle: Pipeline = { store: { slips: 0, late: 0, cantCover: 0 }, moulding: { parts: 0, jobs: 0, running: 0, late: 0 }, qa: { iqc: 0, firstQc: 0, finalQc: 0, pdi: 0, pdir: 0, held: 0 }, dispatch: { boxes: 0, parts: 0 } };

describe("adminKpis", () => {
  it("shows the admin's own decisions in red, then OEE and the top stop, then the four hand-overs; other roles' tasks stay off", () => {
    const tiles = adminKpis([task("prices", "act", 3), task("to-buy", "act", 6), task("putaway", "act", 2), task("fifo", "watch", 2), task("pm", "act", 0)], { oee: 0.82, oeeLabel: "23 Dec", topStop: { reason: "Mould change", minutes: 125.4 } }, idle);
    expect(tiles.map((t) => t.key)).toEqual(["prices", "oee", "stop", "store", "moulding", "qa", "dispatch"]);
    expect(tiles.filter((t) => t.needsYou).map((t) => t.key)).toEqual(["prices"]);
    expect(tiles[1]).toMatchObject({ value: "82%", tone: "ok" });
    expect(tiles[2]).toMatchObject({ value: "125 min", sub: "Mould change" });
  });

  it("says so when nothing is booked or stopped yet", () => {
    const tiles = adminKpis([], { oee: null, oeeLabel: "No data yet", topStop: null }, idle);
    expect(tiles.slice(0, 2).map((t) => [t.value, t.sub])).toEqual([["—", "No production booked yet"], ["—", "No stops logged"]]);
  });
});

describe("pipelineTiles", () => {
  it("goes red where work is stuck and opens the screen that unblocks it", () => {
    const [store, moulding, qa, dispatch] = pipelineTiles({
      store: { slips: 3, late: 1, cantCover: 1 }, moulding: { parts: 2400, jobs: 3, running: 1, late: 1 },
      qa: { iqc: 1, firstQc: 4, finalQc: 0, pdi: 2, pdir: 0, held: 0 }, dispatch: { boxes: 12, parts: 600 },
    });
    expect(store).toMatchObject({ value: "3", tone: "danger", href: "/issue-desk", sub: "3 MR slips, 1 late, 1 not in stock" });
    expect(moulding).toMatchObject({ value: "2,400", tone: "danger", href: "/production" });
    expect(qa).toMatchObject({ value: "7", tone: "warn", href: "/quality?tab=firstqc", sub: "4 First QC, 2 PDI, 1 IQC" });
    expect(dispatch).toMatchObject({ value: "12", sub: "boxes, 600 parts packed and released" });
  });

  it("is calm when nothing waits", () => {
    expect(pipelineTiles(idle).map((t) => t.tone)).toEqual(["ok", "ok", "ok", "neutral"]);
  });
});
