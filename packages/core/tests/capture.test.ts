import { describe, expect, it } from "vitest";
import {
  extractDeadlineFromText,
  extractDeterministicCapture,
  sanitizeCaptureTitle
} from "../src/capture";

describe("capture title sanitizer", () => {
  it("drops conversational openers but preserves acronyms", () => {
    expect(sanitizeCaptureTitle("Ok saya ada ujian SPK")).toBe("Ujian SPK");
    expect(sanitizeCaptureTitle("OKR planning Q4")).toBe("OKR planning Q4");
  });
});

describe("deterministic capture named dates", () => {
  it("resolves Indonesian named deadlines and marks the inferred hour for confirmation", () => {
    const result = extractDeadlineFromText(
      'Besok sore saya ada tugas bikin website Malamin untuk pengumpulan lomba deadline nya "3 Des 2026: Tutup Pendaftaran"',
      "Asia/Jakarta",
      "2026-11-27T03:00:00Z"
    );

    expect(result.deadline).toBe("2026-12-03T10:00:00Z");
    expect(result.inferredHour).toBe(true);
    expect(result.assumption).toContain("17:00");
  });

  it("extracts an explicit scheduled range and uses its start as the preparation deadline", () => {
    const result = extractDeterministicCapture({
      text: "Ok saya ada ujian Arsitektur Enterprise besok jam 14.30 - 16.00",
      timezone: "Asia/Jakarta",
      now: "2026-11-27T03:00:00Z"
    });

    expect(result.start_at).toBe("2026-11-28T07:30:00Z");
    expect(result.end_at).toBe("2026-11-28T09:00:00Z");
    expect(result.deadline).toBe("2026-11-28T07:30:00Z");
    expect(result.title).not.toContain("16.00");
  });

  it("creates a clean high-priority fallback draft without inventing an estimate", () => {
    const result = extractDeterministicCapture({
      text: 'Besok sore saya ada tugas bikin website Malamin untuk pengumpulan lomba deadline nya "3 Des 2026: Tutup Pendaftaran"',
      timezone: "Asia/Jakarta",
      now: "2026-11-27T03:00:00Z"
    });

    expect(result.title).toContain("website Malamin");
    expect(result.title).not.toContain("3 Des");
    expect(result.deadline).toBe("2026-12-03T10:00:00Z");
    expect(result.priority).toBe("high");
    expect(result.estimate_minutes).toBeNull();
    expect(result.assumptions[0]).toContain("17:00");
  });
});
