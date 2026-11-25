import { afterEach, describe, expect, it } from "vitest";
import {
  bearer,
  createTestApp,
  idempotencyKey,
  registerAccount,
  TEST_PIN,
  type TestApp
} from "./test-support";

let context: TestApp | null = null;

async function setup(): Promise<TestApp> {
  context = await createTestApp();
  return context;
}

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

type AuditRow = {
  request_id: string;
  action: string;
  path: string;
  details: string;
  error_code: string | null;
};

function auditRows(app: TestApp["app"]): AuditRow[] {
  return app.db.query("SELECT * FROM audit_events").all() as AuditRow[];
}

describe("audit redaction", () => {
  it("never stores PINs, tokens, authorization headers, or payload notes", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app, { display_name: "Aman" });

    await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("area") },
      payload: { type: "personal", display_name: "Pribadi" }
    });

    const draft = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("draft"),
        "x-request-id": "req_audit_123456"
      },
      payload: { title: "Rahasia", notes: "nilai-rahasia-payload" }
    });
    expect(draft.statusCode).toBe(201);
    expect(draft.headers["x-request-id"]).toBe("req_audit_123456");

    const failedLogin = await app.inject({
      method: "POST",
      url: "/v1/auth/sessions",
      payload: { display_name: "Aman", pin: "999999" }
    });
    expect(failedLogin.statusCode).toBe(401);
    expect(failedLogin.body).not.toContain("999999");

    const invalidToken = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: { authorization: "Bearer token-yang-tidak-valid" }
    });
    expect(invalidToken.statusCode).toBe(401);

    const serialized = JSON.stringify(auditRows(app));
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain("nilai-rahasia-payload");
    expect(serialized).not.toContain("Bearer");
    expect(serialized).not.toContain("token-yang-tidak-valid");
    expect(serialized).not.toMatch(/"pin"\s*:/);
    expect(serialized).not.toMatch(/"authorization"\s*:/);

    const columns = (
      app.db.query("PRAGMA table_info(audit_events)").all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(columns).not.toContain("pin");
    expect(columns).not.toContain("pin_hash");
    expect(columns).not.toContain("token");
    expect(columns).not.toContain("authorization");

    const rows = auditRows(app);
    expect(rows.every((row) => row.request_id.length > 0)).toBe(true);
    const draftAudit = rows.find((row) => row.action === "task_draft.create");
    expect(draftAudit?.request_id).toBe("req_audit_123456");
  });

  it("records resource paths without query strings", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const response = await app.inject({
      method: "POST",
      url: "/v1/task-drafts?debug=1",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("query") },
      payload: { title: "Tanpa Query" }
    });
    expect(response.statusCode).toBe(201);

    const draftAudit = auditRows(app).find((row) => row.action === "task_draft.create");
    expect(draftAudit?.path).toBe("/v1/task-drafts");
  });
});

describe("session revocation", () => {
  it("revokes the current session and keeps other device sessions valid", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app, { display_name: "Dua" });

    const pair = await app.inject({
      method: "POST",
      url: "/v1/devices/pair",
      payload: { device_name: "Tablet", display_name: "Dua", pin: TEST_PIN }
    });
    expect(pair.statusCode).toBe(201);
    const secondToken = pair.json().token;

    const revoke = await app.inject({
      method: "DELETE",
      url: "/v1/auth/sessions/current",
      headers: bearer(token)
    });
    expect(revoke.statusCode).toBe(204);

    const first = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(token)
    });
    expect(first.statusCode).toBe(401);
    expect(first.json().code).toBe("SESSION_EXPIRED");

    const second = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(secondToken)
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().active_session.device_name).toBe("Tablet");
  });
});
