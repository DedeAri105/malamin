import { describe, expect, it } from "vitest";
import { canonicalJson, computePlanHash } from "../src/hash";

const fixture = {
  task_ids: ["task-2", "task-1"],
  preparation_steps: [
    {
      id: "step-2",
      task_id: "task-1",
      title: "Practice problems",
      estimated_minutes: 45,
      order: 2,
      energy_requirement: "low"
    },
    {
      id: "step-1",
      task_id: "task-1",
      title: "Read chapter",
      estimated_minutes: 30,
      order: 1
    },
    {
      id: "step-3",
      task_id: "task-2",
      title: "Review notes",
      estimated_minutes: 20,
      order: 1,
      energy_requirement: "high"
    }
  ],
  sessions: [
    {
      id: "session-2",
      task_id: "task-1",
      preparation_step_id: "step-2",
      title: "Practice problems",
      start_at: "2026-01-02T09:00:00Z",
      end_at: "2026-01-02T09:45:00Z",
      duration_minutes: 45,
      chunk_index: 1,
      chunk_count: 1,
      reason: "scheduled"
    },
    {
      id: "session-1",
      task_id: "task-1",
      preparation_step_id: "step-1",
      title: "Read chapter",
      start_at: "2026-01-01T09:00:00Z",
      end_at: "2026-01-01T09:30:00Z",
      duration_minutes: 30,
      chunk_index: 1,
      chunk_count: 1,
      energy_requirement: "medium",
      reason: "scheduled"
    }
  ],
  window: {
    start_at: "2026-01-01T00:00:00Z",
    end_at: "2026-01-03T00:00:00Z",
    timezone: "Asia/Jakarta"
  },
  policy: {
    min_session_minutes: 25,
    max_session_minutes: 90,
    break_minutes: 10,
    min_lead_time_minutes: 15
  },
  expected_context_version: 7
} satisfies Parameters<typeof computePlanHash>[0];

describe("computePlanHash", () => {
  it("pins the digest for a representative fixture", () => {
    expect(computePlanHash(fixture)).toBe(
      "sha256:193fdc5517bdd1515a3d93ea0e1b84a705af9a498ce467759b408efba68b6eb9"
    );
  });
});

describe("canonicalJson", () => {
  it("sorts object keys deterministically, including nested objects", () => {
    expect(canonicalJson({ b: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"b":1}');
    expect(canonicalJson({ z: [{ b: 2, a: 1 }], a: 1 })).toBe('{"a":1,"z":[{"a":1,"b":2}]}');
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  });
});
