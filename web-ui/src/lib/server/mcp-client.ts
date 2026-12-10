import "server-only";
import { endpointUrl } from "./config";
import { ApiError } from "./errors";
import { requireMonitorServer } from "./mcp-servers";
import { requestJson } from "./request";
import type { ReadToolName } from "./intent";

/** Address and key of a legacy (system-monitor) MCP server. */
export interface McpEndpoint {
  baseUrl: string;
  apiKey: string | null;
}

type ToolDefinition = { description: string; inputSchema: Record<string, unknown> };

const definitions: Record<ReadToolName, ToolDefinition> = {
  get_system_stats: { description: "Đọc thông số hệ thống hiện có.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  get_top_processes: {
    description: "Đọc danh sách tiến trình theo CPU hoặc bộ nhớ.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 20, default: 5 }, sort_by: { type: "string", enum: ["cpu", "memory"], default: "cpu" } }, additionalProperties: false },
  },
  check_port_status: {
    description: "Đọc trạng thái một cổng local.",
    inputSchema: { type: "object", properties: { port: { type: "integer", minimum: 1, maximum: 65535 } }, required: ["port"], additionalProperties: false },
  },
  get_network_info: { description: "Đọc thông tin mạng hiện tại.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  search_files: {
    description: "Tìm metadata tệp trong Downloads, Desktop hoặc Documents.",
    inputSchema: { type: "object", properties: { folder: { type: "string", enum: ["Downloads", "Desktop", "Documents"], default: "Downloads" }, query: { type: "string", maxLength: 128, default: "" }, limit: { type: "integer", minimum: 1, maximum: 50, default: 10 } }, additionalProperties: false },
  },
  search_web: {
    description: "Tìm kết quả qua SearXNG cục bộ. Từ khóa sẽ được chuyển tới Google.",
    inputSchema: { type: "object", properties: { query: { type: "string", minLength: 1, maxLength: 300, pattern: "\\S" }, limit: { type: "integer", minimum: 1, maximum: 5, default: 5 } }, required: ["query"], additionalProperties: false },
  },
  get_system_snapshot: { description: "Đọc snapshot hệ thống có dấu thời gian và tùy chọn metadata tiến trình.", inputSchema: { type: "object", properties: { includeProcesses: { type: "boolean", default: false }, processLimit: { type: "integer", minimum: 1, maximum: 20, default: 5 } }, additionalProperties: false } },
  get_local_service_health: { description: "Kiểm tra health các dịch vụ MCP, llama và Web UI local.", inputSchema: { type: "object", properties: { services: { type: "array", items: { type: "string", enum: ["mcp", "llama", "web_ui"] }, minItems: 1, maxItems: 3, default: ["mcp", "llama", "web_ui"] } }, additionalProperties: false } },
  get_metric_history: { description: "Đọc chuỗi metric trong tối đa 24 giờ.", inputSchema: { type: "object", properties: { metric: { type: "string", enum: ["cpu.percent", "memory.percent", "disk.freePercent"] }, from: { type: "string", format: "date-time" }, to: { type: "string", format: "date-time" }, limit: { type: "integer", minimum: 1, maximum: 300, default: 100 } }, required: ["metric"], additionalProperties: false } },
  run_diagnostic_report: { description: "Tạo báo cáo chỉ đọc gồm quan sát, bằng chứng, khuyến nghị và giới hạn.", inputSchema: { type: "object", properties: { profile: { type: "string", enum: ["slow_pc", "local_ai"] }, includeProcesses: { type: "boolean", default: false } }, required: ["profile"], additionalProperties: false } },
};

export const READ_ONLY_TOOL_NAMES = Object.keys(definitions) as ReadToolName[];

export async function launchApp(name: string, signal: AbortSignal): Promise<string> {
  const connection = requireMonitorServer();
  if (signal.aborted) throw signal.reason;
  await assertMcpService(signal, connection);
  if (signal.aborted) throw signal.reason;
  const { response, data } = await requestJson(endpointUrl(connection.baseUrl, "/call"), {
    method: "POST", headers: authHeaders(connection.apiKey),
    body: JSON.stringify({ name: "launch_installed_app", arguments: { name } }),
  }, signal, 10000, 16384);
  const body = data as { status?: string; data?: { message?: string }; error?: { message?: string } };
  if (!response.ok || body?.status !== "success") return body?.error?.message ?? "MCP chưa hỗ trợ mở ứng dụng. Hãy khởi động lại MCP bằng bản mới.";
  return typeof body.data?.message === "string" ? body.data.message : "MCP chưa xác nhận được việc khởi chạy.";
}

