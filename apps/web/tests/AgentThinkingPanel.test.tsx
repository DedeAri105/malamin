import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentThinkingPanel } from "../src/components/AgentThinkingPanel";

describe("AgentThinkingPanel", () => {
  it("is collapsed by default in live mode and renders timer and streaming text", () => {
    const html = renderToStaticMarkup(
      <AgentThinkingPanel
        mode="live"
        activity={{ stage: "reading_context", label: "Membaca jadwal minggu ini" }}
        streamingState={{
          startedAtMs: Date.now() - 4000,
          thinkingText: "Mengecek slot kosong setelah jam kuliah.",
          textBuffer: "Berikut ringkasan awal jadwalmu.",
          steps: [
            {
              id: "step_1",
              tool: "get_planning_context",
              label: "Membaca jadwal aktif",
              status: "end"
            }
          ],
          hasThinking: true
        }}
      />
    );

    expect(html).toContain("Asisten MalamIn sedang meninjau");
    expect(html).toContain("Berpikir · ");
    expect(html).toContain("Lihat proses");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Berikut ringkasan awal jadwalmu.");

    // The ticking timer must not sit inside the live region.
    const liveRegion = html.match(/<span[^>]*role="status"[^>]*>([^<]*)<\/span>/)?.[1] ?? "";
    expect(liveRegion).toBe("Membaca jadwal minggu ini");
    expect(liveRegion).not.toContain("dtk");
    expect(html).not.toContain("Mengecek slot kosong setelah jam kuliah.");
  });

  it("renders expanded steps and escapes thinking text as plain text without HTML injection", () => {
    const html = renderToStaticMarkup(
      <AgentThinkingPanel
        mode="live"
        defaultExpanded={true}
        streamingState={{
          startedAtMs: Date.now() - 3000,
          thinkingText: "Cek <img src=x onerror=alert(1)> & <script>bad()</script>",
          textBuffer: "",
          steps: [
            {
              id: "step_1",
              tool: "get_planning_context",
              label: "Membaca konteks jadwal",
              status: "end"
            },
            {
              id: "step_2",
              tool: "propose_reschedule",
              label: "Menghitung alternatif jadwal",
              status: "start"
            }
          ],
          hasThinking: true
        }}
      />
    );

    expect(html).toContain("Sembunyikan proses");
    expect(html).toContain("Membaca konteks jadwal");
    expect(html).toContain("Menghitung alternatif jadwal");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>bad()");
  });

  it("renders honest non-reasoning note in summary mode when model has no thinking tokens", () => {
    const html = renderToStaticMarkup(
      <AgentThinkingPanel
        mode="summary"
        defaultExpanded={true}
        summary={{
          durationSeconds: 5,
          thinkingText: "",
          hasThinking: false,
          steps: [
            {
              id: "step_1",
              tool: "propose_update_availability",
              label: "Menyiapkan usulan perubahan jam tidur",
              status: "end"
            }
          ]
        }}
      />
    );

    expect(html).toContain("Berpikir selama 5 dtk · Lihat proses");
    expect(html).toContain(
      "Model ini tidak menampilkan proses berpikir; berikut langkah yang dijalankan."
    );
    expect(html).toContain("Menyiapkan usulan perubahan jam tidur");
  });
});
