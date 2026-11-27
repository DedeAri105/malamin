import { describe, expect, it } from "vitest";
import {
  assertPlanDraftTransition,
  assertPreparationStepTransition,
  assertReminderTransition,
  canonicalJson,
  computeDeterministicPlan,
  computePlanHash,
  deriveRemindersFromRevision,
  isInQuietHours,
  shiftOutOfQuietHours,
  type PlannerInput,
  type PlannerPolicy
} from "./index";

const DEFAULT_POLICY: PlannerPolicy = {
  min_session_minutes: 25,
  max_session_minutes: 50,
  break_minutes: 10,
  min_lead_time_minutes: 5
};

const BASE_NOW = "2026-11-26T09:00:00Z";

function baseInput(overrides: Partial<PlannerInput> = {}): PlannerInput {
  return {
    tasks: [
      {
        id: "tsk_alpha",
        title: "Makalah Basis Data",
        deadline: "2026-11-27T17:00:00Z",
        estimate_minutes: 90,
        progress: 0,
        priority: "high",
        energy_requirement: "medium"
      }
    ],
    preparation_steps: [
      {
        id: "step_1",
        task_id: "tsk_alpha",
        title: "Kumpulkan referensi",
        estimated_minutes: 40,
        order: 1,
        energy_requirement: "low"
      },
      {
        id: "step_2",
        task_id: "tsk_alpha",
        title: "Susun kerangka",
        estimated_minutes: 45,
        order: 2,
        energy_requirement: "medium"
      }
    ],
    window: {
      start_at: "2026-11-26T10:00:00Z",
      end_at: "2026-11-26T14:00:00Z",
      timezone: "Asia/Jakarta"
    },
    current_energy: "medium",
    commitments: [],
    availability: null,
    expected_context_version: 1,
    policy: DEFAULT_POLICY,
    now: BASE_NOW,
    draft_ttl_minutes: 15,
    ...overrides
  };
}