export interface ToolResult {
  name: ReadToolName;
  status: "success" | "partial" | "error";
  capturedAt: string | null;
  data: unknown;
  warnings?: string[];
  error?: { code: string; message: string };
}

export function validateToolArguments(name: string, value: unknown): asserts value is Record<string, unknown> {
  if (!Object.hasOwn(definitions, name)) throw new ApiError("Công cụ không được cho phép.", "FORBIDDEN", 403);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("arguments phải là object.", "INVALID_ARGUMENT", 400);
  }
  validateSchema(definitions[name as ReadToolName].inputSchema, value);
}

function invalidArguments(): never {
  throw new ApiError("arguments không khớp schema công cụ.", "INVALID_ARGUMENT", 400);
}

function validateSchema(schema: Record<string, unknown>, value: unknown): void {
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) invalidArguments();
    const object = value as Record<string, unknown>;
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    const required = Array.isArray(schema.required) ? schema.required : [];
    if (required.some((key) => typeof key !== "string" || !Object.hasOwn(object, key))) invalidArguments();
    if (schema.additionalProperties === false && Object.keys(object).some((key) => !Object.hasOwn(properties, key))) invalidArguments();
    for (const [key, item] of Object.entries(object)) {
      const property = properties[key];
      if (property) validateSchema(property, item);
    }
    return;
  }
  if (schema.type === "array") {
    if (!Array.isArray(value) || typeof schema.minItems === "number" && value.length < schema.minItems || typeof schema.maxItems === "number" && value.length > schema.maxItems) invalidArguments();
    const itemSchema = schema.items as Record<string, unknown>;
    value.forEach((item) => validateSchema(itemSchema, item));
    return;
  }
  if (schema.enum && (!Array.isArray(schema.enum) || !schema.enum.includes(value))) invalidArguments();
  if (schema.type === "string") {
    if (typeof value !== "string" || typeof schema.maxLength === "number" && value.length > schema.maxLength) invalidArguments();
    if (typeof schema.minLength === "number" && value.length < schema.minLength) invalidArguments();
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value)) invalidArguments();
    if (schema.format === "date-time" && (!Number.isFinite(Date.parse(value)) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value))) invalidArguments();
    return;
  }
  if (schema.type === "boolean" && typeof value !== "boolean") invalidArguments();
  if (schema.type === "integer" && (typeof value !== "number" || !Number.isInteger(value))) invalidArguments();
  if (typeof schema.minimum === "number" && typeof value === "number" && value < schema.minimum) invalidArguments();
  if (typeof schema.maximum === "number" && typeof value === "number" && value > schema.maximum) invalidArguments();
}

export function authHeaders(token: string | null, caller = "web-ui-local-readonly"): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "x-caller": caller };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

const AUTH_FAILED_MESSAGE = "MCP từ chối key. Kiểm tra lại key của máy chủ này trong trang Kết nối MCP.";

function parseTools(data: unknown): Array<{ name: ReadToolName; description: string; inputSchema: Record<string, unknown> }> {
  const tools = data && typeof data === "object" ? (data as { tools?: unknown }).tools : null;
  if (!Array.isArray(tools)) throw new ApiError("MCP trả danh sách công cụ không hợp lệ.", "UPSTREAM_INVALID_RESPONSE", 502);
  const names = new Set(tools.map((tool) => tool && typeof tool === "object" ? (tool as { name?: unknown }).name : null));
  return READ_ONLY_TOOL_NAMES.filter((name) => names.has(name)).map((name) => ({ name, ...definitions[name] }));
}

export async function assertMcpService(signal: AbortSignal, connection: McpEndpoint = requireMonitorServer()): Promise<{ version: string | null }> {
  let health: Awaited<ReturnType<typeof requestJson>>;
  try {
    health = await requestJson(endpointUrl(connection.baseUrl, "/health"), { method: "GET" }, signal, 2500, 16 * 1024);
  } catch (error) {
    if (error instanceof ApiError && error.code === "UPSTREAM_INVALID_RESPONSE") {
      throw new ApiError("Địa chỉ này không phải máy chủ system-monitor-mcp.", "MCP_ENDPOINT_MISMATCH", 502);
    }
    if (error instanceof ApiError) throw error;
    throw new ApiError("Không kết nối được tới địa chỉ MCP. Kiểm tra MCP đã chạy và địa chỉ/cổng đúng.", "MCP_UNAVAILABLE", 503);
  }
  const { response, data } = health;
  if (!response.ok) throw new ApiError("MCP health endpoint không phản hồi.", "MCP_UNAVAILABLE", 503);
  if (!data || typeof data !== "object" || (data as { name?: unknown }).name !== "system-monitor-mcp" || (data as { status?: unknown }).status !== "ok") {
    throw new ApiError("Địa chỉ này không phải máy chủ system-monitor-mcp (cổng mặc định 3011).", "MCP_ENDPOINT_MISMATCH", 502);
  }
  const version = (data as { version?: unknown }).version;
  return { version: typeof version === "string" ? version.slice(0, 32) : null };
}

