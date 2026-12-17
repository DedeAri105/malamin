import type { AssistantStreamEvent } from "@malamin/core";

/**
 * Content type MalamIn uses for every server-sent event response.
 * The charset is explicit so Indonesian text is never mis-decoded.
 */
export const SSE_CONTENT_TYPE = "text/event-stream; charset=utf-8";

/**
 * Headers for an SSE response. `X-Accel-Buffering` disables proxy buffering so
 * deltas reach the client as they are produced, and `no-transform` keeps
 * intermediaries from compressing the stream.
 */
export const SSE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Content-Type": SSE_CONTENT_TYPE,
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no"
});

/** Event names allowed by the shared assistant stream contract. */
export type SseEventName = AssistantStreamEvent["event"];

/** Payload type for one contract event, e.g. `SseEventData<"ask_user">`. */
export type SseEventData<E extends SseEventName> = Extract<
  AssistantStreamEvent,
  { event: E }
>["data"];

/**
 * Minimal writable surface shared by `ServerResponse`, `reply.raw`, and test
 * doubles. Only the fields the SSE helpers actually read are required.
 */
export interface SseSink {
  write(chunk: string): unknown;
  writableEnded?: boolean;
  destroyed?: boolean;
}

/** True when the sink can still accept bytes. */
export function isSseSinkWritable(sink: SseSink): boolean {
  return sink.writableEnded !== true && sink.destroyed !== true;
}

/** Serializes one SSE frame: `event:` line, one `data:` JSON line, blank line. */
export function encodeSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Serializes an SSE comment frame, useful for keep-alive pings. */
export function encodeSseComment(comment: string): string {
  return `: ${comment.replace(/[\r\n]+/g, " ")}\n\n`;
}

/** Interval for SSE keep-alive comments while a slow AI stream is active. */
export const SSE_HEARTBEAT_INTERVAL_MS = 12_000;

/** Comment frame written on each heartbeat tick. */
export const SSE_HEARTBEAT_FRAME = encodeSseComment("keepalive");

/**
 * Starts SSE keep-alive comments on a fixed interval. Returns an idempotent
 * cleanup function; callers must invoke it in `finally` and on socket close so
 * no timer survives a completed or aborted stream.
 */
export function startSseHeartbeat(
  sink: SseSink,
  intervalMs: number = SSE_HEARTBEAT_INTERVAL_MS
): () => void {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return () => {};
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
  };
  const timer = setInterval(() => {
    if (stopped || !isSseSinkWritable(sink)) {
      stop();
      return;
    }
    try {
      sink.write(SSE_HEARTBEAT_FRAME);
    } catch {
      stop();
    }
  }, intervalMs);
  const maybeTimer = timer as unknown as { unref?: () => void };
  if (typeof maybeTimer.unref === "function") maybeTimer.unref();
  return stop;
}

/**
 * Writes one raw event frame. Returns false when the sink is closed or the
 * write failed; callers can use that to stop producing further events.
 */
export function writeSseRaw(sink: SseSink, event: string, data: unknown): boolean {
  if (!isSseSinkWritable(sink)) return false;
  try {
    sink.write(encodeSseEvent(event, data));
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes one contract-typed event frame. The generic keeps call sites honest:
 * an `ask_user` event must carry the `ask_user` payload from `@malamin/core`.
 */
export function writeSseEvent<E extends SseEventName>(
  sink: SseSink,
  event: E,
  data: SseEventData<E>
): boolean {
  return writeSseRaw(sink, event, data);
}

export interface SseEmitter {
  /** Writes a contract event, e.g. `emit.event("text", { delta: "Halo" })`. */
  event<E extends SseEventName>(event: E, data: SseEventData<E>): boolean;
  /** Writes an arbitrary event name for future extensions. */
  raw(event: string, data: unknown): boolean;
  /** Writes a keep-alive comment frame. */
  comment(text: string): boolean;
}

/** Binds the SSE helpers to one response sink (no per-call arguments). */
export function createSseEmitter(sink: SseSink): SseEmitter {
  return {
    event: (event, data) => writeSseEvent(sink, event, data),
    raw: (event, data) => writeSseRaw(sink, event, data),
    comment: (text) => {
      if (!isSseSinkWritable(sink)) return false;
      try {
        sink.write(encodeSseComment(text));
        return true;
      } catch {
        return false;
      }
    }
  };
}
