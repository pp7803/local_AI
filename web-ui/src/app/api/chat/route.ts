import "server-only";
import { getServerConfig, endpointUrl } from "@/lib/server/config";
import { acquireConcurrency } from "@/lib/server/concurrency";
import { buildContext } from "@/lib/server/context";
import { ApiError, errorCode, errorResponse, safeErrorMessage } from "@/lib/server/errors";
import { classifyIntent } from "@/lib/server/intent";
import { callReadOnlyTool, launchApp, type ToolResult } from "@/lib/server/mcp-client";
import { getMonitorServer, listMcpServers } from "@/lib/server/mcp-servers";
import { prepareSapExport } from "@/lib/server/sap-export";
import { describeSapExport, parseSapExportIntent, validateSapExportParams } from "@/lib/server/sap-intent";
import { answerDateTime, resolveTimeZone, todayContextLine } from "@/lib/server/daily/datetime";
import { DAILY_QA_VERSION, findDailyExamples } from "@/lib/server/daily/examples";
import { classifyLiveData } from "@/lib/server/daily/live-data";
import { dailyExamplesBlock, LOCAL_AI_PROMPT_VERSION, mcpContextBlock, mcpInstructionBlock } from "@/lib/server/prompt";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody, readLimitedText } from "@/lib/server/request";
import { deterministicResponse, proxyChatStream, type ChatMeta } from "@/lib/server/sse";
import { formatToolResult } from "@/lib/server/tool-presentation";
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function latestUserText(messages: Array<{ role: string; content: string }>): string {
  return messages.findLast((message) => message.role === "user")?.content ?? "";
}

function failedToolResult(name: string, error: unknown): ToolResult {
  return {
    name: name as ToolResult["name"],
    status: "error",
    capturedAt: null,
    data: null,
    error: { code: errorCode(error), message: safeErrorMessage(error) },
  };
}

async function estimateTokens(text: string, signal: AbortSignal): Promise<number | null> {
  const config = getServerConfig();
  try {
    const scope = createAbortScope(signal, 2500);
    try {
      const response = await fetch(endpointUrl(config.llamaBaseUrl, "/tokenize"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: text }),
        signal: scope.signal,
        redirect: "manual",
        cache: "no-store",
      });
      if (!response.ok || (response.status >= 300 && response.status < 400)) return null;
      const body = await readLimitedText(response, 64 * 1024);
      const parsed = JSON.parse(body) as { tokens?: unknown };
      return Array.isArray(parsed.tokens) ? parsed.tokens.length : null;
    } finally {
      scope.dispose();
    }
  } catch {
    return null;
  }
}

