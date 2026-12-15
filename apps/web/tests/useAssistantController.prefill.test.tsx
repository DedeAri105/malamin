// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createAssistantSessionMock = vi.fn();
const sendAssistantMessageMock = vi.fn();

vi.mock("../src/api/client", () => ({
  ApiError: class ApiError extends Error {
    status = 500;
  },
  api: {
    createAssistantSession: (...args: unknown[]) => createAssistantSessionMock(...args),
    sendAssistantMessage: (...args: unknown[]) => sendAssistantMessageMock(...args),
    listAssistantSessions: vi.fn(async () => ({ items: [] })),
    getAssistantSession: vi.fn(async () => ({
      session: {
        id: "sess_1",
        title: "Sesi baru",
        created_at: "2026-12-15T09:00:00Z",
        updated_at: "2026-12-15T09:00:00Z",
        message_count: 0,
        pending_proposals_count: 0
      },
      messages: [],
      proposals: []
    }))
  }
}));

import { useAssistantController } from "../src/hooks/useAssistantController";

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  createAssistantSessionMock.mockResolvedValue({
    id: "sess_fresh",
    title: "Sesi baru",
    created_at: "2026-12-15T09:00:00Z",
    updated_at: "2026-12-15T09:00:00Z",
    message_count: 0,
    pending_proposals_count: 0
  });
});

describe("prefillComposer (agent-first entry points)", () => {
  it("starts a fresh session, fills the draft, bumps focus nonce, and never sends", async () => {
    const { result } = renderHook(() => useAssistantController({ timezone: "Asia/Jakarta" }));

    await act(async () => {
      await result.current.prefillComposer!(
        "Rencanakan kegiatan baruku — ceritakan kegiatan, tenggat, dan persiapan yang dibutuhkan."
      );
    });

    expect(createAssistantSessionMock).toHaveBeenCalledTimes(1);
    expect(result.current.draftInput).toBe(
      "Rencanakan kegiatan baruku — ceritakan kegiatan, tenggat, dan persiapan yang dibutuhkan."
    );
    expect(result.current.composerFocusNonce).toBe(1);
    expect(result.current.activeSessionId).toBe("sess_fresh");
    expect(sendAssistantMessageMock).not.toHaveBeenCalled();
  });

  it("creates another fresh session on the next prefill instead of reusing the old thread", async () => {
    const { result } = renderHook(() => useAssistantController({ timezone: "Asia/Jakarta" }));

    await act(async () => {
      await result.current.prefillComposer!("Jadwalkan kegiatan pada 2026-12-20 — ...");
    });
    await act(async () => {
      await result.current.prefillComposer!("Atur ulang rencana untuk: Persiapan presentasi");
    });

    expect(createAssistantSessionMock).toHaveBeenCalledTimes(2);
    expect(result.current.draftInput).toBe("Atur ulang rencana untuk: Persiapan presentasi");
    expect(result.current.composerFocusNonce).toBe(2);
    expect(sendAssistantMessageMock).not.toHaveBeenCalled();
  });
});
