import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownMessage } from "../src/components/MarkdownMessage";

describe("MarkdownMessage", () => {
  it("renders headings, bold, italic, code, lists, and GFM tables cleanly", () => {
    const sample = [
      "### Ringkasan Kondisi Workspace",
      "",
      "**Availability (tersimpan):**",
      "- Timezone `Asia/Jakarta`, tidur & quiet hours **22.00–07.00**",
      "- Total kapasitas ± **13 jam/minggu**",
      "",
      "**Rencana aktif rev. 4 (6 jadwal):**",
      "",
      "| Waktu (WIB) | Kegiatan |",
      "|---|---|",
      "| Jum 27 Nov, 20.00–20.48 | Pergi ke pasar — persiapan |",
      "| Sab 28 Nov, 20.00–20.25 | **SPK** — kumpulkan bahan |",
      "",
      "**Tiga risiko yang saya lihat:**",
      "1. *Tugas basis data* belum masuk jadwal.",
      "2. Slot `Sabtu malam` cukup padat."
    ].join("\n");

    const html = renderToStaticMarkup(<MarkdownMessage content={sample} />);

    expect(html).toContain("<h3");
    expect(html).toContain("Ringkasan Kondisi Workspace");
    expect(html).toContain("<strong");
    expect(html).toContain("Availability (tersimpan):");
    expect(html).toContain("<code");
    expect(html).toContain("Asia/Jakarta");
    expect(html).toContain("<ul");
    expect(html).toContain("<table");
    expect(html).toContain("<thead");
    expect(html).toContain("<tbody");
    expect(html).toContain("Waktu (WIB)");
    expect(html).toContain("Pergi ke pasar — persiapan");
    expect(html).toContain("<ol");
    expect(html).toContain("<em");
    expect(html).toContain("Tugas basis data");
    expect(html).not.toContain("**22.00–07.00**");
    expect(html).not.toContain("|---|---|");
  });

  it("handles fenced code blocks, blockquotes, horizontal rules, and snake_case identifiers", () => {
    const sample = [
      "> Catatan penting untuk `task_id_satu` dan status_aktif.",
      "",
      "---",
      "",
      "```json",
      '{ "status": "ok" }',
      "```"
    ].join("\n");

    const html = renderToStaticMarkup(<MarkdownMessage content={sample} />);

    expect(html).toContain("<blockquote");
    expect(html).toContain("status_aktif");
    expect(html).not.toContain("<em>aktif</em>");
    expect(html).toContain("<hr");
    expect(html).toContain("<pre");
    expect(html).toContain('data-lang="json"');
    expect(html).toContain("{ &quot;status&quot;: &quot;ok&quot; }");
  });

  it("handles partial streaming markdown without dropping text or throwing", () => {
    const partial = "**Sedang menyusun\n| Kolom A | Kolom B |\n| `kode_belum_tutup";
    const html = renderToStaticMarkup(<MarkdownMessage content={partial} />);

    expect(html).toContain("**Sedang menyusun");
    expect(html).toContain("Kolom A");
    expect(html).toContain("kode_belum_tutup");
  });

  it("escapes raw HTML tags and rejects unsafe non-http(s) links", () => {
    const malicious = [
      '<script>alert("xss")</script> <img src=x onerror=alert(1)>',
      "",
      "Klik [aman](https://malamin.local/docs) vs [berbahaya](javascript:alert(1))."
    ].join("\n");

    const html = renderToStaticMarkup(<MarkdownMessage content={malicious} />);

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).toContain('href="https://malamin.local/docs"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("href=\"javascript:");
    expect(html).toContain("[berbahaya](javascript:alert(1))");
  });
});
