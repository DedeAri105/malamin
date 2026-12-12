import { describe, expect, it } from "vitest";
import type { AssistantStreamEvent } from "@malamin/core";
import {
  SSE_CONTENT_TYPE,
  SSE_HEADERS,
  createSseEmitter,
  encodeSseComment,
  encodeSseEvent,
  isSseSinkWritable,
  writeSseEvent,
  writeSseRaw,
  type SseSink
} from "../src/http/sse";

function createSink(
  options: { writableEnded?: boolean; destroyed?: boolean; throwOnWrite?: boolean } = {}
): SseSink & { chunks: string[] } {
  const chunks: string[] = [];
  return {
    chunks,
    writableEnded: options.writableEnded,
    destroyed: options.destroyed,
    write(chunk: string) {
      if (options.throwOnWrite) throw new Error("socket closed");
      chunks.push(chunk);
      return true;
    }
  };
}

const sampleEvents: AssistantStreamEvent[] = [
  { event: "activity", data: { stage: "reading_input", label: "Membaca pesan" } },
  { event: "thinking", data: { delta: "mempertimbangkan" } },
  { event: "text", data: { delta: "Halo" } },
  { event: "step", data: { tool: "ask_user", label: "Bertanya", status: "start" } },
  {
    event: "ask_user",
    data: {
      session_id: "ags_1",
      tool_call_id: "call_1",
      questions: [{ id: "q1", prompt: "Jam berapa?", allow_custom: true }]
    }
  },
  { event: "receipt", data: { session_id: "ags_1", receipt_id: "rct_1", status: "applied" } },
  { event: "error", data: { code: "INTERNAL_ERROR", message: "Gagal", retryable: false } },
  { event: "final", data: { status: "completed" } }
];

describe("SSE helper", () => {
  it("serializes one frame as event line, JSON data line, and blank line", () => {
    expect(encodeSseEvent("text", { delta: "Halo\nDunia" })).toBe(
      'event: text\ndata: {"delta":"Halo\\nDunia"}\n\n'
    );
    expect(encodeSseEvent("final", { ok: true })).toBe('event: final\ndata: {"ok":true}\n\n');
  });

  it("keeps comment frames on a single line", () => {
    expect(encodeSseComment("ping\nkeep-alive")).toBe(": ping keep-alive\n\n");
  });

  it("exposes streaming headers that disable buffering", () => {
    expect(SSE_HEADERS["Content-Type"]).toBe(SSE_CONTENT_TYPE);
    expect(SSE_HEADERS["Cache-Control"]).toContain("no-transform");
    expect(SSE_HEADERS["X-Accel-Buffering"]).toBe("no");
  });

  it("writes every contract event name with its payload intact", () => {
    const sink = createSink();
    for (const item of sampleEvents) {
      expect(writeSseRaw(sink, item.event, item.data)).toBe(true);
    }

    const askUserEvent: Extract<AssistantStreamEvent, { event: "ask_user" }> = {
      event: "ask_user",
      data: {
        session_id: "ags_1",
        tool_call_id: "call_typed",
        questions: [{ id: "q1", prompt: "Jam berapa?", allow_custom: true }]
      }
    };
    expect(writeSseEvent(sink, askUserEvent.event, askUserEvent.data)).toBe(true);

    const expectedCount = sampleEvents.length + 1;
    expect(sink.chunks).toHaveLength(expectedCount);
    const parsed = sink.chunks.map((chunk) => {
      const [eventLine, dataLine] = chunk.split("\n");
      return {
        event: eventLine.slice("event: ".length),
        data: JSON.parse(dataLine.slice("data: ".length)) as unknown
      };
    });
    expect(parsed.map((entry) => entry.event)).toEqual([
      ...sampleEvents.map((entry) => entry.event),
      "ask_user"
    ]);
    expect(parsed[4]?.data).toMatchObject({ tool_call_id: "call_1" });
  });

  it("does not write to an ended or destroyed sink", () => {
    const ended = createSink({ writableEnded: true });
    const destroyed = createSink({ destroyed: true });
    expect(isSseSinkWritable(ended)).toBe(false);
    expect(isSseSinkWritable(destroyed)).toBe(false);
    expect(writeSseRaw(ended, "text", { delta: "x" })).toBe(false);
    expect(writeSseRaw(destroyed, "text", { delta: "x" })).toBe(false);
    expect(ended.chunks).toEqual([]);
    expect(destroyed.chunks).toEqual([]);
  });

  it("swallows socket write failures and reports false", () => {
    const sink = createSink({ throwOnWrite: true });
    expect(writeSseRaw(sink, "text", { delta: "x" })).toBe(false);
  });

  it("binds an emitter to one sink", () => {
    const sink = createSink();
    const emitter = createSseEmitter(sink);
    expect(emitter.event("text", { delta: "Halo" })).toBe(true);
    expect(emitter.raw("custom", { value: 1 })).toBe(true);
    expect(emitter.comment("ping")).toBe(true);
    expect(sink.chunks).toEqual([
      'event: text\ndata: {"delta":"Halo"}\n\n',
      'event: custom\ndata: {"value":1}\n\n',
      ": ping\n\n"
    ]);
  });
});
