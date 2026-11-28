import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureResponse, TaskDraft } from "@malamin/core";

const {
  harness,
  createCaptureMock,
  createAgentCaptureMock,
  answerAgentCaptureMock,
  confirmAgentCaptureMock
} = vi.hoisted(() => ({
    harness: {
      active: false,
      hookIndex: 0,
      states: [] as unknown[],
      refs: [] as Array<{ current: unknown }>,
      callbacks: [] as Array<{ deps: unknown[] | undefined; fn: unknown }>
    },
    createCaptureMock: vi.fn(),
    createAgentCaptureMock: vi.fn(),
    answerAgentCaptureMock: vi.fn(),
    confirmAgentCaptureMock: vi.fn()
  }));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      if (!harness.active) {
        return actual.useState(initial);
      }
      const idx = harness.hookIndex++;
      if (!(idx in harness.states)) {
        harness.states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const current = harness.states[idx] as T;
        harness.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(current) : next;
      };
      return [harness.states[idx] as T, setState] as const;
    },
    useRef<T>(initial: T) {
      if (!harness.active) {
        return actual.useRef(initial);
      }
      const idx = harness.hookIndex++;
      if (!(idx in harness.refs)) {
        harness.refs[idx] = { current: initial };
      }
      return harness.refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]) {
      if (!harness.active) {
        return actual.useCallback(fn, deps ?? []);
      }
      const idx = harness.hookIndex++;
      const prev = harness.callbacks[idx];
      const depsUnchanged =
        prev &&
        deps &&
        prev.deps &&
        deps.length === prev.deps.length &&
        deps.every((dep, i) => Object.is(dep, prev.deps![i]));
      if (!depsUnchanged) {
        harness.callbacks[idx] = { deps, fn };
      }
      return harness.callbacks[idx]!.fn as T;
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      if (!harness.active) return actual.useEffect(effect, deps);
    }
  };
});

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof import("../src/api/client")>("../src/api/client");
  return {
    ...actual,
    api: {
      ...actual.api,
      createCapture: createCaptureMock,
      createAgentCaptureSession: createAgentCaptureMock,
      answerAgentCaptureSession: answerAgentCaptureMock,
      confirmAgentCaptureSession: confirmAgentCaptureMock
    }
  };
});

import { ApiError } from "../src/api/client";
import { useCaptureController, type CaptureController } from "../src/hooks/useCaptureController";
import { CaptureComposer } from "../src/components/CaptureComposer";

function resetHookHarness() {
  harness.active = false;
  harness.hookIndex = 0;
  harness.states = [];
  harness.refs = [];
  harness.callbacks = [];
}

