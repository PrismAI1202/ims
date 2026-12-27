import { describe, expect, it } from "vitest";
import { fileSize, MAX_UPLOAD_BYTES, uploadProblem } from "./uploads";

describe("uploadProblem", () => {
  it("takes a PDF, PNG or JPG up to the limit", () => {
    expect(uploadProblem({ name: "coa.PDF", size: MAX_UPLOAD_BYTES })).toBeNull();
    expect(uploadProblem({ name: "scan.jpeg", size: 2000 })).toBeNull();
  });
  it("refuses a bigger file, saying how big it is and what to do", () => {
    expect(uploadProblem({ name: "coa.pdf", size: 12 * 1024 * 1024 })).toMatch(/coa\.pdf is 12\.0 MB\. The limit is 5 MB/);
  });
  it("refuses other types and empty files", () => {
    expect(uploadProblem({ name: "coa.docx", size: 10 })).toMatch(/PDF, PNG or JPG/);
    expect(uploadProblem({ name: "coa.pdf", size: 0 })).toMatch(/empty/);
  });
  it("shows sizes in KB under a megabyte", () => expect(fileSize(300 * 1024)).toBe("300 KB"));
});
