import { afterEach, describe, expect, it, vi } from "vitest";

const draftPayload = {
  title: "Riset materi presentasi",
  tags: ["kuliah", "presentasi"]
};

const draftResponse = {
  id: "td_1",
  account_id: "usr_1",
  title: "Riset materi presentasi",
  tags: ["kuliah", "presentasi"],
  deadline: null,
  estimate_minutes: 60,
  progress: 0,
  priority: "medium",
  energy_requirement: "medium",
  commitment_id: null,
  notes: "",
  missing_fields: [],
  assumed_fields: [],
  source: "manual",
  status: "ready",
  version: 1,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

function draftResponseObject(): Response {
  return new Response(JSON.stringify(draftResponse), {
    status: 201,
    headers: { "content-type": "application/json" }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("Web API idempotency keys", () => {
  it("reuses the same key when a failed mutation is retried", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network unavailable"))
      .mockResolvedValueOnce(draftResponseObject());
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");

    await expect(api.createTaskDraft(draftPayload)).rejects.toMatchObject({ status: 0 });
    await expect(api.createTaskDraft(draftPayload)).resolves.toMatchObject({
      id: "td_1",
      tags: ["kuliah", "presentasi"]
    });

    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    const retryHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(firstHeaders["Idempotency-Key"]).toBeTruthy();
    expect(retryHeaders["Idempotency-Key"]).toBe(firstHeaders["Idempotency-Key"]);
  });

  it("uses a fresh key for the next successful logical action", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(draftResponseObject())
      .mockResolvedValueOnce(draftResponseObject());
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");

    await api.createTaskDraft(draftPayload);
    await api.createTaskDraft(draftPayload);

    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(secondHeaders["Idempotency-Key"]).not.toBe(firstHeaders["Idempotency-Key"]);
  });

  it("uses a fresh key once the retried mutation succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network unavailable"))
      .mockResolvedValueOnce(draftResponseObject())
      .mockResolvedValueOnce(draftResponseObject());
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");

    await expect(api.createTaskDraft(draftPayload)).rejects.toMatchObject({ status: 0 });
    await api.createTaskDraft(draftPayload);
    await api.createTaskDraft(draftPayload);

    const keys = fetchMock.mock.calls.map(
      (call) => (call[1]?.headers as Record<string, string>)["Idempotency-Key"]
    );
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("expires a kept retry key instead of reusing it forever", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(new TypeError("network unavailable"))
        .mockResolvedValueOnce(draftResponseObject());
      vi.stubGlobal("fetch", fetchMock);

      const { api } = await import("../src/api/client");

      await expect(api.createTaskDraft(draftPayload)).rejects.toMatchObject({ status: 0 });
      vi.advanceTimersByTime(5 * 60_000 + 1);
      await api.createTaskDraft(draftPayload);

      const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
      const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
      expect(secondHeaders["Idempotency-Key"]).not.toBe(firstHeaders["Idempotency-Key"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses a fresh key after a non-retryable failure", async () => {
    const validationError = new Response(
      JSON.stringify({
        code: "VALIDATION_FAILED",
        message: "Judul wajib diisi",
        retryable: false,
        requestId: "req_validation"
      }),
      { status: 422, headers: { "content-type": "application/json" } }
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(validationError)
      .mockResolvedValueOnce(draftResponseObject());
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");

    await expect(api.createTaskDraft(draftPayload)).rejects.toMatchObject({
      code: "VALIDATION_FAILED"
    });
    await api.createTaskDraft(draftPayload);

    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(secondHeaders["Idempotency-Key"]).not.toBe(firstHeaders["Idempotency-Key"]);
  });
});

describe("Optimistic concurrency", () => {
  it("sends the caller's fresh version instead of a cached response ETag", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(draftResponse), {
          status: 200,
          headers: { "content-type": "application/json", etag: '"1"' }
        })
      )
      .mockResolvedValueOnce(draftResponseObject())
      .mockResolvedValueOnce(draftResponseObject());
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");

    await api.getTaskDraft("td_1");
    await api.updateTaskDraft("td_1", 2, { title: "Versi kedua" });
    await api.updateTaskDraft("td_1", 3, { title: "Versi ketiga" });

    const firstHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
    const secondHeaders = fetchMock.mock.calls[2]?.[1]?.headers as Record<string, string>;
    expect(firstHeaders["If-Match"]).toBe('"2"');
    expect(secondHeaders["If-Match"]).toBe('"3"');
  });
});

describe("Logout", () => {
  it("keeps in-memory auth when server revocation fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network unavailable")));
    const { api, hasAuthToken, setAuthToken } = await import("../src/api/client");
    setAuthToken("session-token");

    await expect(api.logout()).rejects.toMatchObject({ status: 0 });

    expect(hasAuthToken()).toBe(true);
  });
});