function renderControllerHook<T>(renderFn: () => T): T {
  harness.active = true;
  harness.hookIndex = 0;
  try {
    return renderFn();
  } finally {
    harness.active = false;
  }
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const sampleDraft: TaskDraft = {
  id: "draft_nav_1",
  account_id: "usr_1",
  title: "Presentasi Etika Profesi",
  tags: ["kuliah"],
  deadline: null,
  estimate_minutes: 45,
  progress: 0,
  priority: "medium",
  energy_requirement: "medium",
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

function makeCaptureResponse(overrides: Partial<CaptureResponse>): CaptureResponse {
  return {
    disposition: "draft_created",
    intent: "capture_task",
    provider_status: "not_configured",
    provider_error: null,
    clarification_id: null,
    questions: [],
    expires_at: null,
    explanation: null,
    nearest_action: null,
    draft: null,
    proposal: null,
    assumptions: [],
    requires_confirmation: false,
    clarification_questions: [],
    tools_used: [],
    ...overrides
  };
}

function renderComposer(controller: CaptureController): string {
  return renderToStaticMarkup(
    <CaptureComposer
      controller={controller}
      onQuickCreateActivity={() => undefined}
      onOpenSettings={() => undefined}
    />
  );
}

describe("CaptureComposer + useCaptureController navigation persistence", () => {
  beforeEach(() => {
    resetHookHarness();
    createCaptureMock.mockReset();
    createAgentCaptureMock.mockReset();
    answerAgentCaptureMock.mockReset();
    confirmAgentCaptureMock.mockReset();
    createAgentCaptureMock.mockRejectedValue(
      new ApiError({
        status: 412,
        code: "PROVIDER_NOT_CONFIGURED",
        message: "Provider belum diatur.",
        retryable: false,
        requestId: "req_test"
      })
    );
  });

  it("delivers draft_created confirmation even when CaptureComposer unmounts before resolution and remounts later", async () => {
    const deferred = createDeferred<CaptureResponse>();
    createCaptureMock.mockReturnValueOnce(deferred.promise);

    const onDraftCreated = vi.fn();
    const onSettled = vi.fn();
    const renderParent = () =>
      renderControllerHook(() =>
        useCaptureController({
          timezone: "Asia/Jakarta",
          onDraftCreated,
          onSettled
        })
      );

    // 1. Mount parent + CaptureComposer on Hari Ini
    let controller = renderParent();
    controller.setText("Presentasi Etika Profesi besok 45 menit");
    controller = renderParent();
    const idleHtml = renderComposer(controller);
    expect(idleHtml).toContain("Presentasi Etika Profesi besok 45 menit");
    expect(idleHtml).toContain("Shift+Enter");
    expect(idleHtml).not.toContain("Ctrl/Cmd+Enter");

    // 2. Submit while mounted -> submitting becomes true and replaces shortcut hint in-place
    const pendingSubmit = controller.submitCapture();
    controller = renderParent();
    expect(controller.submitting).toBe(true);
    const submittingHtml = renderComposer(controller);
    expect(submittingHtml).toContain("Membaca kegiatan yang kamu tulis...");
    expect(submittingHtml).not.toContain("Shift+Enter");

    // 3. Simulate navigating away from Hari Ini (CaptureComposer unmounts, parent stays mounted)
    // CaptureComposer is no longer rendered, then the in-flight request resolves
    const response = makeCaptureResponse({
      disposition: "draft_created",
      draft: sampleDraft
    });
    deferred.resolve(response);
    await pendingSubmit;

    controller = renderParent();
    expect(onDraftCreated).toHaveBeenCalledTimes(1);
    expect(onDraftCreated).toHaveBeenCalledWith(response);
    expect(onSettled).toHaveBeenCalledWith({ kind: "draft_created", response });
    expect(controller.submitting).toBe(false);
    expect(controller.text).toBe("");

    // 4. Remount CaptureComposer when user returns to Hari Ini
    const remountedHtml = renderComposer(controller);
    expect(remountedHtml).toContain("Buat Draft");
    expect(remountedHtml).not.toContain("Membaca kegiatan yang kamu tulis...");
  });

  it("preserves capture error when CaptureComposer unmounts during failure and renders it upon remount", async () => {
    const deferred = createDeferred<CaptureResponse>();
    createCaptureMock.mockReturnValueOnce(deferred.promise);

    const onDraftCreated = vi.fn();
    const onSettled = vi.fn();
    const renderParent = () =>
      renderControllerHook(() =>
        useCaptureController({
          timezone: "Asia/Jakarta",
          onDraftCreated,
          onSettled
        })
      );

    let controller = renderParent();
    controller.setText("Rapat tim besok sore");
    controller = renderParent();

    const pendingSubmit = controller.submitCapture();
    controller = renderParent();
    expect(controller.submitting).toBe(true);

    // Simulate CaptureComposer unmounted while request fails
    const apiError = new ApiError({
      status: 500,
      code: "INTERNAL_ERROR",
      message: "Server lokal gagal memproses tangkapan.",
      retryable: true,
      details: {},
      requestId: "req_err_1"
    });
    deferred.reject(apiError);
    await pendingSubmit;

    controller = renderParent();
    expect(onDraftCreated).not.toHaveBeenCalled();
    expect(controller.submitting).toBe(false);
    expect(controller.error).toBe(apiError);
    expect(controller.text).toBe("Rapat tim besok sore");
    expect(onSettled).toHaveBeenCalledWith({ kind: "error", error: apiError });

    // Remount CaptureComposer on Hari Ini -> error and original text are still visible
    const remountedHtml = renderComposer(controller);
    expect(remountedHtml).toContain('role="alert"');
    expect(remountedHtml).toContain("Server lokal gagal memproses tangkapan.");
    expect(remountedHtml).toContain("Coba Kirim Lagi");
    expect(remountedHtml).toContain("Rapat tim besok sore");
  });

  it("preserves clarification state across unmount/remount and supports reset with or without keeping text", async () => {
    const deferred = createDeferred<CaptureResponse>();
    createCaptureMock.mockReturnValueOnce(deferred.promise);

    const renderParent = () =>
      renderControllerHook(() =>
        useCaptureController({
          timezone: "Asia/Jakarta",
          onDraftCreated: vi.fn()
        })
      );

    let controller = renderParent();
    controller.setText("Siapkan rapat mingguan");
    controller = renderParent();

    const pendingSubmit = controller.submitCapture();
    controller = renderParent();

    deferred.resolve(
      makeCaptureResponse({
        disposition: "needs_clarification",
        intent: "clarify_task",
        clarification_id: "clar_1",
        questions: [
          {
            id: "q_deadline",
            code: "MISSING_DEADLINE",
            field: "deadline",
            question: "Kapan target selesainya?"
          }
        ],
        clarification_questions: ["Kapan target selesainya?"]
      })
    );
    await pendingSubmit;

    controller = renderParent();
    const clarifiedHtml = renderComposer(controller);
    expect(clarifiedHtml).toContain("Perlu klarifikasi singkat (1 pertanyaan)");
    expect(clarifiedHtml).toContain("Kapan target selesainya?");
    expect(clarifiedHtml).toContain("Batal &amp; ubah teks");
    expect(clarifiedHtml).toContain("Kirim Jawaban &amp; Buat Draft");
    expect(clarifiedHtml).not.toContain("Lanjutkan Draft");
    expect(clarifiedHtml).not.toContain("Batal &amp; mulai baru");
    expect(clarifiedHtml).not.toContain("Mulai Ulang");

    // Reset keeping text (as "Batal & ubah teks" does)
    controller.reset({ keepText: true });
    controller = renderParent();
    expect(controller.clarification).toBeNull();
    expect(controller.text).toBe("Siapkan rapat mingguan");

    // Full reset clears text as well
    controller.reset();
    controller = renderParent();
    expect(controller.text).toBe("");
  });

  it("renders server-supplied clarification options as selectable buttons above the custom fallback input", async () => {
    const deferred = createDeferred<CaptureResponse>();
    createCaptureMock.mockReturnValueOnce(deferred.promise);

    const renderParent = () =>
      renderControllerHook(() =>
        useCaptureController({
          timezone: "Asia/Jakarta",
          onDraftCreated: vi.fn()
        })
      );

    let controller = renderParent();
    controller.setText("Presentasi proyek akhir");
    controller = renderParent();

    const pendingSubmit = controller.submitCapture();
    controller = renderParent();

    deferred.resolve(
      makeCaptureResponse({
        disposition: "needs_clarification",
        intent: "clarify_task",
        clarification_id: "clar_opts_1",
        questions: [
          {
            id: "q_deadline",
            code: "MISSING_DEADLINE",
            field: "deadline",
            question: "Kapan target selesainya?",
            options: ["Jumat, 27 Nov", "Senin, 30 Nov"]
          },
          {
            id: "q_notes",
            code: "CLARIFY_DETAILS",
            field: "notes",
            question: "Ada catatan tambahan?"
          }
        ],
        clarification_questions: ["Kapan target selesainya?", "Ada catatan tambahan?"]
      })
    );
    await pendingSubmit;

    controller = renderParent();
    const initialHtml = renderComposer(controller);
    expect(initialHtml).toContain('role="group"');
    expect(initialHtml).toContain("Jumat, 27 Nov");
    expect(initialHtml).toContain("Senin, 30 Nov");
    expect(initialHtml).toContain('aria-pressed="false"');
    expect(initialHtml).toContain('placeholder="Atau tulis jawaban lain..."');
    expect(initialHtml).toContain('placeholder="Tulis jawaban singkat..."');

    // Options render before the custom fallback input for q_deadline
    const groupPos = initialHtml.indexOf("Jumat, 27 Nov");
    const fallbackInputPos = initialHtml.indexOf('id="clarify-q_deadline"');
    expect(groupPos).toBeGreaterThan(-1);
    expect(fallbackInputPos).toBeGreaterThan(groupPos);

    // Selecting an option updates aria-pressed="true" and input value
    controller.setAnswer("q_deadline", "Jumat, 27 Nov");
    controller = renderParent();
    const selectedHtml = renderComposer(controller);
    expect(selectedHtml).toContain('aria-pressed="true"');
    expect(selectedHtml).toContain('value="Jumat, 27 Nov"');
  });

  it("submits on Enter, preserves newline on Shift+Enter, ignores IME composition, and blurs on Escape", () => {
    const submitCapture = vi.fn().mockResolvedValue(undefined);
    const controller: CaptureController = {
      text: "Buat draft presentasi besok pagi",
      setText: vi.fn(),
      submitting: false,
      activity: null,
      error: null,
      clearError: vi.fn(),
      clarification: null,
      answers: {},
      setAnswer: vi.fn(),
      agentCapture: null,
      setAgentAnswer: vi.fn(),
      submitAgentAnswers: vi.fn().mockResolvedValue(undefined),
      confirmAgentCapture: vi.fn().mockResolvedValue(undefined),
      outOfScope: null,
      clearOutOfScope: vi.fn(),
      submitCapture,
      reset: vi.fn()
    };

    function findTextarea(node: unknown): { props: { onKeyDown?: (e: unknown) => void } } | null {
      if (!node || typeof node !== "object") return null;
      const el = node as { type?: unknown; props?: Record<string, unknown> };
      if (el.type === "textarea" && el.props?.id === "nl-capture-input") {
        return el as { props: { onKeyDown?: (e: unknown) => void } };
      }
      const children = el.props?.children;
      if (Array.isArray(children)) {
        for (const child of children) {
          const found = findTextarea(child);
          if (found) return found;
        }
      } else if (children) {
        return findTextarea(children);
      }
      return null;
    }

    harness.active = true;
    harness.hookIndex = 0;
    const tree = CaptureComposer({
      controller,
      onQuickCreateActivity: () => undefined,
      onOpenSettings: () => undefined
    });
    harness.active = false;
    const textarea = findTextarea(tree);
    expect(textarea).not.toBeNull();
    const onKeyDown = textarea!.props.onKeyDown!;

    // Shift+Enter -> newline, does not submit
    const shiftPrevent = vi.fn();
    onKeyDown({
      key: "Enter",
      shiftKey: true,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      nativeEvent: { isComposing: false },
      preventDefault: shiftPrevent
    });
    expect(shiftPrevent).not.toHaveBeenCalled();
    expect(submitCapture).not.toHaveBeenCalled();

    // IME composing -> does not submit
    const imePrevent = vi.fn();
    onKeyDown({
      key: "Enter",
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      nativeEvent: { isComposing: true },
      preventDefault: imePrevent
    });
    expect(imePrevent).not.toHaveBeenCalled();
    expect(submitCapture).not.toHaveBeenCalled();

    // Plain Enter -> submits
    const enterPrevent = vi.fn();
    onKeyDown({
      key: "Enter",
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      nativeEvent: { isComposing: false },
      preventDefault: enterPrevent
    });
    expect(enterPrevent).toHaveBeenCalledTimes(1);
    expect(submitCapture).toHaveBeenCalledTimes(1);

    // Escape -> blurs textarea
    const escPrevent = vi.fn();
    const blur = vi.fn();
    onKeyDown({
      key: "Escape",
      nativeEvent: { isComposing: false },
      preventDefault: escPrevent,
      currentTarget: { blur }
    });
    expect(escPrevent).toHaveBeenCalledTimes(1);
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it("reuses agent action keys across network retries and rotates them after definitive results", async () => {
    const onDraftCreated = vi.fn();
    const renderParent = () =>
      renderControllerHook(() =>
        useCaptureController({ timezone: "Asia/Jakarta", onDraftCreated })
      );
    const waitingForAnswers = {
      session_id: "ags_keys",
      status: "waiting_for_user",
      questions: [
        {
          id: "q_deadline",
          code: "MISSING_DEADLINE",
          field: "deadline",
          question: "Kapan target selesainya?"
        }
      ],
      proposal: null,
      result: null,
      error: null
    };
    const waitingForConfirmation = {
      ...waitingForAnswers,
      status: "waiting_for_confirmation",
      questions: [],
      proposal: {
        title: "Presentasi Etika Profesi",
        tags: [],
        deadline: "2026-11-28T09:00:00Z",
        start_at: null,
        end_at: null,
        estimate_minutes: 45,
        priority: "medium",
        notes: "",
        assumptions: [],
        steps: []
      }
    };

    createAgentCaptureMock
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce(waitingForAnswers);
    let controller = renderParent();
    controller.setText("Presentasi Etika Profesi besok");
    controller = renderParent();
    await controller.submitCapture();
    controller = renderParent();
    await controller.submitCapture();
    const createKeys = createAgentCaptureMock.mock.calls.map((call) => call[1]);
    expect(createKeys).toHaveLength(2);
    expect(createKeys[0]).toBeTruthy();
    expect(createKeys[1]).toBe(createKeys[0]);

    controller.setAgentAnswer("q_deadline", "17.00");
    controller = renderParent();
    answerAgentCaptureMock
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce(waitingForConfirmation);
    await controller.submitAgentAnswers();
    controller = renderParent();
    await controller.submitAgentAnswers();
    const answerKeys = answerAgentCaptureMock.mock.calls.map((call) => call[2]);
    expect(answerKeys).toHaveLength(2);
    expect(answerKeys[0]).toBeTruthy();
    expect(answerKeys[1]).toBe(answerKeys[0]);

    controller = renderParent();
    confirmAgentCaptureMock
      .mockRejectedValueOnce(
        new ApiError({
          status: 500,
          code: "INTERNAL_ERROR",
          message: "Server lokal gagal memproses persetujuan.",
          retryable: true,
          requestId: "req_confirm_retry"
        })
      )
      .mockResolvedValueOnce({
        ...waitingForConfirmation,
        error: { code: "provider_error", message: "Coba setujui lagi untuk menyimpan ulang." }
      })
      .mockResolvedValueOnce({
        session_id: "ags_keys",
        status: "completed",
        questions: [],
        proposal: null,
        result: makeCaptureResponse({ disposition: "draft_created", draft: sampleDraft }),
        error: null
      });
    await controller.confirmAgentCapture(true);
    controller = renderParent();
    await controller.confirmAgentCapture(true);
    controller = renderParent();
    expect(controller.error).toContain("Coba setujui lagi");
    await controller.confirmAgentCapture(true);

    const confirmKeys = confirmAgentCaptureMock.mock.calls.map((call) => call[2]);
    expect(confirmKeys).toHaveLength(3);
    expect(confirmKeys.every(Boolean)).toBe(true);
    expect(new Set(confirmKeys).size).toBe(2);
    expect(confirmKeys[2]).not.toBe(confirmKeys[1]);
    expect(onDraftCreated).toHaveBeenCalledTimes(1);
  });

  it("shows the server's bounded out-of-scope response without creating a session", async () => {
    const onSettled = vi.fn();
    const renderParent = () =>
      renderControllerHook(() =>
        useCaptureController({ timezone: "Asia/Jakarta", onDraftCreated: vi.fn(), onSettled })
      );
    const response = makeCaptureResponse({
      disposition: "out_of_scope",
      intent: "out_of_scope",
      explanation: "MalamIn hanya membantu merencanakan kegiatan.",
      nearest_action: "Tulis jawabanmu sendiri, lalu capture jadwal belajarnya."
    });
    createAgentCaptureMock.mockResolvedValueOnce(response);

    let controller = renderParent();
    controller.setText("Tulis seluruh jawabannya untuk soal kalkulus");
    controller = renderParent();
    await controller.submitCapture();
    controller = renderParent();

    expect(controller.agentCapture).toBeNull();
    expect(controller.outOfScope).toEqual({
      explanation: response.explanation,
      nearestAction: response.nearest_action
    });
    expect(createAgentCaptureMock.mock.calls[0]?.[1]).toBeTruthy();
    expect(onSettled).toHaveBeenCalledWith({ kind: "out_of_scope", response });
  });
});
