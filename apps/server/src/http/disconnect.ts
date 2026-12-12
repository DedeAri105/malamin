/**
 * The slice of a Node response the disconnect helper needs. Fastify's raw reply
 * satisfies it, and tests can pass a plain event emitter.
 */
export type DisconnectSource = {
  readonly writableEnded: boolean;
  on(event: "close", listener: () => void): unknown;
  off(event: "close", listener: () => void): unknown;
};

/**
 * Runs `work` with a signal that aborts when the client disconnects before the
 * response finishes. Fastify's IncomingMessage has no `signal` property, so the
 * response's "close" event is the reliable source. The listener is always
 * removed afterwards.
 */
export async function withClientDisconnect<T>(
  source: DisconnectSource,
  work: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const onClose = () => {
    if (!source.writableEnded) controller.abort();
  };
  source.on("close", onClose);
  try {
    return await work(controller.signal);
  } finally {
    source.off("close", onClose);
  }
}
