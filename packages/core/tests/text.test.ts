import { describe, expect, it } from "vitest";
import { sanitizeCaptureTitle } from "../src/text";

describe("capture title sanitizer", () => {
  it("drops conversational openers but preserves acronyms", () => {
    expect(sanitizeCaptureTitle("Ok saya ada ujian SPK")).toBe("Ujian SPK");
    expect(sanitizeCaptureTitle("OKR planning Q4")).toBe("OKR planning Q4");
  });
});
