// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as ApiClientModule from "../src/api/client";
import type { AgentCaptureSessionResponse } from "../src/api/client";

const { createAgentCaptureSessionMock } = vi.hoisted(() => ({
  createAgentCaptureSessionMock: vi.fn()
}));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiClientModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      createAgentCaptureSession: createAgentCaptureSessionMock
    }
  };
});

import { useCaptureController } from "../src/hooks/useCaptureController";

afterEach(() => {
  cleanup();
  createAgentCaptureSessionMock.mockReset();
});

function waitingSession(): AgentCaptureSessionResponse {
  return {
    session_id: "acs_waiting",
    status: "waiting_for_user",
    questions: [
      {
        id: "q_start",
        code: "CLARIFY_DETAILS",
        question: "Mulai jam berapa?",
        field: "start_at",
        options: ["Pagi", "Malam"]
      }
    ],
    proposal: null,
    result: null,
    error: null
  };
}

describe("useCaptureController recovery", () => {
  it("recoverStaleState clears an unresolved submit with no pending user action", async () => {
    let resolveRequest: (value: AgentCaptureSessionResponse) => void = () => {};
    createAgentCaptureSessionMock.mockImplementationOnce(
      () =>
        new Promise<AgentCaptureSessionResponse>((resolve) => {
          resolveRequest = resolve;
        })
    );
    const { result } = renderHook(() =>
      useCaptureController({
        timezone: "Asia/Jakarta",
        onDraftCreated: vi.fn()
      })
    );

    act(() => {
      result.current.setText("Ujian Jumat 13.00–15.00");
    });
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.submitCapture();
    });
    expect(result.current.submitting).toBe(true);

    act(() => {
      result.current.recoverStaleState?.();
    });
    expect(result.current.submitting).toBe(false);
    expect(result.current.agentCapture).toBeNull();
    expect(result.current.error).toBeNull();

    resolveRequest({
      session_id: "acs_late",
      status: "failed",
      questions: [],
      proposal: null,
      result: null,
      error: { message: "late failure" }
    });
    await act(async () => {
      await pending;
    });
    expect(result.current.submitting).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.agentCapture).toBeNull();
  });

  it("recoverStaleState preserves a valid waiting_for_user session", async () => {
    createAgentCaptureSessionMock.mockResolvedValueOnce(waitingSession());
    const { result } = renderHook(() =>
      useCaptureController({
        timezone: "Asia/Jakarta",
        onDraftCreated: vi.fn()
      })
    );

    act(() => {
      result.current.setText("Belajar malam ini");
    });
    await act(async () => {
      await result.current.submitCapture();
    });
    expect(result.current.agentCapture?.session.session_id).toBe("acs_waiting");

    act(() => {
      result.current.recoverStaleState?.();
    });
    expect(result.current.agentCapture?.session.session_id).toBe("acs_waiting");
    expect(result.current.error).toBeNull();
  });
});