async function localDocumentAnswer(query: string, requestId: string, stream: boolean, model: string) {
  let retrieved: Array<{ path: string; startLine: number; endLine: number; hash: string; text: string; score: number }>;
  try {
    const retrieval = await import("@/lib/server/retrieval/docs");
    retrieved = await retrieval.retrieveDocs(query);
  } catch {
    throw new ApiError("Không thể truy vấn kho tài liệu local đã bật.", "DOCS_UNAVAILABLE", 503);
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
    : "Không tìm thấy đoạn tài liệu phù hợp trong kho tài liệu local đã bật; tôi không thể trích dẫn nguồn cho câu hỏi này.";
  const meta: ChatMeta = {
    requestId,
    model,
    promptVersion: LOCAL_AI_PROMPT_VERSION,
    contextDropped: 0,
    tokenEstimate: true,
    decision: "local-docs",
    sources,
  };
  return deterministicResponse(requestId, answer, meta, stream, model);
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  let release: (() => void) | undefined;
  let scope: ReturnType<typeof createAbortScope> | undefined;
  let connectScope: ConnectionScope | undefined;
  try {
    const lanOrigin = process.env.LOCAL_AI_LAN_ORIGIN;
    assertSameOrigin(request, lanOrigin);
    const body = validateChatRequest(await readJsonBody(request));
    const config = getServerConfig();
    const model = config.modelId ?? "unknown";
    const query = latestUserText(body.messages);

    if (body.useDocs) {
      if (lanOrigin || !config.docsEnabled) throw new ApiError("Hỏi đáp tài liệu local chưa được bật.", "DOCS_DISABLED", 403);
      return await localDocumentAnswer(query, requestId, body.stream, model);
    }

    const sapIntent = parseSapExportIntent(query);
    if (sapIntent) {
      const sapMeta: ChatMeta = { requestId, model, promptVersion: LOCAL_AI_PROMPT_VERSION, contextDropped: 0, tokenEstimate: true };
      if (sapIntent.kind === "clarify") {
        return deterministicResponse(requestId, sapIntent.message, { ...sapMeta, decision: "clarify" }, body.stream, model);
      }
      const checked = validateSapExportParams(sapIntent.params);
      if (!checked.ok) {
        return deterministicResponse(requestId, checked.message, { ...sapMeta, decision: "clarify" }, body.stream, model);
      }
      const prepared = prepareSapExport(checked.params);
      return deterministicResponse(requestId, describeSapExport(checked.params), {
        ...sapMeta,
        decision: "sap-export-prepare",
        sapExport: { confirmation: prepared.confirmation, expiresAt: prepared.expiresAt, params: checked.params },
      }, body.stream, model);
    }

    const localDecision = classifyIntent(query);
    const now = new Date();
    const timeZone = resolveTimeZone();
    const clockAnswer = localDecision.kind === "answer" ? answerDateTime(query, now, timeZone) : null;
    const liveData = localDecision.kind === "answer" && !clockAnswer ? classifyLiveData(query) : null;
    const decision = liveData?.kind === "search"
      ? { kind: "tool", name: "search_web", args: { query: liveData.query } } as const
      : liveData?.kind === "clarify" ? liveData : localDecision;
    const baseMeta: ChatMeta = {
      requestId,
      model,
      promptVersion: LOCAL_AI_PROMPT_VERSION,
      contextDropped: 0,
      tokenEstimate: true,
    };
    if (decision.kind === "clarify") {
      return deterministicResponse(requestId, decision.message, { ...baseMeta, decision: "clarify" }, body.stream, model);
    }
    if (decision.kind === "launch-app") {
      let answer: string;
      try { answer = await launchApp(decision.name, request.signal); }
      catch (error) { answer = safeErrorMessage(error); }
      return deterministicResponse(requestId, answer, { ...baseMeta, decision: "launch-app" }, body.stream, model);
    }
    if (decision.kind === "blocked") {
      return deterministicResponse(requestId, decision.message, {
        ...baseMeta,
        decision: "blocked",
        tool: { name: decision.toolName, status: "unsupported", capturedAt: null },
      }, body.stream, model);
    }
    if (decision.kind === "tool" && !getMonitorServer()) {
      return deterministicResponse(
        requestId,
        decision.name === "search_web"
          ? (lanOrigin ? "Máy chủ chưa kết nối MCP nên chưa tra cứu được. Hãy nhờ người quản lý máy chủ kết nối MCP." : "Chưa thể xác nhận thông tin mới nhất vì bạn chưa kết nối MCP. Vào mục **Kết nối MCP**, thêm máy chủ bằng địa chỉ (URL), rồi thử lại.")
          : (lanOrigin ? "Máy chủ chưa kết nối MCP nên chưa đọc được số liệu máy. Hãy nhờ người quản lý máy chủ kết nối MCP." : "Câu này cần đọc dữ liệu thật trên máy qua MCP, nhưng bạn chưa kết nối MCP. Vào mục **Kết nối MCP** ở thanh bên để thêm máy chủ bằng địa chỉ (URL), rồi hỏi lại. Mình sẽ không đoán số liệu máy khi chưa có dữ liệu."),
        { ...baseMeta, decision: "read-tool", tool: { name: decision.name, status: "not_configured", capturedAt: null } },
        body.stream,
        model,
      );
    }
    if (decision.kind === "tool") {
      let result: ToolResult;
      try {
        scope = createAbortScope(request.signal, 15000);
        release = await acquireConcurrency(scope.signal);
        result = await callReadOnlyTool(decision.name, decision.args, scope.signal);
      } catch (error) {
        result = failedToolResult(decision.name, error);
      } finally {
        release?.();
        release = undefined;
        scope?.dispose();
        scope = undefined;
      }
      return deterministicResponse(requestId, formatToolResult(result), {
        ...baseMeta,
        decision: "read-tool",
        tool: {
          name: result.name,
          status: result.status,
          capturedAt: result.capturedAt,
          data: result.data,
          ...(result.error ? { error: result.error } : {}),
        },
      }, body.stream, model);
    }

    if (clockAnswer) {
      return deterministicResponse(requestId, clockAnswer, { ...baseMeta, decision: "answer", daily: { clock: true } }, body.stream, model);
    }

    const examples = process.env.LOCAL_AI_DAILY_EXAMPLES === "false" ? [] : findDailyExamples(query, 2);
    const guided = listMcpServers().filter((server) => server.enabled);
    const instructionBlock = mcpInstructionBlock(guided);
    const contextBlock = mcpContextBlock(guided);
    scope = createAbortScope(request.signal, 120000);
    release = await acquireConcurrency(scope.signal);
    const context = await buildContext(
      body.messages,
      config.contextTokens,
      body.requestedMaxTokens,
      config.maxOutputTokens,
      (text) => estimateTokens(text, scope!.signal),
      {
        required: [todayContextLine(now, timeZone), instructionBlock].filter(Boolean).join("\n"),
        optional: [contextBlock, dailyExamplesBlock(examples)].filter(Boolean).join("\n\n"),
      },
    );
    const meta: ChatMeta = {
      ...baseMeta,
      decision: "answer",
      contextDropped: context.contextDropped,
      tokenEstimate: context.tokenEstimate,
      tokenization: context.tokenization,
      inputTokens: context.inputTokens,
      ...(examples.length > 0 ? {
        daily: {
          version: DAILY_QA_VERSION,
          exampleIds: context.usedOptionalPolicy ? examples.map((example) => example.id) : [],
        },
      } : {}),
    };

    let upstream: Response;
    // Non-streaming responses only send headers after generation finishes, so the
    // short connect deadline would cut off long answers; the 120 s request scope still applies.
    connectScope = createConnectionScope(scope.signal, body.stream ? 15000 : 115000);
    try {
      upstream = await fetch(endpointUrl(config.llamaBaseUrl, "/v1/chat/completions"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: context.messages,
          temperature: body.temperature,
          top_p: body.topP,
          max_tokens: context.maxTokens,
          stream: body.stream,
        }),
        signal: connectScope.signal,
        redirect: "manual",
        cache: "no-store",
      });
    } catch (error) {
      if (connectScope.signal.aborted && !scope.signal.aborted) throw new ApiError("Llama không phản hồi kịp thời.", "LLAMA_TIMEOUT", 504);
      throw error;
    }
    connectScope.clearTimeout();
    if (upstream.status >= 300 && upstream.status < 400) {
      throw new ApiError("Llama chuyển hướng; yêu cầu bị từ chối.", "UPSTREAM_REDIRECT", 502);
    }
    if (!upstream.ok) {
      await readLimitedText(upstream, 16 * 1024).catch(() => "");
      throw new ApiError("Llama từ chối yêu cầu chat.", "LLAMA_ERROR", 502);
    }

    if (!body.stream) {
      const responseText = await readLimitedText(upstream, 512 * 1024);
      let parsed: unknown;
      try {
        parsed = JSON.parse(responseText);
      } catch {
        throw new ApiError("Llama trả JSON hoàn tất không hợp lệ.", "UPSTREAM_INVALID_RESPONSE", 502);
      }
      if (!isRecord(parsed) || !Array.isArray(parsed.choices) || parsed.choices.length === 0 || parsed.choices.length > 8 ||
        parsed.choices.some((choice) => !isRecord(choice) || !isRecord(choice.message) || choice.message.role !== "assistant" ||
          typeof choice.message.content !== "string" || choice.message.content.length > 256 * 1024)) {
        throw new ApiError("Llama trả JSON hoàn tất không hợp lệ.", "UPSTREAM_INVALID_RESPONSE", 502);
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
