import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CaptureThinkingCard } from "../src/components/CaptureThinkingCard";

describe("CaptureThinkingCard", () => {
  it("shows the pulsing status, elapsed time, and rotating fallback phrase", () => {
    const html = renderToStaticMarkup(<CaptureThinkingCard />);

    expect(html).toContain('role="status"');
    expect(html).toContain("AI sedang menyusun draft");
    expect(html).toContain("Membaca kegiatan yang kamu tulis...");
    expect(html).toMatch(/\d+ dtk/);
    expect(html).toContain("agent-pulse-soft");

    // The ticking timer must not sit inside the live region.
    const liveRegion = html.match(/<span[^>]*role="status"[^>]*>([^<]*)<\/span>/)?.[1] ?? "";
    expect(liveRegion).toBe("Membaca kegiatan yang kamu tulis...");
    expect(liveRegion).not.toContain("dtk");
    expect(html).toContain("agent-shimmer-bar");
  });

  it("prefers the live activity label over the fallback phrases", () => {
    const html = renderToStaticMarkup(
      <CaptureThinkingCard
        activity={{
          stage: "resolving_time",
          label: "Menyelesaikan jam ujian Senin, 30 November"
        }}
      />
    );

    expect(html).toContain("Menyelesaikan jam ujian Senin, 30 November");
    expect(html).not.toContain("Membaca kegiatan yang kamu tulis...");
  });
});