export async function listReadOnlyTools(signal: AbortSignal, connection: McpEndpoint = requireMonitorServer()) {
  await assertMcpService(signal, connection);
  let upstream: Awaited<ReturnType<typeof requestJson>>;
  try {
    upstream = await requestJson(endpointUrl(connection.baseUrl, "/tools"), { method: "GET", headers: authHeaders(connection.apiKey) }, signal, 5000, 64 * 1024);
  } catch (error) {
    if (error instanceof ApiError && error.code === "UPSTREAM_INVALID_RESPONSE") {
      throw new ApiError("MCP /tools trả phản hồi không hợp lệ; địa chỉ có thể không phải MCP.", "MCP_ENDPOINT_MISMATCH", 502);
    }
    throw error;
  }
  if (upstream.response.status === 401 || upstream.response.status === 403) throw new ApiError(AUTH_FAILED_MESSAGE, "MCP_AUTH_FAILED", 502);
  if (upstream.response.status === 404) throw new ApiError("Địa chỉ MCP không cung cấp /tools; kiểm tra lại địa chỉ.", "MCP_ENDPOINT_MISMATCH", 502);
  if (!upstream.response.ok) throw new ApiError("MCP không thể liệt kê công cụ.", "MCP_UNAVAILABLE", 503);
  try {
    return parseTools(upstream.data);
  } catch {
    throw new ApiError("MCP /tools trả danh sách không hợp lệ; endpoint có thể không phải MCP.", "MCP_ENDPOINT_MISMATCH", 502);
  }
}

export async function callReadOnlyTool(name: string, value: unknown, signal: AbortSignal): Promise<ToolResult> {
  validateToolArguments(name, value);
  const connection = requireMonitorServer();
  await assertMcpService(signal, connection);
  const { response, data } = await requestJson(
    endpointUrl(connection.baseUrl, "/call"),
    {
      method: "POST",
      headers: authHeaders(connection.apiKey),
      body: JSON.stringify({ name, arguments: value }),
    },
    signal,
    8000,
    128 * 1024,
  );
  const envelope = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const upstreamError = envelope.error && typeof envelope.error === "object" ? envelope.error as Record<string, unknown> : {};
  if ((response.status === 401 || response.status === 403) && envelope.tool === "http") throw new ApiError(AUTH_FAILED_MESSAGE, "MCP_AUTH_FAILED", 502);
  if (envelope.schemaVersion !== "1" || !["success", "partial", "error"].includes(String(envelope.status))) {
    throw new ApiError("MCP trả envelope không tương thích schema v1.", "MCP_ENDPOINT_MISMATCH", 502);
  }
  const capturedAt = typeof envelope.capturedAt === "string" ? envelope.capturedAt : null;
  if (envelope.status === "error" || !response.ok) {
    return {
      name: name as ReadToolName,
      status: "error",
      capturedAt,
      data: envelope.data ?? null,
      error: {
        code: typeof upstreamError.code === "string" ? upstreamError.code.slice(0, 64) : "MCP_TOOL_ERROR",
        message: typeof upstreamError.message === "string" ? upstreamError.message.slice(0, 240) : "MCP trả về trạng thái lỗi; không thể xác nhận dữ liệu.",
      },
    };
  }
  if (envelope.data === undefined || envelope.data === null) {
    return {
      name: name as ReadToolName,
      status: "error",
      capturedAt,
      data: null,
      error: { code: "MCP_EMPTY_RESULT", message: "MCP không trả dữ liệu cho truy vấn này." },
    };
  }
  return {
    name: name as ReadToolName,
    status: envelope.status as "success" | "partial",
    capturedAt,
    data: envelope.data,
    warnings: Array.isArray(envelope.warnings) ? envelope.warnings.filter((warning): warning is string => typeof warning === "string").slice(0, 20) : [],
  };
}