import "server-only";
import { CHAT_BODY_BYTES, COMPLETION_BYTES, REQUEST_DEADLINE_MS, STREAM_CONNECT_MS, endpointUrl } from "@/lib/server/config";
import { modelHeaders, resolveModel, type ResolvedModel } from "@/lib/server/model-store";
import { acquireConcurrency } from "@/lib/server/concurrency";
import { buildMessages } from "@/lib/server/context";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { completeWithMcp, discoverChatTools } from "@/lib/server/mcp-chat";
import { listMcpServers } from "@/lib/server/mcp-servers";
import { answerDateTime, resolveTimeZone, todayContextLine } from "@/lib/server/daily/datetime";
import { DAILY_QA_VERSION, findDailyExamples } from "@/lib/server/daily/examples";
import { answerLiveData } from "@/lib/server/daily/live-data";
import { dailyExamplesBlock, LOCAL_AI_PROMPT_VERSION, mcpContextBlock, mcpInstructionBlock } from "@/lib/server/prompt";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody, readLimitedText } from "@/lib/server/request";
import { deterministicResponse, proxyChatStream, type ChatMeta } from "@/lib/server/sse";
import { validateChatRequest } from "@/lib/server/validation";

interface ConnectionScope {
  signal: AbortSignal;
  clearTimeout(): void;
  dispose(): void;
}

function createConnectionScope(parent: AbortSignal, timeoutMs: number): ConnectionScope {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parent.reason);
  if (parent.aborted) abortFromParent();
  else parent.addEventListener("abort", abortFromParent, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException("Connection deadline exceeded", "TimeoutError")), timeoutMs);
  return {
    signal: controller.signal,
    clearTimeout: () => clearTimeout(timer),
    dispose() {
      clearTimeout(timer);
      parent.removeEventListener("abort", abortFromParent);
    },
  };
}

/** Short, key-free explanation for the most common reasons a model API refuses a chat request. */
function modelErrorMessage(status: number, model: ResolvedModel): string {
  if (status === 401 || status === 403) return "Endpoint từ chối key. Kiểm tra key của nhà cung cấp trong trang Mô hình.";
  if (status === 404) return `Endpoint không tìm thấy model “${model.model}” hoặc đường dẫn. Kiểm tra tên model và endpoint trong trang Mô hình.`;
  if (status === 413) return "Cuộc trò chuyện dài hơn mức model này nhận được. Hãy mở đoạn chat mới.";
  if (status === 429) return "Nhà cung cấp đang giới hạn tốc độ hoặc hết hạn mức. Thử lại sau.";
  return "Mô hình từ chối yêu cầu chat.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function latestUserText(messages: Array<{ role: string; content: string }>): string {
  return messages.findLast((message) => message.role === "user")?.content ?? "";
}

