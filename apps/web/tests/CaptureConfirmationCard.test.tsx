import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Commitment, TaskDraft } from "@malamin/core";
import { CaptureConfirmationCard, type CaptureConfirmation } from "../src/components/CaptureConfirmationCard";

const draft: TaskDraft = {
  id: "draft_1",
  account_id: "usr_1",
  title: "Presentasi etika",
  tags: ["kuliah"],
  deadline: null,
  estimate_minutes: 90,
  progress: 0,
  priority: "high",
  energy_requirement: "high",
  commitment_id: null,
  notes: "",
  missing_fields: [],
  assumed_fields: [],
  source: "capture",
  status: "ready",
  version: 1,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

const confirmation: CaptureConfirmation = {
  draft,
  assumptions: ["Target belum memiliki tahun"],
  providerStatus: "not_configured"
};

describe("CaptureConfirmationCard", () => {
  it("states that the draft is unscheduled and offers next actions", () => {
    const html = renderToStaticMarkup(
      <CaptureConfirmationCard
        confirmation={confirmation}
        timezone="Asia/Jakarta"
        onOpenDraft={() => undefined}
        onPreparePlan={() => undefined}
      />
    );

    expect(html).toContain("Belum dijadwalkan");
    expect(html).toContain("Buka Draft");
    expect(html).toContain("Planning Plan");
    expect(html).toContain("parser lokal MalamIn");
    const liveRegion = html.match(/<p[^>]*role="status"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? "";
    expect(liveRegion).toContain("Draft “Presentasi etika” tersimpan");
    expect(liveRegion).not.toContain("<button");
  });

  it("distinguishes a partial AI draft from deterministic fallback", () => {
    const html = renderToStaticMarkup(
      <CaptureConfirmationCard
        confirmation={{ ...confirmation, providerStatus: "partial" }}
        timezone="Asia/Jakarta"
      />
    );

    expect(html).toContain("AI sudah menyusun draft");
    expect(html).not.toContain("parser lokal MalamIn");
  });

  it("shows the real provider_error message instead of claiming provider unavailability", () => {
    const html = renderToStaticMarkup(
      <CaptureConfirmationCard
        confirmation={{
          ...confirmation,
          providerStatus: "unavailable",
          providerErrorCode: "provider_error",
          providerErrorMessage: "AI merespons tanpa menyusun draft terstruktur. MalamIn memakai parser lokal."
        }}
        timezone="Asia/Jakarta"
        onOpenSettings={() => undefined}
      />
    );

    expect(html).toContain("AI merespons tanpa menyusun draft terstruktur");
    expect(html).toContain("Pengaturan AI");
    expect(html).not.toContain("Provider AI sedang tidak tersedia");
  });

  it("distinguishes timeout from generic unavailability", () => {
    const html = renderToStaticMarkup(
      <CaptureConfirmationCard
        confirmation={{
          ...confirmation,
          providerStatus: "unavailable",
          providerErrorCode: "timeout"
        }}
        timezone="Asia/Jakarta"
      />
    );

    expect(html).toContain("Provider AI melebihi batas waktu");
  });

  it("renders assumptions as a bulleted list without semicolon concatenation and flattens preparation steps", () => {
    const html = renderToStaticMarkup(
      <CaptureConfirmationCard
        confirmation={{
          ...confirmation,
          assumptions: ["Target belum memiliki tahun.", "Durasi memakai estimasi bawaan"],
          providerStatus: "used",
          proposal: {
            source: "ai_proposal",
            status: "proposed",
            steps: [
              {
                title: "Susun kerangka slide SPK",
                description: "",
                estimated_minutes: 30,
                order: 1,
                energy_requirement: "medium",
                source: "ai_proposal",
                needs_confirmation: true
              },
              {
                title: "Latihan presentasi",
                description: "",
                estimated_minutes: 25,
                order: 2,
                energy_requirement: "low",
                source: "ai_proposal",
                needs_confirmation: true
              }
            ]
          }
        }}
        timezone="Asia/Jakarta"
      />
    );

    expect(html).toContain("<ul");
    expect(html).toContain("<li");
    expect(html).not.toContain(".;");
    expect(html).toContain("border-t border-sage/30");
    expect(html).not.toContain("bg-surface/75");
    expect(html).toContain("Disusun AI");
    expect(html).toContain("Usulan langkah persiapan (2 langkah · 55 menit · Usulan AI · belum dijadwalkan)");
    expect(html).toContain("Susun kerangka slide SPK");
    expect(html).toContain("30 mnt");
  });

  it("shows an auto-saved calendar block with its range and undo action", () => {
    const commitment: Commitment = {
      id: "cmt_1",
      account_id: "usr_1",
      title: "Ujian Arsitektur Enterprise",
      start_at: "2026-11-28T07:30:00Z",
      end_at: "2026-11-28T09:00:00Z",
      source: "manual",
      status: "active",
      version: 1,
      created_at: "2026-11-27T03:00:00Z",
      updated_at: "2026-11-27T03:00:00Z"
    };
    const html = renderToStaticMarkup(
      <CaptureConfirmationCard
        confirmation={{
          ...confirmation,
          appliedCommitment: commitment,
          expectedContextVersion: 4
        }}
        timezone="Asia/Jakarta"
        onUndo={() => undefined}
      />
    );

    expect(html).toContain("sudah masuk Kalender");
    expect(html).toContain("Persiapan harus selesai sebelum acara dimulai");
    expect(html).toContain("Undo blok kalender");
    expect(html).not.toContain("Belum dijadwalkan");
  });

  it("renders single-block summary when there are 0 preparation steps", () => {
    const html = renderToStaticMarkup(
      <CaptureConfirmationCard
        confirmation={{
          ...confirmation,
          proposal: null
        }}
        timezone="Asia/Jakarta"
      />
    );

    expect(html).toContain("Siap dijadwalkan sebagai 1 blok kegiatan");
    expect(html).not.toContain("Usulan langkah persiapan");
  });
});
