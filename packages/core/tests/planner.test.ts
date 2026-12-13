import { describe, expect, it } from "vitest";
import {
  assertPlanDraftTransition,
  assertPreparationStepTransition,
  assertReminderTransition,
  buildDefaultPreparationSteps,
  canonicalJson,
  computeDeterministicPlan,
  computePlanHash,
  deriveRemindersFromRevision,
  isInQuietHours,
  shiftOutOfQuietHours,
  validatePlanSessions,
  type PlannerInput,
  type PlannerPolicy
} from "../src/index";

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

  it("rolls back partially placed chunks when a later chunk cannot fit", () => {
    const input = baseInput({
      preparation_steps: [],
      window: {
        start_at: "2026-11-26T10:00:00Z",
        end_at: "2026-11-26T11:00:00Z",
        timezone: "Asia/Jakarta"
      }
    });

    const result = computeDeterministicPlan(input);

    // 90 menit terbagi menjadi dua chunk 45 menit; hanya chunk pertama yang muat.
    expect(result.sessions).toEqual([]);
    expect(result.conflicts).toContainEqual(
      expect.objectContaining({
        code: "INSUFFICIENT_CAPACITY",
        severity: "blocking",
        details: expect.objectContaining({ required_minutes: 90 })
      })
    );
  });

  it("keeps 25/30 minute work exact and reports 31 minutes as unschedulable", () => {
    const policy = { ...DEFAULT_POLICY, max_session_minutes: 30 };
    for (const minutes of [25, 30, 31]) {
      const plan = computeDeterministicPlan(
        baseInput({
          policy,
          preparation_steps: [
            {
              id: "step_chunk_boundary",
              task_id: "tsk_alpha",
              title: "Sesi batas durasi",
              estimated_minutes: minutes,
              energy_requirement: "medium",
              order: 1
            }
          ]
        })
      );

      if (minutes <= 30) {
        expect(plan.conflicts).toHaveLength(0);
        expect(plan.sessions).toHaveLength(1);
        expect(plan.sessions[0]!.duration_minutes).toBe(minutes);
      } else {
        expect(plan.sessions).toHaveLength(0);
        expect(plan.conflicts).toContainEqual(
          expect.objectContaining({
            code: "INSUFFICIENT_CAPACITY",
            severity: "blocking",
            details: expect.objectContaining({ required_minutes: 31 })
          })
        );
      }
    }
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

  it("treats an already-missed deadline as a warning during recovery", () => {
    const input = baseInput({
      tasks: [
        {
          id: "tsk_overdue",
          title: "Pulihkan tugas terlewat",
          deadline: "2026-11-26T08:00:00Z",
          estimate_minutes: 60,
          progress: 0,
          priority: "high"
        }
      ],
      preparation_steps: []
    });
    const plan = computeDeterministicPlan(input);
    const deadlineConflicts = plan.conflicts.filter(
      (conflict) => conflict.code === "DEADLINE_VIOLATION"
    );

    expect(plan.sessions).toHaveLength(2);
    expect(deadlineConflicts.length).toBeGreaterThan(0);
    expect(deadlineConflicts.every((conflict) => conflict.severity === "warning")).toBe(true);
    const validatedDeadlineConflicts = validatePlanSessions({ ...input, sessions: plan.sessions })
      .filter((conflict) => conflict.code === "DEADLINE_VIOLATION");
    expect(validatedDeadlineConflicts.length).toBeGreaterThan(0);
    expect(validatedDeadlineConflicts.every((conflict) => conflict.severity === "warning")).toBe(true);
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

describe("reject-only plan session validation", () => {
  function validInput() {
    const input = baseInput();
    const sessions = computeDeterministicPlan(input).sessions;
    return { input, sessions };
  }

  it("accepts a valid candidate without moving or rewriting sessions", () => {
    const { input, sessions } = validInput();

    expect(validatePlanSessions({ ...input, sessions })).toEqual([]);
  });

  it("rejects overlapping sessions", () => {
    const { input, sessions } = validInput();
    const overlapping = sessions.map((session, index) =>
      index === 1
        ? { ...session, start_at: "2026-11-26T10:00:00Z", end_at: "2026-11-26T10:45:00Z" }
        : session
    );

    expect(
      validatePlanSessions({ ...input, sessions: overlapping }).some(
        (conflict) => conflict.code === "COMMITMENT_CONFLICT" && conflict.severity === "blocking"
      )
    ).toBe(true);
  });

  it("rejects sessions without the required break", () => {
    const { input, sessions } = validInput();
    const tooClose = sessions.map((session, index) =>
      index === 1
        ? { ...session, start_at: "2026-11-26T10:45:00Z", end_at: "2026-11-26T11:30:00Z" }
        : session
    );

    expect(
      validatePlanSessions({ ...input, sessions: tooClose }).some(
        (conflict) => conflict.code === "INSUFFICIENT_CAPACITY" && conflict.message.includes("Jeda")
      )
    ).toBe(true);
  });

  it("rejects commitment, window, and deadline violations", () => {
    const { input, sessions } = validInput();
    const outsideWindow = sessions.map((session, index) =>
      index === 0
        ? { ...session, start_at: "2026-11-26T09:30:00Z", end_at: "2026-11-26T10:10:00Z" }
        : session
    );
    const urgentInput = {
      ...input,
      tasks: [{ ...input.tasks[0]!, deadline: "2026-11-26T10:20:00Z" }]
    };

    expect(
      validatePlanSessions({
        ...input,
        commitments: [{ start_at: "2026-11-26T10:00:00Z", end_at: "2026-11-26T10:30:00Z" }],
        sessions
      }).some((conflict) => conflict.code === "COMMITMENT_CONFLICT")
    ).toBe(true);
    expect(
      validatePlanSessions({ ...input, sessions: outsideWindow }).some(
        (conflict) => conflict.code === "WINDOW_TOO_SHORT"
      )
    ).toBe(true);
    expect(
      validatePlanSessions({ ...urgentInput, sessions }).some(
        (conflict) =>
          conflict.code === "DEADLINE_VIOLATION" && conflict.severity === "blocking"
      )
    ).toBe(true);
  });

  it("rejects incomplete work and pinned-time mismatches", () => {
    const { input, sessions } = validInput();

    expect(
      validatePlanSessions({ ...input, sessions: sessions.slice(0, 1) }).some(
        (conflict) =>
          conflict.code === "INSUFFICIENT_CAPACITY" &&
          conflict.details.preparation_step_id === "step_2"
      )
    ).toBe(true);

    const pinned = validatePlanSessions({
      ...input,
      pinned_sessions: [
        { task_id: "tsk_alpha", preparation_step_id: "step_1", start_at: "2026-11-26T11:00:00Z" }
      ],
      sessions
    });
    expect(pinned.some((conflict) => conflict.code === "PINNED_CONFLICT")).toBe(true);
  });

  it("rejects structurally invalid model output instead of repairing it", () => {
    const { input, sessions } = validInput();
    const invalidDuration = sessions.map((session, index) =>
      index === 0 ? { ...session, duration_minutes: session.duration_minutes + 1 } : session
    );

    expect(() => validatePlanSessions({ ...input, sessions: invalidDuration })).toThrow(/Durasi/i);
    expect(() =>
      validatePlanSessions({
        ...input,
        sessions: [{ ...sessions[0]!, id: sessions[0]!.id }, { ...sessions[1]!, id: sessions[0]!.id }]
      })
    ).toThrow(/duplikat/i);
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

  it("skips reminders for sessions that already started", () => {
    const reminders = deriveRemindersFromRevision({
      revision: {
        id: "rev_started",
        status: "active",
        sessions: [
          {
            id: "ses_started",
            task_id: "tsk_started",
            preparation_step_id: null,
            title: "Sesi sudah mulai",
            start_at: "2026-11-26T08:50:00Z",
            end_at: "2026-11-26T09:40:00Z",
            duration_minutes: 50,
            chunk_index: 1,
            chunk_count: 1,
            energy_requirement: "medium",
            reason: "Sesi sudah berjalan"
          },
          {
            id: "ses_upcoming",
            task_id: "tsk_upcoming",
            preparation_step_id: null,
            title: "Sesi berikutnya",
            start_at: "2026-11-26T10:00:00Z",
            end_at: "2026-11-26T10:50:00Z",
            duration_minutes: 50,
            chunk_index: 1,
            chunk_count: 1,
            energy_requirement: "medium",
            reason: "Sesi berikutnya"
          }
        ],
        window: {
          start_at: "2026-11-26T08:50:00Z",
          end_at: "2026-11-26T10:50:00Z",
          timezone: "Asia/Jakarta"
        }
      },
      quietHours: null,
      now: BASE_NOW,
      leadMinutes: 15
    });

    expect(reminders.map((reminder) => reminder.session_id)).toEqual(["ses_upcoming"]);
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

describe("domain transitions", () => {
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

  it("never lets a same_day session cross local midnight", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-26T15:00:00Z",
        window: {
          start_at: "2026-11-26T16:00:00Z", // 23:00 WIB
          end_at: "2026-11-26T18:00:00Z", // 01:00 WIB
          timezone: "Asia/Jakarta"
        },
        tasks: [
          {
            id: "tsk_midnight",
            title: "Tugas tengah malam",
            deadline: null,
            estimate_minutes: 90,
            progress: 0,
            priority: "medium",
            energy_requirement: "medium"
          }
        ],
        preparation_steps: [],
        distribution: "same_day"
      })
    );

    expect(plan.sessions.length).toBeGreaterThan(0);
    for (const session of plan.sessions) {
      const startDay = new Date(Date.parse(session.start_at) + 7 * 3600_000)
        .toISOString()
        .slice(0, 10);
      const endDay = new Date(Date.parse(session.end_at) - 1 + 7 * 3600_000)
        .toISOString()
        .slice(0, 10);
      expect(endDay).toBe(startDay);
    }
  });

  it("rejects same_day sessions whose end crosses local midnight", () => {
    const input = baseInput({
      now: "2026-11-26T12:00:00Z",
      tasks: [
        {
          id: "tsk_alpha",
          title: "Tugas malam",
          deadline: null,
          estimate_minutes: 60,
          progress: 0,
          priority: "medium"
        }
      ],
      preparation_steps: [],
      window: {
        start_at: "2026-11-26T13:00:00Z",
        end_at: "2026-11-26T18:00:00Z",
        timezone: "Asia/Jakarta"
      },
      distribution: "same_day"
    });
    const session = (startAt: string, endAt: string) => ({
      id: "ses_same_day",
      task_id: "tsk_alpha",
      preparation_step_id: null,
      title: "Sesi malam",
      start_at: startAt,
      end_at: endAt,
      duration_minutes: 60,
      chunk_index: 1,
      chunk_count: 1,
      energy_requirement: "medium" as const,
      reason: "test"
    });

    const crossing = validatePlanSessions({
      ...input,
      // 23:30-00:30 WIB
      sessions: [session("2026-11-26T16:30:00Z", "2026-11-26T17:30:00Z")]
    });
    expect(crossing.some((conflict) => conflict.message.includes("same_day"))).toBe(true);

    const sameDay = validatePlanSessions({
      ...input,
      // 21:00-22:00 WIB
      sessions: [session("2026-11-26T14:00:00Z", "2026-11-26T15:00:00Z")]
    });
    expect(sameDay.some((conflict) => conflict.message.includes("same_day"))).toBe(false);
  });

  it("ignores weekly availability windows that fall inside sleep hours", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-26T17:00:00Z",
        window: {
          start_at: "2026-11-26T18:00:00Z", // 01:00 WIB
          end_at: "2026-11-26T22:00:00Z", // 05:00 WIB
          timezone: "Asia/Jakarta"
        },
        availability: {
          timezone: "Asia/Jakarta",
          sleep_start: "22:00",
          sleep_end: "06:00",
          weekly_windows: [{ day: 4, start: "02:00", end: "04:00" }]
        },
        tasks: [
          {
            id: "tsk_alpha",
            title: "Tugas pagi",
            deadline: null,
            estimate_minutes: 30,
            progress: 0,
            priority: "medium"
          }
        ],
        preparation_steps: []
      })
    );

    expect(plan.sessions).toHaveLength(0);
    expect(plan.conflicts.some((conflict) => conflict.code === "NO_AVAILABLE_SLOTS")).toBe(true);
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

  it("emits a PINNED_CONFLICT warning when a pinned session overlaps an active commitment", () => {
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

  it("flags a PINNED_CONFLICT warning when two pinned sessions are closer than the break gap", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        pinned_sessions: [
          {
            task_id: "tsk_alpha",
            preparation_step_id: "step_1",
            start_at: "2026-11-26T10:00:00Z"
          },
          {
            task_id: "tsk_alpha",
            preparation_step_id: "step_2",
            start_at: "2026-11-26T10:45:00Z"
          }
        ]
      })
    );

    const pinnedConflict = plan.conflicts.find(
      (conflict) => conflict.code === "PINNED_CONFLICT" && conflict.details.breaks_pinned_gap === true
    );
    expect(pinnedConflict).toBeDefined();
    expect(pinnedConflict!.severity).toBe("warning");
  });

  it("flags a PINNED_CONFLICT warning when a pinned session is outside awake hours", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        availability: {
          timezone: "Asia/Jakarta",
          sleep_start: "22:00",
          sleep_end: "06:00",
          weekly_windows: [{ day: 4, start: "06:00", end: "09:00" }]
        },
        pinned_sessions: [
          {
            task_id: "tsk_alpha",
            preparation_step_id: "step_1",
            start_at: "2026-11-26T16:00:00Z"
          }
        ]
      })
    );

    // 16:00Z = 23:00 WIB, inside the 22:00-06:00 sleep window.
    const pinnedConflict = plan.conflicts.find(
      (conflict) =>
        conflict.code === "PINNED_CONFLICT" && conflict.details.outside_awake_slots === true
    );
    expect(pinnedConflict).toBeDefined();
    expect(pinnedConflict!.severity).toBe("warning");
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

describe("two-tier availability and empty calendar slot fallback", () => {
  const narrowAvailability = {
    timezone: "Asia/Jakarta",
    sleep_start: "22:00",
    sleep_end: "07:00",
    weekly_windows: [
      { day: 0, start: "20:00", end: "22:00" },
      { day: 1, start: "20:00", end: "21:00" },
      { day: 2, start: "20:00", end: "22:00" },
      { day: 3, start: "20:00", end: "22:00" },
      { day: 4, start: "20:00", end: "22:00" },
      { day: 5, start: "20:00", end: "22:00" },
      { day: 6, start: "20:00", end: "22:00" }
    ]
  };

  it("keeps sessions inside weekly_windows without fallback assumptions when preferred slots suffice", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T04:00:00Z", // Fri 27 Nov 11:00 WIB
        window: {
          start_at: "2026-11-27T04:00:00Z",
          end_at: "2026-12-01T06:00:00Z", // Tue 1 Dec 13:00 WIB
          timezone: "Asia/Jakarta"
        },
        availability: narrowAvailability,
        tasks: [
          {
            id: "tsk_ringkas",
            title: "Review Catatan",
            deadline: "2026-12-01T06:00:00Z",
            estimate_minutes: 40,
            progress: 0,
            priority: "medium"
          }
        ],
        preparation_steps: []
      })
    );

    expect(plan.conflicts).toHaveLength(0);
    expect(plan.sessions).toHaveLength(1);
    const startHourWib = new Date(Date.parse(plan.sessions[0]!.start_at) + 7 * 3600_000).getUTCHours();
    expect(startHourWib).toBeGreaterThanOrEqual(20);
    expect(startHourWib).toBeLessThan(22);
    expect(plan.assumptions.some((a) => a.includes("slot kalender kosong"))).toBe(false);
  });

  it("spills into empty awake calendar slots when weekly_windows are full while avoiding sleep and commitments", () => {
    const preserved = [
      {
        id: "ses_pres_fri",
        task_id: "tsk_other",
        preparation_step_id: null,
        title: "Tugas Lain Jum",
        start_at: "2026-11-27T13:00:00Z", // Fri 20:00-22:00 WIB
        end_at: "2026-11-27T15:00:00Z",
        duration_minutes: 120,
        chunk_index: 1,
        chunk_count: 1,
        energy_requirement: "medium" as const,
        reason: "Sudah ada"
      },
      {
        id: "ses_pres_sat",
        task_id: "tsk_other",
        preparation_step_id: null,
        title: "Tugas Lain Sab",
        start_at: "2026-11-28T13:00:00Z", // Sat 20:00-22:00 WIB
        end_at: "2026-11-28T15:00:00Z",
        duration_minutes: 120,
        chunk_index: 1,
        chunk_count: 1,
        energy_requirement: "medium" as const,
        reason: "Sudah ada"
      },
      {
        id: "ses_pres_mon",
        task_id: "tsk_other",
        preparation_step_id: null,
        title: "Tugas Lain Sen",
        start_at: "2026-11-30T13:00:00Z", // Mon 20:00-21:00 WIB
        end_at: "2026-11-30T14:00:00Z",
        duration_minutes: 60,
        chunk_index: 1,
        chunk_count: 1,
        energy_requirement: "medium" as const,
        reason: "Sudah ada"
      }
    ];

    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T04:00:00Z", // Fri 27 Nov 11:00 WIB
        window: {
          start_at: "2026-11-27T04:00:00Z",
          end_at: "2026-12-01T06:00:00Z", // Tue 1 Dec 13:00 WIB
          timezone: "Asia/Jakarta"
        },
        availability: narrowAvailability,
        commitments: [
          {
            start_at: "2026-11-29T00:00:00Z", // Sun 07:00-13:00 WIB occupied
            end_at: "2026-11-29T06:00:00Z"
          }
        ],
        preserved_sessions: preserved,
        tasks: [
          {
            id: "tsk_basdat",
            title: "Tugas mata kuliah basis data",
            deadline: "2026-12-01T06:00:00Z", // Tue 1 Dec 13:00 WIB
            estimate_minutes: 120,
            progress: 0,
            priority: "high"
          }
        ],
        preparation_steps: [
          {
            id: "step_bd_1",
            task_id: "tsk_basdat",
            title: "Kumpulkan bahan",
            estimated_minutes: 30,
            order: 1,
            energy_requirement: "medium"
          },
          {
            id: "step_bd_2",
            task_id: "tsk_basdat",
            title: "Kerjakan inti",
            estimated_minutes: 60,
            order: 2,
            energy_requirement: "medium"
          },
          {
            id: "step_bd_3",
            task_id: "tsk_basdat",
            title: "Tinjau dan rapikan",
            estimated_minutes: 30,
            order: 3,
            energy_requirement: "medium"
          }
        ]
      })
    );

    expect(plan.conflicts).toHaveLength(0);
    expect(plan.sessions.length).toBeGreaterThanOrEqual(3);
    expect(plan.assumptions.some((a) => a.includes("slot kalender kosong"))).toBe(true);
    expect(plan.sessions.some((s) => s.reason.includes("slot kalender kosong"))).toBe(true);

    for (const session of plan.sessions) {
      const sStart = Date.parse(session.start_at);
      const sEnd = Date.parse(session.end_at);
      expect(sEnd).toBeLessThanOrEqual(Date.parse("2026-12-01T06:00:00Z"));
      // Must not overlap Sunday morning commitment (07:00-13:00 WIB)
      expect(sStart < Date.parse("2026-11-29T06:00:00Z") && sEnd > Date.parse("2026-11-29T00:00:00Z")).toBe(
        false
      );
      // Must not enter sleep hours (22:00-07:00 WIB)
      const startWib = new Date(sStart + 7 * 3600_000);
      const endWib = new Date(sEnd + 7 * 3600_000);
      expect(startWib.getUTCHours()).toBeGreaterThanOrEqual(7);
      expect(endWib.getUTCHours() < 22 || (endWib.getUTCHours() === 22 && endWib.getUTCMinutes() === 0)).toBe(
        true
      );
      // Must not overlap preserved sessions
      for (const p of preserved) {
        expect(sStart < Date.parse(p.end_at) && sEnd > Date.parse(p.start_at)).toBe(false);
      }
    }
  });

  it("still reports COMMITMENT_CONFLICT when all awake calendar hours are blocked by commitments", () => {
    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T04:00:00Z",
        window: {
          start_at: "2026-11-27T04:00:00Z",
          end_at: "2026-11-27T15:00:00Z", // Fri 11:00 - 22:00 WIB
          timezone: "Asia/Jakarta"
        },
        availability: narrowAvailability,
        commitments: [
          {
            start_at: "2026-11-27T00:00:00Z",
            end_at: "2026-11-27T15:00:00Z"
          }
        ],
        preparation_steps: []
      })
    );

    expect(plan.sessions).toHaveLength(0);
    expect(plan.conflicts.some((c) => c.code === "COMMITMENT_CONFLICT")).toBe(true);
  });
});

