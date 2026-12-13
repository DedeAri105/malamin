import type { FastifyRequest } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "bun:sqlite";
import { openDatabase } from "../src/db";
import { executeIdempotentAsync } from "../src/http/idempotency";

let db: Database | null = null;

afterEach(() => {
  db?.close();
  db = null;
});

function request(payloadKey: string): FastifyRequest {
  return {
    headers: { "idempotency-key": payloadKey },
    auth: { accountId: "usr_test" }
  } as unknown as FastifyRequest;
}

describe("executeIdempotentAsync", () => {
  it("coalesces concurrent identical requests and replays completed work", async () => {
    db = openDatabase(":memory:");
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work = vi.fn(async () => {
      await gate;
      return { commit: () => ({ statusCode: 201, body: { id: "created-once" } }) };
    });
    const options = {
      method: "POST",
      path: "/v1/test",
      payload: { value: 1 },
      required: true
    };

    const first = executeIdempotentAsync(db, request("idem_concurrent_1"), options, work);
    const second = executeIdempotentAsync(db, request("idem_concurrent_1"), options, work);
    await Promise.resolve();
    release?.();

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(work).toHaveBeenCalledTimes(1);
    expect(firstResult.body).toEqual({ id: "created-once" });
    expect(secondResult.body).toEqual({ id: "created-once" });

    const replay = await executeIdempotentAsync(db, request("idem_concurrent_1"), options, work);
    expect(replay.replayed).toBe(true);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("rejects concurrent reuse of a key with a different payload", async () => {
    db = openDatabase(":memory:");
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work = vi.fn(async () => {
      await gate;
      return { commit: () => ({ statusCode: 201, body: {} }) };
    });

    const first = executeIdempotentAsync(
      db,
      request("idem_conflict_1"),
      { method: "POST", path: "/v1/test", payload: { value: 1 }, required: true },
      work
    );
    const second = executeIdempotentAsync(
      db,
      request("idem_conflict_1"),
      { method: "POST", path: "/v1/test", payload: { value: 2 }, required: true },
      work
    );
    // Attach the rejection handler before yielding so a fast rejection is
    // never reported as an unhandled rejection while `first` is still in flight.
    const secondRejection = expect(second).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT"
    });
    await Promise.resolve();
    release?.();

    await expect(first).resolves.toMatchObject({ statusCode: 201 });
    await secondRejection;
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("rolls back business writes when the prepared commit fails", async () => {
    db = openDatabase(":memory:");
    db.exec("CREATE TABLE writes (id TEXT PRIMARY KEY)");
    const options = {
      method: "POST",
      path: "/v1/test",
      payload: { value: 1 },
      required: true
    };

    await expect(
      executeIdempotentAsync(db, request("idem_atomic_1"), options, async () => ({
        commit: () => {
          db!.prepare("INSERT INTO writes (id) VALUES (?)").run("one");
          throw new Error("commit failed");
        }
      }))
    ).rejects.toMatchObject({ code: "STORAGE_FAILURE" });

    expect(db.query("SELECT COUNT(*) AS count FROM writes").get()).toEqual({ count: 0 });
    expect(db.query("SELECT COUNT(*) AS count FROM idempotency_keys").get()).toEqual({ count: 0 });
  });
});