describe("deterministic planner", () => {
  it("produces identical sessions, reasons, and plan_hash across repeated runs", () => {
    const input = baseInput();
    const first = computeDeterministicPlan(input);
    const second = computeDeterministicPlan(input);

    expect(first).toEqual(second);
    expect(first.plan_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(first.expires_at).toBe("2026-11-26T09:15:00Z");
    expect(first.sessions).toHaveLength(2);
    expect(first.conflicts).toHaveLength(0);
    for (const session of first.sessions) {
      expect(session.reason.length).toBeGreaterThan(0);
    }
  });

  it("places no session outside the planning window and preserves break minutes", () => {
    const result = computeDeterministicPlan(baseInput());

    expect(result.sessions).toHaveLength(2);
    const [first, second] = result.sessions;
    expect(first!.start_at).toBe("2026-11-26T10:00:00Z");
    expect(first!.end_at).toBe("2026-11-26T10:40:00Z");
    // 10 minutes break between 10:40 and 10:50
    expect(second!.start_at).toBe("2026-11-26T10:50:00Z");
    expect(second!.end_at).toBe("2026-11-26T11:35:00Z");
    expect(Date.parse(second!.end_at)).toBeLessThanOrEqual(Date.parse("2026-11-26T14:00:00Z"));
  });

  it("never overlaps with commitments or other sessions", () => {
    const result = computeDeterministicPlan(
      baseInput({
        commitments: [
          {
            start_at: "2026-11-26T10:30:00Z",
            end_at: "2026-11-26T11:30:00Z"
          }
        ]
      })
    );

    expect(result.sessions).toHaveLength(2);
    const commitStart = Date.parse("2026-11-26T10:30:00Z");
    const commitEnd = Date.parse("2026-11-26T11:30:00Z");

    for (let i = 0; i < result.sessions.length; i++) {
      const s = result.sessions[i]!;
      const sStart = Date.parse(s.start_at);
      const sEnd = Date.parse(s.end_at);
      expect(sEnd <= commitStart || sStart >= commitEnd).toBe(true);

      if (i > 0) {
        const prevEnd = Date.parse(result.sessions[i - 1]!.end_at);
        expect(sStart - prevEnd).toBeGreaterThanOrEqual(DEFAULT_POLICY.break_minutes * 60_000);
      }
    }
  });

  it("splits large steps into valid chunks respecting min and max session duration", () => {
    const result = computeDeterministicPlan(
      baseInput({
        preparation_steps: [
          {
            id: "step_big",
            task_id: "tsk_alpha",
            title: "Tulis draf lengkap",
            estimated_minutes: 120,
            order: 1,
            energy_requirement: "high"
          }
        ]
      })
    );

    expect(result.conflicts).toHaveLength(0);
    expect(result.sessions).toHaveLength(3);
    for (const s of result.sessions) {
      expect(s.duration_minutes).toBeGreaterThanOrEqual(DEFAULT_POLICY.min_session_minutes);
      expect(s.duration_minutes).toBeLessThanOrEqual(DEFAULT_POLICY.max_session_minutes);
      expect(s.chunk_count).toBe(3);
    }
    expect(result.sessions.reduce((acc, s) => acc + s.duration_minutes, 0)).toBe(120);
  });

  it("returns conflicts and alternatives when window is shorter than min_session_minutes", () => {
    const result = computeDeterministicPlan(
      baseInput({
        window: {
          start_at: "2026-11-26T10:00:00Z",
          end_at: "2026-11-26T10:20:00Z",
          timezone: "Asia/Jakarta"
        }
      })
    );

    expect(result.sessions).toHaveLength(0);
    expect(result.conflicts.some((c) => c.code === "WINDOW_TOO_SHORT")).toBe(true);
    expect(result.alternatives.length).toBeGreaterThan(0);
  });

  it("reports deadline violations as blocking conflicts instead of hiding them", () => {
    const result = computeDeterministicPlan(
      baseInput({
        tasks: [
          {
            id: "tsk_urgent",
            title: "Laporan Praktikum",
            deadline: "2026-11-26T10:30:00Z",
            estimate_minutes: 60,
            progress: 0,
            priority: "high",
            energy_requirement: "medium"
          }
        ],
        preparation_steps: []
      })
    );

    expect(result.conflicts.some((c) => c.code === "DEADLINE_VIOLATION" && c.severity === "blocking")).toBe(
      true
    );
    expect(result.alternatives.length).toBeGreaterThan(0);
  });

  it("ignores current_energy and energy_requirement so low energy emits no energy reasons or chunk caps", () => {
    const result = computeDeterministicPlan(
      baseInput({
        current_energy: "low",
        tasks: [
          {
            id: "tsk_heavy",
            title: "Riset Mendalam",
            deadline: "2026-11-28T17:00:00Z",
            estimate_minutes: 90,
            progress: 0,
            priority: "high",
            energy_requirement: "high"
          },
          {
            id: "tsk_light",
            title: "Rapikan Catatan",
            deadline: "2026-11-28T17:00:00Z",
            estimate_minutes: 30,
            progress: 0,
            priority: "medium",
            energy_requirement: "low"
          }
        ],
        preparation_steps: []
      })
    );

    expect(result.sessions.length).toBeGreaterThan(0);
    // Ordered by deadline (equal) then priority ("high" before "medium"), NOT by energy_requirement
    expect(result.sessions[0]!.task_id).toBe("tsk_heavy");
    // Chunks use policy.max_session_minutes (50), not capped at 30
    expect(result.sessions[0]!.duration_minutes).toBe(45);
    expect(result.reasons.some((r) => r.toLowerCase().includes("energi"))).toBe(false);
    for (const s of result.sessions) {
      expect(s.reason.toLowerCase()).not.toContain("energi");
    }
  });

  it("rejects invalid time windows deterministically", () => {
    expect(() =>
      computeDeterministicPlan(
        baseInput({
          window: {
            start_at: "2026-11-26T14:00:00Z",
            end_at: "2026-11-26T10:00:00Z",
            timezone: "Asia/Jakarta"
          }
        })
      )
    ).toThrow(/end_at/i);

    expect(() =>
      computeDeterministicPlan(
        baseInput({
          window: {
            start_at: "2026-11-26T10:00:00Z",
            end_at: "2026-11-26T12:00:00Z",
            timezone: "Invalid/Zone"
          }
        })
      )
    ).toThrow(/Timezone/i);
  });
});

describe("canonical json and plan hash", () => {
  it("serializes keys deterministically regardless of insertion order", () => {
    expect(canonicalJson({ b: 2, a: { d: 4, c: 3 } })).toBe(
      canonicalJson({ a: { c: 3, d: 4 }, b: 2 })
    );
  });

  it("produces stable sha256 plan hash and changes when planning inputs change", () => {
    const planA = computeDeterministicPlan(baseInput());
    const planB = computeDeterministicPlan(
      baseInput({ expected_context_version: 2 })
    );

    expect(planA.plan_hash).not.toBe(planB.plan_hash);

    const recomputed = computePlanHash({
      task_ids: ["tsk_alpha"],
      preparation_steps: baseInput().preparation_steps.slice().reverse(),
      sessions: planA.sessions.slice().reverse(),
      window: baseInput().window,
      current_energy: "medium",
      policy: DEFAULT_POLICY,
      expected_context_version: 1
    });

    expect(recomputed).toBe(planA.plan_hash);
  });
});

describe("reminder derivation and quiet hours", () => {
  it("rejects reminder derivation from non-active revisions", () => {
    expect(() =>
      deriveRemindersFromRevision({
        revision: {
          id: "rev_1",
          status: "superseded",
          sessions: [],
          window: {
            start_at: "2026-11-26T10:00:00Z",
            end_at: "2026-11-26T12:00:00Z",
            timezone: "Asia/Jakarta"
          }
        },
        quietHours: null,
        now: BASE_NOW
      })
    ).toThrow(/aktif/i);
  });

  it("shifts reminders out of overnight quiet hours crossing midnight", () => {
    const quiet = {
      timezone: "Asia/Jakarta", // UTC+7
      quiet_hours_start: "22:00",
      quiet_hours_end: "07:00"
    };

    // 2026-11-26T16:30:00Z = 2026-11-26 23:30 Asia/Jakarta (inside quiet hours)
    expect(isInQuietHours("2026-11-26T16:30:00Z", quiet)).toBe(true);
    // Shifted to 2026-11-27 07:00 Asia/Jakarta = 2026-11-27T00:00:00Z
    expect(shiftOutOfQuietHours("2026-11-26T16:30:00Z", quiet)).toBe("2026-11-27T00:00:00Z");

    // 2026-11-26T22:00:00Z = 2026-11-27 05:00 Asia/Jakarta (early morning quiet hours)
    expect(isInQuietHours("2026-11-26T22:00:00Z", quiet)).toBe(true);
    expect(shiftOutOfQuietHours("2026-11-26T22:00:00Z", quiet)).toBe("2026-11-27T00:00:00Z");

    // 2026-11-26T05:00:00Z = 2026-11-26 12:00 Asia/Jakarta (outside quiet hours)
    expect(isInQuietHours("2026-11-26T05:00:00Z", quiet)).toBe(false);
    expect(shiftOutOfQuietHours("2026-11-26T05:00:00Z", quiet)).toBe("2026-11-26T05:00:00Z");
  });

  it("skips a reminder when quiet hours would shift it past the session start", () => {
    const reminders = deriveRemindersFromRevision({
      revision: {
        id: "rev_quiet",
        status: "active",
        sessions: [
          {
            id: "ses_quiet",
            task_id: "tsk_quiet",
            preparation_step_id: null,
            title: "Sesi pagi",
            start_at: "2026-11-25T23:30:00Z",
            end_at: "2026-11-26T00:30:00Z",
            duration_minutes: 60,
            chunk_index: 1,
            chunk_count: 1,
            energy_requirement: "medium",
            reason: "Sesi pagi terjadwal"
          }
        ],
        window: {
          start_at: "2026-11-25T23:30:00Z",
          end_at: "2026-11-26T00:30:00Z",
          timezone: "Asia/Jakarta"
        }
      },
      quietHours: {
        timezone: "Asia/Jakarta",
        quiet_hours_start: "22:00",
        quiet_hours_end: "07:00"
      },
      now: "2026-11-25T22:00:00Z",
      leadMinutes: 15
    });

    expect(reminders).toEqual([]);
  });

  it("derives actionable reminders from an active revision without leaking raw notes", () => {
    const plan = computeDeterministicPlan(baseInput());
    const reminders = deriveRemindersFromRevision({
      revision: {
        id: "rev_active",
        status: "active",
        sessions: plan.sessions,
        window: baseInput().window
      },
      quietHours: {
        timezone: "Asia/Jakarta",
        quiet_hours_start: "22:00",
        quiet_hours_end: "07:00"
      },
      now: BASE_NOW,
      leadMinutes: 15
    });

    expect(reminders).toHaveLength(2);
    expect(reminders[0]!.revision_id).toBe("rev_active");
    expect(reminders[0]!.scheduled_at).toBe("2026-11-26T09:45:00Z");
    expect(reminders[0]!.action_label).toBe("Mulai sesi fokus");
  });
});

describe("M2 domain transitions", () => {
  it("enforces legal transitions for preparation steps, plan drafts, and reminders", () => {
    expect(() => assertPreparationStepTransition("proposed", "confirmed")).not.toThrow();
    expect(() => assertPreparationStepTransition("completed", "proposed")).toThrow();

    expect(() => assertPlanDraftTransition("awaiting_approval", "applied")).not.toThrow();
    expect(() => assertPlanDraftTransition("rejected", "applied")).toThrow();

    expect(() => assertReminderTransition("scheduled", "snoozed")).not.toThrow();
    expect(() => assertReminderTransition("dismissed", "scheduled")).toThrow();
  });
});

describe("multi-day distribution and tight deadline scheduling", () => {
  const multiDayWindow = {
    start_at: "2026-11-27T02:00:00Z", // 09:00 WIB Jumat 27 Nov
    end_at: "2026-11-30T10:00:00Z", // 17:00 WIB Senin 30 Nov
    timezone: "Asia/Jakarta"
  };
  const multiSteps = [
    {
      id: "step_m1",
      task_id: "tsk_alpha",
      title: "Riset bahan",
      estimated_minutes: 30,
      order: 1,
      energy_requirement: "low" as const
    },
    {
      id: "step_m2",
      task_id: "tsk_alpha",
      title: "Susun slide",
      estimated_minutes: 45,
      order: 2,
      energy_requirement: "high" as const
    },
    {
      id: "step_m3",
      task_id: "tsk_alpha",
      title: "Latihan presentasi",
      estimated_minutes: 30,
      order: 3,
      energy_requirement: "medium" as const
    }
  ];

  it("spreads multi-step task across different days when distribution is spread_days", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T01:00:00Z",
        tasks: [
          {
            id: "tsk_alpha",
            title: "Presentasi SPK",
            deadline: "2026-11-30T10:00:00Z",
            estimate_minutes: 105,
            progress: 0,
            priority: "high",
            energy_requirement: "medium"
          }
        ],
        preparation_steps: multiSteps,
        window: multiDayWindow,
        distribution: "spread_days"
      })
    );

    expect(plan.conflicts).toHaveLength(0);
    expect(plan.sessions).toHaveLength(3);
    const dayKeys = plan.sessions.map((s) =>
      new Date(Date.parse(s.start_at) + 7 * 3600_000).toISOString().slice(0, 10)
    );
    expect(new Set(dayKeys).size).toBe(3);
    expect(dayKeys[0]! < dayKeys[1]!).toBe(true);
    expect(dayKeys[1]! < dayKeys[2]!).toBe(true);
  });

  it("keeps all steps on the same day when distribution is same_day", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T01:00:00Z",
        tasks: [
          {
            id: "tsk_alpha",
            title: "Presentasi SPK",
            deadline: "2026-11-30T10:00:00Z",
            estimate_minutes: 105,
            progress: 0,
            priority: "high",
            energy_requirement: "medium"
          }
        ],
        preparation_steps: multiSteps,
        window: multiDayWindow,
        distribution: "same_day"
      })
    );

    expect(plan.conflicts).toHaveLength(0);
    expect(plan.sessions).toHaveLength(3);
    const dayKeys = plan.sessions.map((s) =>
      new Date(Date.parse(s.start_at) + 7 * 3600_000).toISOString().slice(0, 10)
    );
    expect(new Set(dayKeys).size).toBe(1);
  });

  it("uses auto as the default distribution and produces clear Indonesian reasons", () => {
    const defaultSpread = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T01:00:00Z",
        tasks: [
          {
            id: "tsk_alpha",
            title: "Presentasi SPK",
            deadline: "2026-11-30T10:00:00Z",
            estimate_minutes: 105,
            progress: 0,
            priority: "high"
          }
        ],
        preparation_steps: multiSteps,
        window: multiDayWindow
      })
    );
    const spreadDays = defaultSpread.sessions.map((s) =>
      new Date(Date.parse(s.start_at) + 7 * 3600_000).toISOString().slice(0, 10)
    );
    expect(new Set(spreadDays).size).toBeGreaterThanOrEqual(2);
    expect(defaultSpread.reasons.some((r) => /Dicicil di \d+ hari karena tenggat masih \d+ hari lagi/i.test(r))).toBe(
      true
    );

    const tightAuto = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T01:00:00Z",
        tasks: [
          {
            id: "tsk_alpha",
            title: "Laporan Urgent",
            deadline: "2026-11-27T17:00:00Z", // 16 hours away
            estimate_minutes: 105,
            progress: 0,
            priority: "high"
          }
        ],
        preparation_steps: multiSteps,
        window: multiDayWindow
      })
    );
    expect(tightAuto.conflicts).toHaveLength(0);
    const tightDays = tightAuto.sessions.map((s) =>
      new Date(Date.parse(s.start_at) + 7 * 3600_000).toISOString().slice(0, 10)
    );
    expect(new Set(tightDays).size).toBe(1);
    expect(tightAuto.reasons.some((r) => r.includes("kurang dari 24 jam"))).toBe(true);
  });
});

