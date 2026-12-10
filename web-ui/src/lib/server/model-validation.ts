import { ApiError } from "./errors";
import { isLocalNetworkHost } from "./mcp-validation";

/** Pure input validation for AI providers entered by the user. A provider is one OpenAI-compatible endpoint plus its models. */

export const MAX_PROVIDERS = 32;
export const MAX_MODELS_PER_PROVIDER = 100;
export const MAX_PROVIDER_NAME_LENGTH = 60;

const MAX_KEY_LENGTH = 512;

function invalid(message: string, code: string): never {
  throw new ApiError(message, code, 400);
}

export function normalizeProviderName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!name || name.length > MAX_PROVIDER_NAME_LENGTH || /[\u0000-\u001f]/.test(name)) {
    return invalid(`Tên nhà cung cấp phải có 1-${MAX_PROVIDER_NAME_LENGTH} ký tự.`, "INVALID_PROVIDER_NAME");
  }
  return name;
}

/**
 * Accepts the OpenAI-compatible endpoint the user pastes (with or without a trailing `/chat/completions`).
 * Plain http is allowed only for this machine or the local network; anything else must use https so keys are not exposed.
 */
export function normalizeEndpoint(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 300) {
    return invalid("Hãy nhập OpenAI-compatible endpoint, ví dụ https://api.openai.com/v1 hoặc http://127.0.0.1:11434/v1.", "INVALID_ENDPOINT");
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return invalid("Endpoint không hợp lệ, ví dụ đúng: https://api.openai.com/v1", "INVALID_ENDPOINT");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return invalid("Endpoint phải bắt đầu bằng http:// hoặc https://.", "INVALID_ENDPOINT");
  if (url.username || url.password) return invalid("Không đưa tên đăng nhập hoặc mật khẩu vào endpoint; hãy nhập key vào ô Key.", "INVALID_ENDPOINT");
  if (url.search || url.hash) return invalid("Endpoint không được chứa ? hoặc #.", "INVALID_ENDPOINT");
  if (url.protocol === "http:" && !isLocalNetworkHost(url.hostname)) {
    return invalid("Endpoint ngoài mạng nội bộ phải dùng https:// để không lộ key.", "INVALID_ENDPOINT");
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
  return `${url.origin}${path}`;
}

export function normalizeApiKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return invalid("Key API không hợp lệ.", "INVALID_API_KEY");
  const key = value.trim();
  if (!key) return null;
  if (key.length > MAX_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) {
    return invalid("Key API quá dài hoặc chứa ký tự không hợp lệ (khoảng trắng, dấu tiếng Việt).", "INVALID_API_KEY");
  }
  return key;
}

/** Model id as the API expects it, e.g. `qwen2.5:0.5b`, `gpt-4o-mini`, `cx/gpt-6.2-sol`, `hf.co/user/repo:Q4_K_M`. */
export function normalizeModelId(value: unknown): string {
  const id = typeof value === "string" ? value.trim() : "";
  if (!id || id.length > 160 || !/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(id)) {
    return invalid("Tên model không hợp lệ. Nhập đúng như API yêu cầu, ví dụ gpt-4o-mini hoặc qwen2.5:0.5b.", "INVALID_MODEL_ID");
  }
  return id;
}

/** A non-empty, de-duplicated list of model ids. */
export function normalizeModelList(value: unknown): string[] {
  if (!Array.isArray(value)) return invalid("Hãy thêm ít nhất một model.", "INVALID_MODEL_ID");
  const ids: string[] = [];
  for (const item of value) {
    const id = normalizeModelId(item);
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length === 0) return invalid("Hãy thêm ít nhất một model.", "INVALID_MODEL_ID");
  if (ids.length > MAX_MODELS_PER_PROVIDER) {
    return invalid(`Mỗi nhà cung cấp tối đa ${MAX_MODELS_PER_PROVIDER} model.`, "TOO_MANY_MODELS");
  }
  return ids;
}

/**
 * Base used for `/chat/completions` and `/models`. An endpoint with no path (for example a bare Ollama address)
 * gets `/v1`; any explicit path such as `/v1`, `/openai/v1` or `/v1beta/openai` is used exactly as typed.
 */
export function apiBaseUrl(endpoint: string): string {
  const url = new URL(endpoint);
  const path = url.pathname.replace(/\/+$/, "");
  return path ? `${url.origin}${path}` : `${url.origin}/v1`;
}

export function isLocalEndpoint(endpoint: string): boolean {
  try {
    return isLocalNetworkHost(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

/** Pulls model ids out of an OpenAI-style `/models` body (`data[].id`) or a native one (`models[].id|name`). */
export function parseModelIds(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const record = body as { data?: unknown; models?: unknown };
  const list = Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : [];
  const ids: string[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const entry = item as { id?: unknown; name?: unknown; model?: unknown };
    const id = [entry.id, entry.model, entry.name].find((candidate): candidate is string => typeof candidate === "string" && candidate.trim() !== "");
    if (id) ids.push(id.trim().slice(0, 200));
    if (ids.length >= 500) break;
  }
  return ids;
}

/** `qwen2.5:0.5b` also matches `qwen2.5:0.5b:latest`-style listings and a bare name matches its `:latest` tag. */
export function hasModel(ids: string[], model: string): boolean {
  const strip = (value: string) => value.replace(/^models\//, "");
  const wanted = strip(model);
  return ids.some((id) => {
    const candidate = strip(id);
    return candidate === wanted || candidate === `${wanted}:latest` || wanted === `${candidate}:latest`;
  });
}
