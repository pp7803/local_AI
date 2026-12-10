import "server-only";
import { randomUUID } from "node:crypto";
import { ApiError } from "./errors";

export const MAX_REQUEST_BYTES = 64 * 1024;

export function newRequestId(): string {
  return randomUUID();
}

/**
 * `navigation: true` checks only the Host (used by the OAuth callback, which the browser reaches through a
 * cross-site redirect and so carries no usable Origin). The callback is protected by its one-time `state`.
 */
export function assertSameOrigin(
  request: Request,
  lanOrigin: string | undefined = process.env.LOCAL_AI_LAN_ORIGIN,
  options: { navigation?: boolean } = {},
): void {
  const requestUrl = new URL(request.url);
  const host = request.headers.get("host");
  let expectedOrigin = requestUrl.origin;
  if (lanOrigin) {
    const configured = new URL(lanOrigin);
    if (!["http:", "https:"].includes(configured.protocol) || host !== configured.host) {
      throw new ApiError("Host LAN không hợp lệ.", "INVALID_HOST", 403);
    }
    expectedOrigin = configured.origin;
  } else if (host) {
    try {
      const publicUrl = new URL(`${requestUrl.protocol}//${host}`);
      const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
      // Next may normalize the bind hostname in Request.url. Accept only a
      // loopback alias on the same port, never an arbitrary forwarded Host.
      const localAlias = loopback.has(publicUrl.hostname) && loopback.has(requestUrl.hostname) && publicUrl.port === requestUrl.port;
      if (publicUrl.host.toLowerCase() !== requestUrl.host.toLowerCase() && !localAlias) {
        throw new ApiError("Host không khớp với địa chỉ yêu cầu.", "INVALID_HOST", 403);
      }
      if (!loopback.has(publicUrl.hostname)) {
  if (options.navigation) return;
        throw new ApiError("API chỉ hỗ trợ host local trong phiên bản này.", "INVALID_HOST", 403);
      }
      expectedOrigin = publicUrl.origin;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("Host không hợp lệ.", "INVALID_HOST", 403);
    }
  }

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (origin === "null" || new URL(origin).origin !== expectedOrigin) {
        throw new ApiError("Yêu cầu khác origin bị từ chối.", "CROSS_ORIGIN", 403);
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("Origin không hợp lệ.", "CROSS_ORIGIN", 403);
    }
  }

  if (request.headers.get("sec-fetch-site") === "cross-site") {
    throw new ApiError("Yêu cầu khác origin bị từ chối.", "CROSS_ORIGIN", 403);
  }
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new ApiError("Content-Type phải là application/json.", "UNSUPPORTED_MEDIA_TYPE", 415);
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    throw new ApiError("Nội dung yêu cầu vượt quá giới hạn.", "BODY_TOO_LARGE", 413);
  }
  if (!request.body) throw new ApiError("Thiếu nội dung yêu cầu.", "INVALID_REQUEST", 400);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new ApiError("Nội dung yêu cầu vượt quá giới hạn.", "BODY_TOO_LARGE", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  try {
    return JSON.parse(new TextDecoder().decode(concat(chunks, total)));
  } catch {
    throw new ApiError("JSON yêu cầu không hợp lệ.", "INVALID_JSON", 400);
  }
}

function concat(chunks: Uint8Array[], length: number): Uint8Array {
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

export interface AbortScope {
  signal: AbortSignal;
  dispose(): void;
}

export function createAbortScope(parent: AbortSignal, timeoutMs: number): AbortScope {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parent.reason);
  if (parent.aborted) abortFromParent();
  else parent.addEventListener("abort", abortFromParent, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException("Deadline exceeded", "TimeoutError")), timeoutMs);
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent.removeEventListener("abort", abortFromParent);
    },
  };
}

export async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ApiError("Phản hồi dịch vụ vượt quá giới hạn.", "UPSTREAM_TOO_LARGE", 502);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(concat(chunks, total));
}

export async function requestJson(
  url: string,
  init: RequestInit,
  parentSignal: AbortSignal,
  timeoutMs: number,
  maxBytes = 128 * 1024,
): Promise<{ response: Response; data: unknown }> {
  const scope = createAbortScope(parentSignal, timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: scope.signal, redirect: "manual", cache: "no-store" });
    if (response.status >= 300 && response.status < 400) {
      throw new ApiError("Dịch vụ upstream đã chuyển hướng; yêu cầu bị từ chối.", "UPSTREAM_REDIRECT", 502);
    }
    const text = await readLimitedText(response, maxBytes);
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new ApiError("Dịch vụ upstream trả JSON không hợp lệ.", "UPSTREAM_INVALID_RESPONSE", 502);
      }
    }
    return { response, data };
  } catch (error) {
    if (scope.signal.aborted && !parentSignal.aborted) {
      throw new ApiError("Dịch vụ local quá thời hạn phản hồi.", "TIMEOUT", 504);
    }
    throw error;
  } finally {
    scope.dispose();
  }
}