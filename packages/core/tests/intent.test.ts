import { describe, expect, it } from "vitest";
import {
  buildBlockingClarificationQuestions,
  buildDefaultPreparationSteps,
  extractDeterministicCapture,
  parseClarificationAnswerForField
} from "../src/capture";
import { DEFAULT_PLANNER_POLICY } from "../src/domain";
import { classifyIntent } from "../src/intent";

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

    const leadingDate = extractDeterministicCapture({
      text: "besok saya ada presentasi mata kuliah SPK",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(leadingDate.title).toBe("Presentasi mata kuliah SPK");

    const trailingDate = extractDeterministicCapture({
      text: "saya ada presentasi mata kuliah SPK besok",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(trailingDate.title).toBe("Presentasi mata kuliah SPK");

    const meta = extractDeterministicCapture({
      text: "Aku ada tugas yang harus di kumpulkan nih. Tugas SPK suruh buat presentasi",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(meta.title).toBe("Tugas SPK suruh buat presentasi");
  });

  it("strips dangling time-of-day words paired with relative dates while preserving standalone task words", () => {
    const withRelative = extractDeterministicCapture({
      text: "Review catatan rapat komunitas besok sore 30 menit",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(withRelative.title).toBe("Review catatan rapat komunitas");

    const withWeekday = extractDeterministicCapture({
      text: "Latihan presentasi Kamis depan sore",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(withWeekday.title).toBe("Latihan presentasi");

    const withToday = extractDeterministicCapture({
      text: "Kerjakan tugas pagi ini",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(withToday.title).toBe("Kerjakan tugas");

    const standalone = extractDeterministicCapture({
      text: "Belajar malam 60 menit",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(standalone.title).toBe("Belajar malam");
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

  it("builds 0/2/3 deterministic preparation steps according to deadline and estimate", () => {
    expect(buildDefaultPreparationSteps("Belajar", 120, false)).toEqual([]);
    expect(buildDefaultPreparationSteps("Belajar", 120, null)).toEqual([]);
    expect(buildDefaultPreparationSteps("Belajar", 30, true)).toEqual([]);
    expect(buildDefaultPreparationSteps("Belajar", 60, true)).toEqual([]);

    const twoSteps = buildDefaultPreparationSteps("Presentasi Jaringan", 120, true);
    expect(twoSteps).toHaveLength(2);
    expect(twoSteps.map((s) => s.order)).toEqual([1, 2]);
    expect(twoSteps.reduce((acc, s) => acc + s.estimated_minutes, 0)).toBe(120);

    const threeSteps = buildDefaultPreparationSteps("Presentasi Jaringan", 180, true);
    expect(threeSteps).toHaveLength(3);
    expect(threeSteps.map((s) => s.order)).toEqual([1, 2, 3]);
    expect(threeSteps.reduce((acc, s) => acc + s.estimated_minutes, 0)).toBe(180);

    for (const estimate of [null, 30, 45, 60, 61, 90, 120, 150, 180]) {
      const generated = buildDefaultPreparationSteps("Tugas", estimate);
      for (const step of generated) {
        expect(step.estimated_minutes).toBeGreaterThanOrEqual(
          DEFAULT_PLANNER_POLICY.min_session_minutes
        );
      }
    }
  });

  it("resolves Indonesian 'besok <weekday>' and '<weekday> besok' without dangling tokens or clarifications", () => {
    // Thu 2026-11-26 10:00 WIB -> next Senin is Mon 2026-11-30 10:00 WIB (03:00Z)
    const besokSenin = extractDeterministicCapture({
      text: "Besok senin saya ada presentasi jam 10 pagi untuk matakuliah spk",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(besokSenin.deadline).toBe("2026-11-30T03:00:00Z");
    expect(besokSenin.title).toBe("Presentasi untuk matakuliah spk");
    expect(besokSenin.title.toLowerCase()).not.toContain("besok");
    expect(besokSenin.title.toLowerCase()).not.toContain("senin");
    expect(besokSenin.assumptions[0]).toContain("2026-11-30 10:00");

    const blocking = buildBlockingClarificationQuestions({
      deadline: besokSenin.deadline,
      estimate_minutes: besokSenin.estimate_minutes,
      timeWindowNeedsClarification: false
    });
    expect(blocking).toEqual([]);

    const seninBesok = extractDeterministicCapture({
      text: "Senin besok saya ada presentasi jam 10 pagi untuk matakuliah spk",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(seninBesok.deadline).toBe("2026-11-30T03:00:00Z");
    expect(seninBesok.title).toBe("Presentasi untuk matakuliah spk");

    const besokJumat = extractDeterministicCapture({
      text: "Besok jumat kumpul laporan",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(besokJumat.deadline).toBe("2026-11-27T10:00:00Z");
    expect(besokJumat.title).toBe("Kumpul laporan");
  });

  it("maps weekday/month clarification questions to deadline and extracts or preserves options", () => {
    const fromPlainChoice = buildBlockingClarificationQuestions({
      deadline: null,
      estimate_minutes: null,
      timeWindowNeedsClarification: false,
      aiQuestions: [
        "Presentasi 'besok' Jumat 27 Nov atau 'senin' 30 Nov?",
        "Desain presentasi ini untuk audiens siapa?"
      ]
    });
    expect(fromPlainChoice).toHaveLength(2);
    expect(fromPlainChoice[0]).toMatchObject({
      field: "deadline",
      code: "MISSING_DEADLINE",
      options: ["'besok' Jumat 27 Nov", "'senin' 30 Nov"]
    });
    expect(fromPlainChoice[1]).toMatchObject({
      field: "notes",
      code: "CLARIFY_DETAILS"
    });
    expect(fromPlainChoice[1]!.options).toBeUndefined();

    const fromExplicit = buildBlockingClarificationQuestions({
      deadline: null,
      estimate_minutes: null,
      timeWindowNeedsClarification: false,
      aiQuestions: [
        {
          question: "Pilih hari presentasi yang dimaksud",
          options: [" Jumat 27 Nov ", "Senin 30 Nov", "Jumat 27 Nov", ""]
        }
      ]
    });
    expect(fromExplicit[0]).toMatchObject({
      field: "notes",
      options: ["Jumat 27 Nov", "Senin 30 Nov"]
    });
  });

  it("resolves time-of-day and bare clock answers on field='deadline' using existingDeadline date", () => {
    const existingDeadline = "2026-11-28T16:59:59Z"; // 2026-11-28 23:59:59 Asia/Jakarta
    const nowIso = "2026-11-27T03:30:00Z";

    const malam = parseClarificationAnswerForField({
      field: "deadline",
      answer: "Malam (setelah 18:00)",
      timezone: "Asia/Jakarta",
      nowIso,
      existingDeadline
    });
    expect(malam.resolved).toBe(true);
    expect(malam.deadline).toBe("2026-11-28T13:00:00Z"); // 2026-11-28 20:00 WIB

    const pagi = parseClarificationAnswerForField({
      field: "deadline",
      answer: "Pagi (sebelum 12:00)",
      timezone: "Asia/Jakarta",
      nowIso,
      existingDeadline
    });
    expect(pagi.resolved).toBe(true);
    expect(pagi.deadline).toBe("2026-11-28T03:00:00Z"); // 2026-11-28 10:00 WIB

    const siangSore = parseClarificationAnswerForField({
      field: "deadline",
      answer: "Siang/sore (12:00–18:00)",
      timezone: "Asia/Jakarta",
      nowIso,
      existingDeadline
    });
    expect(siangSore.resolved).toBe(true);
    expect(siangSore.deadline).toBe("2026-11-28T08:00:00Z"); // 2026-11-28 15:00 WIB

    const bareClock = parseClarificationAnswerForField({
      field: "deadline",
      answer: "20:00",
      timezone: "Asia/Jakarta",
      nowIso,
      existingDeadline
    });
    expect(bareClock.resolved).toBe(true);
    expect(bareClock.deadline).toBe("2026-11-28T13:00:00Z");
  });

  it("does not turn time-window or action-only clarification answers into notes", () => {
    const timeWindow = parseClarificationAnswerForField({
      field: "time_window",
      answer: "Offline di kampus",
      timezone: "Asia/Jakarta",
      nowIso: "2026-11-27T03:00:00Z"
    });
    expect(timeWindow.resolved).toBe(true);
    expect(timeWindow.notes).toBeUndefined();

    const actionOnly = parseClarificationAnswerForField({
      field: "notes",
      answer: "Ya, buatkan",
      timezone: "Asia/Jakarta",
      nowIso: "2026-11-27T03:00:00Z"
    });
    expect(actionOnly.resolved).toBe(true);
    expect(actionOnly.notes).toBeUndefined();

    const context = parseClarificationAnswerForField({
      field: "notes",
      answer: "Offline di kampus",
      timezone: "Asia/Jakarta",
      nowIso: "2026-11-27T03:00:00Z"
    });
    expect(context.notes).toBe("Offline di kampus");
  });

  it("strips casual 'ada ... deadline nya' framing and avoids repeating taskTitle in default preparation steps", () => {
    const cleaned = extractDeterministicCapture({
      text: "Ada tugas spk deadline nya besok",
      timezone: "Asia/Jakarta",
      now: "2026-11-26T03:00:00Z"
    });
    expect(cleaned.title).toBe("Tugas spk");
    expect(cleaned.title.toLowerCase()).not.toContain("deadline");

    const twoSteps = buildDefaultPreparationSteps("Pergi ke pasar", 120, true);
    expect(twoSteps).toHaveLength(2);
    for (const step of twoSteps) {
      expect(step.title.toLowerCase()).not.toContain("pergi ke pasar");
      expect(step.title.toLowerCase()).not.toContain("eksekusi dan finalisasi");
    }

    const threeSteps = buildDefaultPreparationSteps("Tugas SPK", 180, true);
    expect(threeSteps).toHaveLength(3);
    for (const step of threeSteps) {
      expect(step.title.toLowerCase()).not.toContain("tugas spk");
      expect(step.title.toLowerCase()).not.toContain("kumpulkan bahan dan konteks");
    }
  });
});
