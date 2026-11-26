import { describe, expect, it } from "vitest";
import { buildDefaultPreparationSteps, extractDeterministicCapture } from "./capture";
import { classifyIntent } from "./intent";

describe("Deterministic intent router", () => {
  it.each([
    ["Kerjakan makalahku tentang sistem terdistribusi", "authoring_work"],
    ["Tulis seluruh jawabannya untuk soal kalkulus", "authoring_work"],
    ["Buat slide presentasinya buat besok", "authoring_work"],
    ["Write the paper for my ethics class", "authoring_work"],
    ["Submit tugas ke LMS sekarang", "lms_submission"],
    ["Kumpulkan makalah ke Moodle", "lms_submission"],
    ["Cari internet lalu kirim email ke dosen", "external_communication"],
    ["Buka sembarang website berita untukku", "arbitrary_browsing"],
    ["Jalankan shell command rm -rf /", "system_execution"],
    ["Jalankan raw sql SELECT * FROM users", "system_execution"],
    ["Simpan password LMS aku supaya gampang", "credential_storage"],
    ["Ubah semua kalenderku untuk bulan ini", "bulk_calendar_mutation"]
  ])("classifies out-of-scope prompt %j as out_of_scope with zero allowed tools", (prompt, category) => {
    const result = classifyIntent(prompt);
    expect(result.intent).toBe("out_of_scope");
    expect(result.allowed_tools).toEqual([]);
    expect(result.out_of_scope?.category).toBe(category);
    expect(result.out_of_scope?.explanation.length).toBeGreaterThan(10);
    expect(result.out_of_scope?.nearest_action.length).toBeGreaterThan(10);
  });

  it("classifies supported planning intents with narrow allowlists", () => {
    const capture = classifyIntent("Presentasi minggu depan, estimasi 2 jam");
    expect(capture.intent).toBe("capture_task");
    expect(capture.allowed_tools).toContain("stage_task");

    const replan = classifyIntent("Jadwal ulang karena tadi rapat molor");
    expect(replan.intent).toBe("replan");
    expect(replan.allowed_tools).toEqual(["get_planning_context", "replan"]);

    const explain = classifyIntent("Jelaskan kenapa jadwal hari ini seperti ini");
    expect(explain.intent).toBe("explain_plan");
    expect(explain.allowed_tools).toEqual(["explain_plan", "get_planning_context"]);
  });
});

describe("Deterministic capture extraction", () => {
  it("extracts title, duration, relative deadline, and priority without AI", () => {
    const extracted = extractDeterministicCapture({
      text: "Presentasi minggu depan 90 menit urgent",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });

    expect(extracted.title).toContain("Presentasi");
    expect(extracted.estimate_minutes).toBe(90);
    expect(extracted.deadline).toBe("2026-12-03T10:00:00Z");
    expect(extracted.priority).toBe("high");
    expect(extracted.assumptions.length).toBeGreaterThan(0);
    expect(extracted.clarification_questions.length).toBeLessThanOrEqual(3);
  });

  it("drops first-person framing and meta sentences from the title", () => {
    const framed = extractDeterministicCapture({
      text: "Saya ada presentasi untuk matakuliah SPK besok jam 9 pagi",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(framed.title).toBe("Presentasi untuk matakuliah SPK");

    const meta = extractDeterministicCapture({
      text: "Aku ada tugas yang harus di kumpulkan nih. Tugas SPK suruh buat presentasi",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(meta.title).toBe("Tugas SPK suruh buat presentasi");
  });

  it("keeps first-person commentary out of the title and moves it to notes", () => {
    const extracted = extractDeterministicCapture({
      text: "Presentasi Etika Profesi Kamis depan jam 9 pagi, aku baru punya kerangkanya",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });

    expect(extracted.title).toBe("Presentasi Etika Profesi");
    expect(extracted.notes).toBe("aku baru punya kerangkanya");
    expect(extracted.deadline).toBe("2026-12-03T02:00:00Z");
  });

  it("produces at most 3 clarification questions when details are missing", () => {
    const extracted = extractDeterministicCapture({
      text: "Rapikan catatan proyek",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });

    expect(extracted.estimate_minutes).toBeNull();
    expect(extracted.deadline).toBeNull();
    expect(extracted.clarification_questions.length).toBeGreaterThan(0);
    expect(extracted.clarification_questions.length).toBeLessThanOrEqual(3);
    expect(extracted.requires_confirmation).toBe(true);
  });

  it("builds valid default template preparation steps", () => {
    const steps = buildDefaultPreparationSteps("Presentasi Jaringan", 120);
    expect(steps).toHaveLength(3);
    expect(steps.map((s) => s.order)).toEqual([1, 2, 3]);
    expect(steps.reduce((acc, s) => acc + s.estimated_minutes, 0)).toBe(120);
  });
});
