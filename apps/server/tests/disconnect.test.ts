import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { withClientDisconnect } from "../src/http/disconnect";

class FakeResponse extends EventEmitter {
  writableEnded = false;
}

describe("withClientDisconnect", () => {
  it("aborts the signal when the client closes mid-flight and removes the listener", async () => {
    const raw = new FakeResponse();

    const pending = withClientDisconnect(raw, async (signal) => {
      const aborted = Promise.withResolvers<void>();
      signal.addEventListener("abort", () => aborted.resolve(), { once: true });
      await aborted.promise;
      return signal;
    });

    raw.emit("close");

    const signal = await pending;
    expect(signal.aborted).toBe(true);
    expect(raw.listenerCount("close")).toBe(0);
  });

  it("does not abort once the response has finished", async () => {
    const raw = new FakeResponse();
    raw.writableEnded = true;

    const aborted = await withClientDisconnect(raw, async (signal) => {
      raw.emit("close");
      return signal.aborted;
    });

    expect(aborted).toBe(false);
    expect(raw.listenerCount("close")).toBe(0);
  });

  it("removes the listener when the work throws", async () => {
    const raw = new FakeResponse();

    await expect(
      withClientDisconnect(raw, async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
    expect(raw.listenerCount("close")).toBe(0);
  });
});
