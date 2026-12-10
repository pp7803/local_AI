import { ApiError } from "./errors";

/** Pure input validation for MCP servers entered by the user. */

const MAX_KEY_LENGTH = 512;
export const MAX_NAME_LENGTH = 60;
export const MAX_INSTRUCTION_LENGTH = 1000;
export const MAX_CONTEXT_LENGTH = 2000;

const PRIVATE_IPV4 = [/^127\./, /^10\./, /^192\.168\./, /^172\.(?:1[6-9]|2\d|3[01])\./, /^169\.254\./];

function isLocalNetworkHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host === "::1" || host.endsWith(".local") ||
    PRIVATE_IPV4.some((pattern) => pattern.test(host)) || /^f[cd][0-9a-f]{2}:/.test(host) || host.startsWith("fe80:");
}

function invalidUrl(message: string): never {
  throw new ApiError(message, "INVALID_MCP_URL", 400);
}

export function normalizeMcpBaseUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 300) {
    invalidUrl("Hãy nhập địa chỉ MCP hợp lệ, ví dụ http://127.0.0.1:3020/mcp.");
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    invalidUrl("Địa chỉ MCP không hợp lệ, ví dụ đúng: http://127.0.0.1:3020/mcp.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") invalidUrl("Địa chỉ MCP phải bắt đầu bằng http:// hoặc https://.");
  if (url.username || url.password) invalidUrl("Không đưa tên đăng nhập hoặc mật khẩu vào địa chỉ; hãy nhập key vào ô Key.");
  if (url.search || url.hash) invalidUrl("Địa chỉ MCP không được chứa ? hoặc #.");
  if (url.protocol === "http:" && !isLocalNetworkHost(url.hostname)) {
    invalidUrl("Máy chủ ngoài mạng nội bộ phải dùng https:// để không lộ key.");
  }
  return url.toString().replace(/\/+$/, "");
}

export function normalizeMcpKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ApiError("Key MCP không hợp lệ.", "INVALID_MCP_KEY", 400);
  const key = value.trim();
  if (!key) return null;
  if (key.length > MAX_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) {
    throw new ApiError("Key MCP quá dài hoặc chứa ký tự không hợp lệ (khoảng trắng, dấu tiếng Việt).", "INVALID_MCP_KEY", 400);
  }
  return key;
}

export function normalizeMcpName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!name || name.length > MAX_NAME_LENGTH || /[\u0000-\u001f]/.test(name)) {
    throw new ApiError(`Tên máy chủ MCP phải có 1-${MAX_NAME_LENGTH} ký tự.`, "INVALID_MCP_NAME", 400);
  }
  return name;
}

/** Free text (Instruction / Context). Control characters other than newline and tab are removed. */
export function normalizeMcpText(value: unknown, label: string, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ApiError(`${label} phải là văn bản.`, "INVALID_MCP_TEXT", 400);
  const text = value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (text.length > max) throw new ApiError(`${label} tối đa ${max} ký tự.`, "INVALID_MCP_TEXT", 400);
  return text;
}

export type McpProtocol = "legacy" | "streamable";
export type McpAuthMode = "none" | "key" | "oauth";

export function normalizeAuthMode(value: unknown): McpAuthMode {
  if (value === "none" || value === "key" || value === "oauth") return value;
  throw new ApiError("Cách xác thực phải là none, key hoặc oauth.", "INVALID_MCP_AUTH", 400);
}

/** Addresses that end in /mcp speak standard MCP (Streamable HTTP); anything else is the legacy system-monitor HTTP API. */
export function detectProtocol(baseUrl: string): McpProtocol {
  return /\/mcp$/i.test(new URL(baseUrl).pathname) ? "streamable" : "legacy";
}
