import { describe, expect, it } from "vitest";
import { bearer, idempotencyKey, registerAccount } from "./support";
import { useTestApp } from "./helpers/app";

const setup = useTestApp();

const basePayload = {
  timezone: "Asia/Jakarta",
  sleep_start: "22:30",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "06:00",
  weekly_windows: [{ day: 1, start: "08:00", end: "12:00" }]
};

describe("PUT /v1/availability routine validation", () => {
  it("rejects a weekly window that overlaps sleep with 400 and stores nothing", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const res = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("routine-sleep-overlap"),
        "if-none-match": "*"
      },
      payload: {
        ...basePayload,
        weekly_windows: [{ day: 1, start: "05:30", end: "08:00" }]
      }
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as {
      code: string;
      message: string;
      details: { field: string; issues: Array<Record<string, unknown>> };
    };
    expect(body.code).toBe("INVALID_REQUEST");
    expect(body.message).toContain("05:30–08:00");
    expect(body.message).toContain("menabrak jam tidur (22:30–06:00)");
    expect(body.details.field).toBe("weekly_windows");
    expect(body.details.issues).toHaveLength(1);
    expect(body.details.issues[0]).toMatchObject({
      day: 1,
      slotIndex: 0,
      code: "sleep_overlap"
    });

    const read = await app.inject({
      method: "GET",
      url: "/v1/availability",
      headers: bearer(token)
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toBeNull();
  });

  it("rejects overlapping weekly windows on the same day with 400", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const res = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("routine-slot-overlap"),
        "if-none-match": "*"
      },
      payload: {
        ...basePayload,
        weekly_windows: [
          { day: 2, start: "08:00", end: "13:00" },
          { day: 2, start: "12:00", end: "15:00" }
        ]
      }
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as {
      code: string;
      details: { issues: Array<Record<string, unknown>> };
    };
    expect(body.code).toBe("INVALID_REQUEST");
    expect(body.details.issues).toHaveLength(1);
    expect(body.details.issues[0]).toMatchObject({
      day: 2,
      slotIndex: 1,
      code: "slot_overlap"
    });
  });

  it("accepts windows exactly filling the active interval and touching each other", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("routine-valid"),
        "if-none-match": "*"
      },
      payload: {
        ...basePayload,
        weekly_windows: [
          { day: 1, start: "06:00", end: "12:00" },
          { day: 1, start: "12:00", end: "22:30" }
        ]
      }
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({
      sleep_start: "22:30",
      sleep_end: "06:00",
      weekly_windows: [
        { day: 1, start: "06:00", end: "12:00" },
        { day: 1, start: "12:00", end: "22:30" }
      ],
      version: 1
    });
  });
});