describe("Tags API client", () => {
  it("fetches tag summaries from GET /v1/tags and passes tag filter on GET /v1/tasks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [{ tag: "kuliah", count: 3 }] }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [], next_cursor: null, has_more: false }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");

    const tagsRes = await api.listTags();
    expect(tagsRes).toEqual({ items: [{ tag: "kuliah", count: 3 }] });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/tags");

    await api.listTasks({ tag: "kuliah" });
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/v1/tasks?tag=kuliah");
  });
});

describe("Assistant API client", () => {
  it("handles session creation with Idempotency-Key, proposal approval, rejection, and export", async () => {
    const sessionSummary = {
      id: "asess_1",
      title: "Percakapan baru",
      created_at: "2026-11-26T00:00:00Z",
      updated_at: "2026-11-26T00:00:00Z",
      message_count: 0,
      pending_proposals_count: 0
    };
    const proposal = {
      id: "aprop_1",
      session_id: "asess_1",
      message_id: "amsg_1",
      action_type: "create_commitment",
      title: "Tambah komitmen Rapat Mingguan",
      summary: "Menambahkan komitmen baru ke jadwal rutin.",
      diff: [{ field: "title", label: "Judul", before: null, after: "Rapat Mingguan" }],
      proposal_hash: "sha256:abc",
      expected_context_version: 2,
      status: "approved",
      applied_resource_id: "comm_1",
      decided_at: "2026-11-26T00:01:00Z",
      created_at: "2026-11-26T00:00:30Z"
    };
    const exportedPayload = {
      exported_at: "2026-11-26T00:02:00Z",
      session: sessionSummary,
      messages: [],
      proposals: [proposal]
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sessionSummary), {
          status: 201,
          headers: { "content-type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            proposal,
            applied_resource_id: "comm_1",
            context_version: 3
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" }
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ proposal: { ...proposal, status: "rejected" } }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(exportedPayload), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");

    const created = await api.createAssistantSession({ title: "Percakapan baru" });
    expect(created).toEqual(sessionSummary);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/assistant/sessions");
    const createInit = fetchMock.mock.calls[0]?.[1];
    expect(createInit?.method).toBe("POST");
    expect((createInit?.headers as Record<string, string>)["Idempotency-Key"]).toBeTruthy();

    const approved = await api.approveAssistantProposal("aprop_1", {
      proposal_hash: "sha256:abc"
    });
    expect(approved.applied_resource_id).toBe("comm_1");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/v1/assistant/proposals/aprop_1/approve");
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(
      JSON.stringify({ proposal_hash: "sha256:abc" })
    );
    expect(
      (fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)["Idempotency-Key"]
    ).toBeTruthy();

    const rejected = await api.rejectAssistantProposal("aprop_1");
    expect(rejected.proposal.status).toBe("rejected");
    expect(fetchMock.mock.calls[2]?.[0]).toBe("/v1/assistant/proposals/aprop_1/reject");

    const exported = await api.exportAssistantSession("asess_1");
    expect(exported).toEqual(exportedPayload);
    expect(fetchMock.mock.calls[3]?.[0]).toBe("/v1/assistant/sessions/asess_1/export");
  });

  it("streams assistant activity events and resolves the final message response", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: activity\ndata: {"stage":"reading_context","label":"Membaca konteks jadwal"}\n\n'
          )
        );
        controller.enqueue(
          encoder.encode(
            'event: final\ndata: {"session":{"id":"asess_1"},"proposals":[],"provider_status":"not_configured","provider_error":null,"tools_used":[]}\n\n'
          )
        );
        controller.close();
      }
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");
    const activities: unknown[] = [];
    const result = await api.sendAssistantMessage(
      "asess_1",
      {
        content: "Tolong cek jadwalku besok",
        timezone: "Asia/Jakarta"
      },
      undefined,
      (activity) => activities.push(activity)
    );

    expect(result.session.id).toBe("asess_1");
    expect(activities).toEqual([
      { stage: "reading_context", label: "Membaca konteks jadwal" }
    ]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/assistant/sessions/asess_1/messages?stream=true");
    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers.Accept).toBe("text/event-stream");
  });

  it("forwards ask_user, proposal_preview and receipt frames while final still resolves", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: ask_user\ndata: {"session_id":"asess_1","tool_call_id":"tc_1","questions":[{"id":"q1","prompt":"Hari ujian?","options":["Senin","Kamis"],"allow_custom":true}]}\n\n'
          )
        );
        controller.enqueue(
          encoder.encode(
            'event: proposal_preview\ndata: {"session_id":"asess_1","proposal":{"id":"aprop_1","session_id":"asess_1","message_id":"amsg_1","action_type":"reschedule_plan","title":"Rencana belajar","summary":"3 blok menunggu persetujuan.","diff":[],"schedule_diff":null,"auto_applied":false,"can_undo":false,"proposal_hash":"sha256:abc","expected_context_version":2,"status":"pending","applied_resource_id":null,"decided_at":null,"created_at":"2026-11-26T00:00:00Z"}}\n\n'
          )
        );
        controller.enqueue(
          encoder.encode(
            'event: receipt\ndata: {"session_id":"asess_1","receipt_id":"rct_1","status":"applied","summary":"1 perubahan diterapkan."}\n\n'
          )
        );
        controller.enqueue(
          encoder.encode(
            'event: final\ndata: {"session":{"id":"asess_1"},"proposals":[],"provider_status":"not_configured","provider_error":null,"tools_used":[]}\n\n'
          )
        );
        controller.close();
      }
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");
    const events: Array<{ event: string; data: Record<string, unknown> }> = [];
    const result = await api.sendAssistantMessage(
      "asess_1",
      {
        content: "Bantu susun jadwal belajar",
        timezone: "Asia/Jakarta"
      },
      undefined,
      undefined,
      (event) => events.push(event as { event: string; data: Record<string, unknown> })
    );

    expect(result.session.id).toBe("asess_1");
    expect(events.map((event) => event.event)).toEqual([
      "ask_user",
      "proposal_preview",
      "receipt"
    ]);
    const askUser = events[0]!.data as {
      questions: Array<{ prompt: string; options: string[] }>;
    };
    expect(askUser.questions[0]?.prompt).toBe("Hari ujian?");
    expect(askUser.questions[0]?.options).toEqual(["Senin", "Kamis"]);
    const preview = events[1]!.data as { proposal: { id: string; title: string } };
    expect(preview.proposal).toMatchObject({ id: "aprop_1", title: "Rencana belajar" });
    expect(events[2]!.data).toMatchObject({ receipt_id: "rct_1", status: "applied" });
  });

  it("resumes an ask_user turn with prompt-labelled answers and forwards stream frames", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('event: thinking\ndata: {"delta":"menyusun jadwal"}\n\n')
        );
        controller.enqueue(
          encoder.encode(
            'event: final\ndata: {"session":{"id":"asess_1"},"proposals":[],"provider_status":"not_configured","provider_error":null,"tools_used":[]}\n\n'
          )
        );
        controller.close();
      }
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");
    const events: string[] = [];
    const result = await api.resumeAssistantAskUser(
      "asess_1",
      { q1: "Senin" },
      {
        timezone: "Asia/Jakarta",
        questions: [
          { id: "q1", prompt: "Hari ujian?", options: ["Senin", "Kamis"], allow_custom: true }
        ],
        onStream: (event) => events.push(event.event)
      }
    );

    expect(result.session.id).toBe("asess_1");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/v1/assistant/sessions/asess_1/messages?stream=true"
    );
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ content: "Hari ujian? Senin", timezone: "Asia/Jakarta" })
    );
    expect(events).toEqual(["thinking"]);
  });
});