describe("Tier 3 priority stacking (PRIORITY_OVERRIDE)", () => {
  it("stacks a high-priority task over a low-priority preserved session when all awake hours are occupied", () => {
    const preservedMainGame = {
      id: "ses_game_low",
      task_id: "tsk_game",
      preparation_step_id: null,
      title: "Main game",
      start_at: "2026-11-27T03:00:00Z", // 10:00-11:00 WIB
      end_at: "2026-11-27T04:00:00Z",
      duration_minutes: 60,
      chunk_index: 1,
      chunk_count: 1,
      energy_requirement: "low" as const,
      reason: "Jadwal santai"
    };

    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T00:00:00Z", // 07:00 WIB
        window: {
          start_at: "2026-11-27T00:00:00Z", // 07:00 WIB
          end_at: "2026-11-27T08:00:00Z", // 15:00 WIB
          timezone: "Asia/Jakarta"
        },
        availability: {
          timezone: "Asia/Jakarta",
          sleep_start: "22:00",
          sleep_end: "07:00",
          weekly_windows: [{ day: 5, start: "09:00", end: "15:00" }]
        },
        commitments: [
          {
            start_at: "2026-11-27T00:00:00Z", // 07:00-10:00 WIB busy
            end_at: "2026-11-27T03:00:00Z"
          },
          {
            start_at: "2026-11-27T04:00:00Z", // 11:00-15:00 WIB busy
            end_at: "2026-11-27T08:00:00Z"
          }
        ],
        preserved_sessions: [preservedMainGame],
        preserved_session_priorities: { tsk_game: "low" },
        tasks: [
          {
            id: "tsk_urgent_db",
            title: "Tugas Basis Data Urgent",
            deadline: "2026-11-27T05:00:00Z", // 12:00 WIB
            estimate_minutes: 45,
            progress: 0,
            priority: "high"
          }
        ],
        preparation_steps: []
      })
    );

    expect(plan.sessions).toHaveLength(1);
    expect(plan.sessions[0]!.start_at).toBe("2026-11-27T03:00:00Z"); // 10:00 WIB over Main game
    expect(plan.sessions[0]!.end_at).toBe("2026-11-27T03:45:00Z");
    expect(plan.sessions[0]!.reason).toContain("prioritas lebih rendah");
    expect(plan.assumptions.some((a) => a.includes("prioritas lebih rendah"))).toBe(true);

    const overrideConflict = plan.conflicts.find((c) => c.code === "PRIORITY_OVERRIDE");
    expect(overrideConflict).toBeDefined();
    expect(overrideConflict!.severity).toBe("warning");
    expect(overrideConflict!.message).toContain("Main game");
  });

  it("never allows a low-priority task to stack over a high-priority preserved session or commitment", () => {
    const preservedExamPrep = {
      id: "ses_exam_high",
      task_id: "tsk_exam",
      preparation_step_id: null,
      title: "Belajar Ujian",
      start_at: "2026-11-27T03:00:00Z", // 10:00-11:00 WIB
      end_at: "2026-11-27T04:00:00Z",
      duration_minutes: 60,
      chunk_index: 1,
      chunk_count: 1,
      energy_requirement: "high" as const,
      reason: "Prioritas tinggi"
    };

    const plan = computeDeterministicPlan(
      baseInput({
        now: "2026-11-27T00:00:00Z",
        window: {
          start_at: "2026-11-27T00:00:00Z",
          end_at: "2026-11-27T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        availability: {
          timezone: "Asia/Jakarta",
          sleep_start: "22:00",
          sleep_end: "07:00",
          weekly_windows: [{ day: 5, start: "09:00", end: "15:00" }]
        },
        commitments: [
          { start_at: "2026-11-27T00:00:00Z", end_at: "2026-11-27T03:00:00Z" },
          { start_at: "2026-11-27T04:00:00Z", end_at: "2026-11-27T08:00:00Z" }
        ],
        preserved_sessions: [preservedExamPrep],
        preserved_session_priorities: { tsk_exam: "high" },
        tasks: [
          {
            id: "tsk_chill",
            title: "Main game",
            deadline: "2026-11-27T06:00:00Z",
            estimate_minutes: 45,
            progress: 0,
            priority: "low"
          }
        ],
        preparation_steps: []
      })
    );

    expect(plan.sessions).toHaveLength(0);
    expect(plan.conflicts.some((c) => c.severity === "blocking" && c.code === "COMMITMENT_CONFLICT")).toBe(
      true
    );
    expect(plan.conflicts.some((c) => c.code === "PRIORITY_OVERRIDE")).toBe(false);
  });

  it("formats natural single-sentence session reasons without semicolon logs and uses em-dash step separators", () => {
    const plan = computeDeterministicPlan(baseInput());
    expect(plan.sessions).toHaveLength(2);
    expect(plan.sessions[0]!.title).toBe("Makalah Basis Data — Kumpulkan referensi");
    for (const s of plan.sessions) {
      expect(s.reason).not.toContain(";");
      expect(s.reason).toMatch(/\.$/);
    }
  });
});

describe("default preparation step templates", () => {
  it("builds 0/2/3 deterministic steps according to deadline and estimate", () => {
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
      for (const step of buildDefaultPreparationSteps("Tugas", estimate)) {
        expect(step.estimated_minutes).toBeGreaterThanOrEqual(
          DEFAULT_POLICY.min_session_minutes
        );
      }
    }
  });

  it("never repeats the task title in template step titles", () => {
    for (const step of buildDefaultPreparationSteps("Pergi ke pasar", 120, true)) {
      expect(step.title.toLowerCase()).not.toContain("pergi ke pasar");
    }
    for (const step of buildDefaultPreparationSteps("Tugas SPK", 180, true)) {
      expect(step.title.toLowerCase()).not.toContain("tugas spk");
    }
  });
});