describe("pinned sessions (manual date/time overrides)", () => {
  it("places pinned sessions at exact start_at and avoids overlapping unpinned sessions", () => {
    const basePlan = computeDeterministicPlan(baseInput());
    const pinnedPlan = computeDeterministicPlan(
      baseInput({
        pinned_sessions: [
          {
            task_id: "tsk_alpha",
            preparation_step_id: "step_2",
            start_at: "2026-11-26T10:00:00Z"
          }
        ]
      })
    );

    expect(pinnedPlan.conflicts).toHaveLength(0);
    expect(pinnedPlan.sessions).toHaveLength(2);

    const step2 = pinnedPlan.sessions.find((s) => s.preparation_step_id === "step_2")!;
    const step1 = pinnedPlan.sessions.find((s) => s.preparation_step_id === "step_1")!;

    expect(step2.start_at).toBe("2026-11-26T10:00:00Z");
    expect(step2.end_at).toBe("2026-11-26T10:45:00Z");
    // 10-minute break after 10:45 -> 10:55
    expect(step1.start_at).toBe("2026-11-26T10:55:00Z");
    expect(step1.end_at).toBe("2026-11-26T11:35:00Z");
    expect(pinnedPlan.plan_hash).not.toBe(basePlan.plan_hash);
  });

  it("emits PINNED_CONFLICT warning when a pinned session overlaps an active commitment", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        commitments: [
          {
            start_at: "2026-11-26T11:00:00Z",
            end_at: "2026-11-26T12:00:00Z"
          }
        ],
        pinned_sessions: [
          {
            task_id: "tsk_alpha",
            preparation_step_id: "step_1",
            start_at: "2026-11-26T11:15:00Z"
          }
        ]
      })
    );

    const pinnedConflict = plan.conflicts.find((c) => c.code === "PINNED_CONFLICT");
    expect(pinnedConflict).toBeDefined();
    expect(pinnedConflict!.severity).toBe("warning");
    expect(pinnedConflict!.task_id).toBe("tsk_alpha");
    expect(pinnedConflict!.preparation_step_id).toBe("step_1");

    const step1 = plan.sessions.find((s) => s.preparation_step_id === "step_1")!;
    expect(step1.start_at).toBe("2026-11-26T11:15:00Z");
    expect(step1.end_at).toBe("2026-11-26T11:55:00Z");
  });

  it("expands window and adds assumption when a pinned session lies outside the requested window", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        pinned_sessions: [
          {
            task_id: "tsk_alpha",
            preparation_step_id: "step_2",
            start_at: "2026-11-27T08:00:00Z"
          }
        ]
      })
    );

    expect(plan.assumptions).toContain("Rentang diperluas mengikuti jadwal yang kamu pilih");
    expect(plan.window.start_at).toBe("2026-11-26T10:00:00Z");
    expect(plan.window.end_at).toBe("2026-11-27T08:45:00Z");

    const step2 = plan.sessions.find((s) => s.preparation_step_id === "step_2")!;
    expect(step2.start_at).toBe("2026-11-27T08:00:00Z");
    expect(step2.end_at).toBe("2026-11-27T08:45:00Z");
  });

  it("still marks DEADLINE_VIOLATION if a pinned session finishes past the task deadline", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        tasks: [
          {
            id: "tsk_alpha",
            title: "Makalah",
            deadline: "2026-11-26T12:00:00Z",
            estimate_minutes: 40,
            progress: 0,
            priority: "high"
          }
        ],
        preparation_steps: [],
        pinned_sessions: [
          {
            task_id: "tsk_alpha",
            preparation_step_id: null,
            start_at: "2026-11-26T12:00:00Z"
          }
        ]
      })
    );

    expect(plan.conflicts.some((c) => c.code === "DEADLINE_VIOLATION" && c.severity === "blocking")).toBe(
      true
    );
  });
});