describe("Account security & AI credential client", () => {
  it("posts change-pin with current and new PINs and resolves on 204", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");
    await api.changePin("123456", "654321");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/auth/change-pin");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      current_pin: "123456",
      new_pin: "654321"
    });
  });

  it("posts reset-account, returns {reset:true}, and clears the in-memory token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ reset: true }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { api, hasAuthToken, setAuthToken } = await import("../src/api/client");
    setAuthToken("session-token");

    await expect(api.resetAccount("123456", "HAPUS SEMUA DATA")).resolves.toEqual({
      reset: true
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/auth/reset-account");
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      pin: "123456",
      confirmation_text: "HAPUS SEMUA DATA"
    });
    expect(hasAuthToken()).toBe(false);
  });

  it("passes refresh=true to the AI models endpoint only when requested", async () => {
    const modelsResponse = {
      provider: "groq",
      models: [{ id: "llama-3" }],
      source: "live",
      fetched_at: "2026-01-01T00:00:00Z"
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(modelsResponse), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(modelsResponse), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");

    const refreshed = await api.listAiModels("groq", true);
    expect(refreshed.source).toBe("live");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/ai/models?provider=groq&refresh=true");

    await api.listAiModels("groq");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/v1/ai/models?provider=groq");
  });

  it("puts AI credentials with api_key and base_url", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ provider: "custom-openai", configured: true }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { api } = await import("../src/api/client");
    await api.putAiCredential("custom-openai", {
      api_key: "sk-test",
      base_url: "https://contoh.invalid/v1"
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/ai/credentials/custom-openai");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PUT");
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      api_key: "sk-test",
      base_url: "https://contoh.invalid/v1"
    });
  });

  it("no longer exposes the removed time-resolution method", async () => {
    const { api } = await import("../src/api/client");

    expect("resolveTime" in api).toBe(false);
  });
});
