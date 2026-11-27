import { describe, expect, it } from "vitest";
import { sentenceCase } from "@/lib/format";

describe("sentenceCase", () => {
  it("raises only the first letter", () => {
    expect(sentenceCase("high")).toBe("High");
    expect(sentenceCase("needs review")).toBe("Needs review");
  });

  it("turns enum separators into spaces", () => {
    expect(sentenceCase("in-progress")).toBe("In progress");
    expect(sentenceCase("needs_review")).toBe("Needs review");
  });

  it("leaves an empty value empty", () => {
    expect(sentenceCase("")).toBe("");
  });
});
