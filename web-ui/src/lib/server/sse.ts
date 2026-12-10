import "server-only";
import { ApiError, errorCode, safeErrorMessage } from "./errors";
import { STREAM_IDLE_MS } from "./config";
import type { AbortScope } from "./request";

export interface ChatMeta {
  requestId: string;
  model?: string;
  promptVersion?: string;
  sources?: unknown[];
  decision?: string;
  sapExport?: { confirmation: string; expiresAt: string; params: object };
  daily?: { clock?: boolean; liveData?: boolean; version?: string; exampleIds?: string[] };
}

const encoder = new TextEncoder();

function dataEvent(value: unknown): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(value)}\n\n`);
}

export function deterministicResponse(
  requestId: string,
  content: string,
  meta: ChatMeta,
  stream: boolean,
  model: string,
): Response {
  const id = `chatcmpl-${requestId}`;
  if (!stream) {
    return Response.json({
      id,
      object: "chat.completion",
      model,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      meta,
    }, { headers: { "Cache-Control": "no-store" } });
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`event: meta\ndata: ${JSON.stringify({ meta })}\n\n`));
      controller.enqueue(dataEvent({ id, object: "chat.completion.chunk", model, choices: [{ index: 0, delta: { content }, finish_reason: null }] }));
      controller.enqueue(dataEvent({ id, object: "chat.completion.chunk", model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, { headers: sseHeaders() });
}

export function sseHeaders(): HeadersInit {
  return { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" };
}

export function proxyChatStream(
  upstream: Response,
  meta: ChatMeta,
  requestId: string,
  model: string,
  scope: AbortScope,
  release: () => void,
): Response {
  if (!upstream.body) {
    scope.dispose();
    release();
    throw new ApiError("Mô hình không trả về nội dung stream.", "UPSTREAM_EMPTY_STREAM", 502);
  }
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  let sawFinish = false;
  let clientCancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`event: meta\ndata: ${JSON.stringify({ meta })}\n\n`));
      void (async () => {
        try {
          while (true) {
            const { done, value } = await readWithTimeout(reader, STREAM_IDLE_MS);
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split(/\r?\n\r?\n/);
            buffer = frames.pop() || "";
            for (const frame of frames) {
              if (!frame.trim()) continue;
              if (isUpstreamErrorFrame(frame)) {
                controller.enqueue(encoder.encode(`${frame.replace(/\r?\n/g, "\n")}\n\n`));
                controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: { code: "UPSTREAM_ERROR", message: "Mô hình báo lỗi trong luồng trả lời." }, requestId })}\n\n`));
                controller.enqueue(encoder.encode("data: [DONE]\n\n"));
                finished = true;
                break;
              }
              const isDone = frame.split(/\r?\n/).some((line) => line.trim() === "data: [DONE]");
              if (hasFinishReason(frame)) sawFinish = true;
              controller.enqueue(encoder.encode(`${frame.replace(/\r?\n/g, "\n")}\n\n`));
              if (isDone) finished = true;
            }
            if (finished) break;
          }
          buffer += decoder.decode();
          if (buffer.trim() && isUpstreamErrorFrame(buffer)) {
            controller.enqueue(encoder.encode(`${buffer.replace(/\r?\n/g, "\n")}\n\n`));
            controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: { code: "UPSTREAM_ERROR", message: "Mô hình báo lỗi trong luồng trả lời." }, requestId })}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            finished = true;
          }
          if (buffer.trim() && !finished) {
            const isDone = buffer.split(/\r?\n/).some((line) => line.trim() === "data: [DONE]");
            if (hasFinishReason(buffer)) sawFinish = true;
            controller.enqueue(encoder.encode(`${buffer.replace(/\r?\n/g, "\n")}\n\n`));
            if (isDone) finished = true;
          }
          // Many OpenAI-compatible gateways close the stream right after the finish_reason chunk without "data: [DONE]".
          if (!finished && sawFinish) {
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            finished = true;
          }
          if (!finished) {
            controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: { code: "UPSTREAM_INCOMPLETE", message: "Luồng model kết thúc trước tín hiệu hoàn tất." }, requestId })}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          }
          controller.close();
        } catch (error) {
          if (!clientCancelled) {
            const deadlineExceeded = scope.signal.reason instanceof DOMException && scope.signal.reason.name === "TimeoutError";
            controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: { code: deadlineExceeded ? "TIMEOUT" : errorCode(error), message: deadlineExceeded ? "Yêu cầu chat vượt quá thời hạn." : safeErrorMessage(error) }, requestId })}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          }
          try { controller.close(); } catch { /* stream already cancelled */ }
        } finally {
          try { await reader.cancel(); } catch { /* upstream already closed */ }
          scope.dispose();
          release();
        }
      })();
    },
    async cancel(reason) {
      clientCancelled = true;
      try { await reader.cancel(reason); } finally {
        scope.dispose();
        release();
      }
    },
  });
  return new Response(stream, { headers: sseHeaders() });
}

async function readWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ApiError("Luồng model không gửi dữ liệu kịp thời.", "STREAM_TIMEOUT", 504)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** True when a chunk carries a non-null finish_reason, i.e. the model has finished its answer. */
function hasFinishReason(frame: string): boolean {
  return /"finish_reason"\s*:\s*"[a-z_]+"/i.test(frame);
}

function isUpstreamErrorFrame(frame: string): boolean {
  if (/^event:\s*error\s*$/m.test(frame)) return true;
  for (const line of frame.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      const parsed = JSON.parse(data) as { error?: unknown };
      if (parsed.error !== undefined) return true;
    } catch {
      return false;
    }
  }
  return false;
}