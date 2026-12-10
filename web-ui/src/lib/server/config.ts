import "server-only";

/** Fixed limits. The Web UI does not cap the context window or the answer length: the provider's own limits apply. */
export const MAX_CONCURRENCY = 8;
/** Largest chat request body accepted from the browser (the whole conversation is sent every turn). */
export const CHAT_BODY_BYTES = 32 * 1024 * 1024;
/** Largest non-streaming completion read back from a provider. */
export const COMPLETION_BYTES = 64 * 1024 * 1024;
/** Whole-request deadline, time to first byte for streamed answers, and silence allowed inside a stream. */
export const REQUEST_DEADLINE_MS = 15 * 60_000;
export const STREAM_CONNECT_MS = 2 * 60_000;
export const STREAM_IDLE_MS = 2 * 60_000;

export function endpointUrl(base: string, path: string): string {
  return new URL(path.replace(/^\/+/, ""), `${base.replace(/\/+$/, "")}/`).toString();
}