async function localDocumentAnswer(query: string, requestId: string, stream: boolean, model: string) {
  let retrieved: Array<{ path: string; startLine: number; endLine: number; hash: string; text: string; score: number }>;
  try {
    const retrieval = await import("@/lib/server/retrieval/docs");
    retrieved = await retrieval.retrieveDocs(query);
  } catch {
    throw new ApiError("Không thể truy vấn kho tài liệu local.", "DOCS_UNAVAILABLE", 503);
  }
  const sources = retrieved.slice(0, 4).filter((source) =>
    typeof source.path === "string" && typeof source.text === "string" && Number.isInteger(source.startLine) && Number.isInteger(source.endLine),
  ).map((source) => ({
    path: source.path.slice(0, 240),
    startLine: source.startLine,
    endLine: source.endLine,
    hash: source.hash.slice(0, 128),
    text: source.text.slice(0, 4000),
    score: source.score,
  }));
  const answer = sources.length
    ? sources.map((source, index) => `[${index + 1}] ${source.path}:${source.startLine}-${source.endLine}\n${source.text}`).join("\n\n")
    : "Không tìm thấy đoạn tài liệu phù hợp trong kho tài liệu local; tôi không thể trích dẫn nguồn cho câu hỏi này.";
  const meta: ChatMeta = { requestId, model, promptVersion: LOCAL_AI_PROMPT_VERSION, decision: "local-docs", sources };
  return deterministicResponse(requestId, answer, meta, stream, model);
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  let release: (() => void) | undefined;
  let scope: ReturnType<typeof createAbortScope> | undefined;
  let connectScope: ConnectionScope | undefined;
  try {
    assertSameOrigin(request);
    const body = validateChatRequest(await readJsonBody(request, CHAT_BODY_BYTES));
    const activeModel = resolveModel(body.providerId, body.model);
    const model = activeModel?.model ?? "unknown";
    const query = latestUserText(body.messages);

    if (body.useDocs) return await localDocumentAnswer(query, requestId, body.stream, model);

    const baseMeta: ChatMeta = { requestId, model, promptVersion: LOCAL_AI_PROMPT_VERSION };

    const now = new Date();
    const timeZone = resolveTimeZone();
    const guided = listMcpServers().filter((server) => server.enabled);
    const clockAnswer = guided.length === 0 ? answerDateTime(query, now, timeZone) : null;
    if (clockAnswer) {
      return deterministicResponse(requestId, clockAnswer, { ...baseMeta, decision: "answer", daily: { clock: true } }, body.stream, model);
    }
    // Prices, weather and news change daily and the model has no live data, so say so instead of guessing.
    const liveAnswer = guided.length === 0 ? answerLiveData(query) : null;
    if (liveAnswer) {
      return deterministicResponse(requestId, liveAnswer, { ...baseMeta, decision: "clarify", daily: { liveData: true } }, body.stream, model);
    }

    if (!activeModel) {
      throw new ApiError("Chưa thêm nhà cung cấp. Mở trang Mô hình để nhập OpenAI-compatible endpoint.", "MODEL_NOT_CONFIGURED", 503);
    }

    const examples = findDailyExamples(query, 2);
    scope = createAbortScope(request.signal, REQUEST_DEADLINE_MS);
    release = await acquireConcurrency(scope.signal);
    // The whole conversation is sent; the provider decides how much fits in its context window.
    const tools = await discoverChatTools(guided, scope.signal);
    const messages = buildMessages(body.messages, {
      required: [todayContextLine(now, timeZone), mcpInstructionBlock(guided),
        guided.length && !tools.length ? "Hiện không tải được công cụ MCP từ các kết nối đang bật. Nếu yêu cầu cần công cụ, nói rõ giới hạn và đề nghị kiểm tra kết nối MCP." : "",
      ].filter(Boolean).join("\n"),
      optional: [mcpContextBlock(guided), dailyExamplesBlock(examples)].filter(Boolean).join("\n\n"),
    });
    const meta: ChatMeta = {
      ...baseMeta,
      decision: "answer",
      ...(examples.length > 0 ? { daily: { version: DAILY_QA_VERSION, exampleIds: examples.map((example) => example.id) } } : {}),
    };

    if (tools.length) {
      const signal = scope.signal;
      const answer = await completeWithMcp({ messages, tools, signal, complete: async (history, definitions, toolChoice) => {
        const response = await fetch(endpointUrl(activeModel.apiBase, "/chat/completions"), {
          method: "POST",
          headers: modelHeaders(activeModel),
          body: JSON.stringify({
            model: activeModel.model, messages: history, stream: false,
            temperature: body.temperature, top_p: body.topP,
            ...(body.maxTokens ? { max_tokens: body.maxTokens } : {}),
            tools: definitions, tool_choice: toolChoice,
          }),
          signal, redirect: "manual", cache: "no-store",
        });
        if (response.status >= 300 && response.status < 400) {
          throw new ApiError("Mô hình chuyển hướng; yêu cầu bị từ chối.", "UPSTREAM_REDIRECT", 502);
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new ApiError(modelErrorMessage(response.status, activeModel), "MODEL_ERROR", 502);
        }
        const text = await readLimitedText(response, COMPLETION_BYTES);
        try { return JSON.parse(text); }
        catch { throw new ApiError("Mô hình trả JSON hoàn tất không hợp lệ.", "UPSTREAM_INVALID_RESPONSE", 502); }
      } });
      const actualModel = answer.model || model;
      return deterministicResponse(requestId, answer.content, { ...meta, model: actualModel }, body.stream, actualModel);
    }

    let upstream: Response;
    // Streamed answers must start within STREAM_CONNECT_MS; a non-streamed one only sends headers when it is complete.
    connectScope = createConnectionScope(scope.signal, body.stream ? STREAM_CONNECT_MS : REQUEST_DEADLINE_MS);
    try {
      upstream = await fetch(endpointUrl(activeModel.apiBase, "/chat/completions"), {
        method: "POST",
        headers: modelHeaders(activeModel),
        body: JSON.stringify({
          model: activeModel.model,
          messages,
          temperature: body.temperature,
          top_p: body.topP,
          ...(body.maxTokens ? { max_tokens: body.maxTokens } : {}),
          stream: body.stream,
          ...(body.stream ? { stream_options: { include_usage: true } } : {}),
        }),
        signal: connectScope.signal,
        redirect: "manual",
        cache: "no-store",
      });
    } catch (error) {
      if (connectScope.signal.aborted && !scope.signal.aborted) throw new ApiError("Mô hình không phản hồi kịp thời.", "MODEL_TIMEOUT", 504);
      throw error;
    }
    connectScope.clearTimeout();
    if (upstream.status >= 300 && upstream.status < 400) {
      throw new ApiError("Mô hình chuyển hướng; yêu cầu bị từ chối.", "UPSTREAM_REDIRECT", 502);
    }
    if (!upstream.ok) {
      await readLimitedText(upstream, 16 * 1024).catch(() => "");
      throw new ApiError(modelErrorMessage(upstream.status, activeModel), "MODEL_ERROR", 502);
    }

    if (!body.stream) {
      const responseText = await readLimitedText(upstream, COMPLETION_BYTES);
      let parsed: unknown;
      try {
        parsed = JSON.parse(responseText);
      } catch {
        throw new ApiError("Mô hình trả JSON hoàn tất không hợp lệ.", "UPSTREAM_INVALID_RESPONSE", 502);
      }
      if (!isRecord(parsed) || !Array.isArray(parsed.choices) || parsed.choices.length === 0 || parsed.choices.length > 8 ||
        parsed.choices.some((choice) => !isRecord(choice) || !isRecord(choice.message) || choice.message.role !== "assistant" || typeof choice.message.content !== "string")) {
        throw new ApiError("Mô hình trả JSON hoàn tất không hợp lệ.", "UPSTREAM_INVALID_RESPONSE", 502);
      }
      const completion = parsed;
      const actualModel = typeof completion.model === "string" && completion.model.length <= 256 ? completion.model : model;
      meta.model = actualModel;
      release();
      release = undefined;
      connectScope.dispose();
      connectScope = undefined;
      scope.dispose();
      scope = undefined;
      return Response.json({ ...completion, model: actualModel, meta }, { headers: { "Cache-Control": "no-store" } });
    }

    const requestScope = scope;
    const connectionScope = connectScope;
    const responseScope = {
      signal: requestScope.signal,
      dispose() {
        connectionScope.dispose();
        requestScope.dispose();
      },
    };
    const responseRelease = release;
    const response = proxyChatStream(upstream, meta, requestId, model, responseScope, responseRelease);
    scope = undefined;
    connectScope = undefined;
    release = undefined;
    return response;
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    release?.();
    connectScope?.dispose();
    scope?.dispose();
  }
}
