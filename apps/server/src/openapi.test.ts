import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./test-support";

let context: TestApp | null = null;

async function setup(): Promise<TestApp> {
  context = await createTestApp();
  return context;
}

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

const REQUIRED_PATHS = [
  "/v1/auth/register",
  "/v1/auth/sessions",
  "/v1/auth/sessions/current",
  "/v1/bootstrap",
  "/v1/onboarding/complete",
  "/v1/onboarding/restart",
  "/v1/tags",
  "/v1/task-drafts",
  "/v1/task-drafts/{id}",
  "/v1/task-drafts/{id}/stage",
  "/v1/tasks",
  "/v1/tasks/{id}",
  "/v1/tasks/{id}/archive",
  "/v1/tasks/{id}/complete",
  "/v1/availability",
  "/v1/commitments",
  "/v1/commitments/{id}",
  "/v1/commitments/{id}/cancel",
  "/v1/time-resolutions",
  "/v1/devices",
  "/v1/devices/pair",
  "/v1/devices/{deviceSessionId}",
  "/v1/preparation-proposals",
  "/v1/preparation-steps/{stepId}",
  "/v1/plans/drafts",
  "/v1/plans/drafts/{draftId}",
  "/v1/plans/drafts/{draftId}/decision",
  "/v1/plans/drafts/{draftId}/apply",
  "/v1/replans",
  "/v1/plan-revisions",
  "/v1/plan-revisions/{revisionId}",
  "/v1/reminders",
  "/v1/reminders/{reminderId}/snooze",
  "/v1/reminders/{reminderId}/dismiss",
  "/v1/ai/status",
  "/v1/ai/providers",
  "/v1/ai/models",
  "/v1/ai/test-connection",
  "/v1/ai/credentials/{provider}",
  "/v1/ai/selection",
  "/v1/captures",
  "/v1/captures/{draftId}/undo",
  "/v1/agent/capture-sessions",
  "/v1/agent/capture-sessions/{sessionId}/answers",
  "/v1/agent/capture-sessions/{sessionId}/confirm",
  "/v1/assistant/sessions",
  "/v1/assistant/sessions/{sessionId}",
  "/v1/assistant/sessions/{sessionId}/export",
  "/v1/assistant/sessions/{sessionId}/messages",
  "/v1/assistant/proposals/{proposalId}/approve",
  "/v1/assistant/proposals/{proposalId}/undo",
  "/v1/assistant/proposals/{proposalId}/reject",
  "/v1/assistant/proposals/{proposalId}/revise"
];

describe("OpenAPI document", () => {
  it("serves an OpenAPI 3.1 document from the shared Zod schemas", async () => {
    const { app } = await setup();

    const response = await app.inject({ method: "GET", url: "/openapi.json" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");

    const document = response.json();
    expect(document.openapi).toBe("3.1.0");
    expect(document.info.title).toBe("MalamIn API");
    expect(document.components.securitySchemes.bearerAuth).toEqual({
      type: "http",
      scheme: "bearer"
    });

    for (const path of REQUIRED_PATHS) {
      expect(document.paths[path], `missing path ${path}`).toBeDefined();
    }

    const operationIds = Object.values(document.paths).flatMap((pathItem) =>
      Object.values(pathItem as Record<string, { operationId?: string }>).map(
        (operation) => operation.operationId
      )
    );
    expect(operationIds.every((operationId) => typeof operationId === "string")).toBe(true);
    expect(new Set(operationIds).size).toBe(operationIds.length);

    for (const schema of [
      "ErrorEnvelope",
      "Account",
      "SessionResponse",
      "TagSummary",
      "TagsListResponse",
      "TaskDraft",
      "Task",
      "UpdateTaskRequest",
      "Availability",
      "Commitment",
      "TimeResolutionRequest",
      "TimeResolution",
      "Bootstrap",
      "DeviceSession",
      "PreparationStep",
      "PreparationProposal",
      "PlanSession",
      "PlanDraft",
      "Approval",
      "PlanRevision",
      "Reminder",
      "AssistantSessionSummary",
      "AssistantSessionDetail",
      "AssistantMessage",
      "AssistantProposal",
      "AssistantScheduleDiff",
      "SendAssistantMessageResponse",
      "ApproveAssistantProposalResponse",
      "RejectAssistantProposalResponse",
      "ReviseAssistantProposalResponse",
      "AssistantSessionExport"
    ]) {
      expect(document.components.schemas[schema], `missing schema ${schema}`).toBeDefined();
    }

    expect(document.paths["/v1/areas"]).toBeUndefined();
    expect(document.components.schemas.Area).toBeUndefined();

    const serialized = JSON.stringify(document);
    expect(serialized).not.toContain('"area_id"');
    expect(serialized).not.toContain("pin_hash");
    expect(serialized).not.toContain("token_hash");
    expect(serialized).not.toContain("Authorization");
  });

  it("documents the quiet hours and device foundation", async () => {
    const { app } = await setup();
    const document = (await app.inject({ method: "GET", url: "/openapi.json" })).json();

    const saveAvailability = document.components.schemas.SaveAvailabilityRequest;
    expect(JSON.stringify(saveAvailability)).toContain("quiet_hours_start");
    expect(JSON.stringify(saveAvailability)).toContain("quiet_hours_end");

    expect(document.paths["/v1/devices/pair"].post).toBeDefined();
    expect(document.paths["/v1/devices/{deviceSessionId}"].delete).toBeDefined();
  });
});
