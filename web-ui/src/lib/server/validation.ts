import "server-only";
import { ApiError } from "./errors";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  temperature: number;
  topP: number;
  /** `null` = let the provider decide how long the answer may be. */
  maxTokens: number | null;
  stream: boolean;
  useDocs: boolean;
  /** Provider and model picked in the chat box; unknown values fall back to the first provider. */
  providerId: string | null;
  model: string | null;
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ApiError("Tham số số học không hợp lệ.", "INVALID_ARGUMENT", 400);
  }
  return Math.min(max, Math.max(min, value));
}

function optionalString(value: unknown, name: string, max: number): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > max) throw new ApiError(`${name} không hợp lệ.`, "INVALID_ARGUMENT", 400);
  return value;
}

export function validateChatRequest(value: unknown): ChatRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("Nội dung yêu cầu không hợp lệ.", "INVALID_REQUEST", 400);
  }
  const body = value as Record<string, unknown>;
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new ApiError("Thiếu danh sách tin nhắn.", "INVALID_MESSAGES", 400);
  }
  const messages = body.messages.map((item): ChatMessage => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ApiError("Một message không hợp lệ.", "INVALID_MESSAGES", 400);
    }
    const message = item as Record<string, unknown>;
    const role = message.role;
    const content = message.content;
    if ((role !== "system" && role !== "user" && role !== "assistant") || typeof content !== "string") {
      throw new ApiError("Role hoặc nội dung message không hợp lệ.", "INVALID_MESSAGES", 400);
    }
    return { role: role as ChatMessage["role"], content };
  });
  if (!messages.some((message) => message.role === "user")) {
    throw new ApiError("Thiếu câu hỏi của người dùng.", "INVALID_MESSAGES", 400);
  }
  if (body.stream !== undefined && typeof body.stream !== "boolean") {
    throw new ApiError("stream phải là boolean.", "INVALID_ARGUMENT", 400);
  }
  if (body.useDocs !== undefined && typeof body.useDocs !== "boolean") {
    throw new ApiError("useDocs phải là boolean.", "INVALID_ARGUMENT", 400);
  }
  return {
    messages,
    temperature: boundedNumber(body.temperature, 0.4, 0, 2),
    topP: boundedNumber(body.top_p, 0.9, 0, 1),
    maxTokens: body.max_tokens === undefined || body.max_tokens === null ? null : Math.floor(boundedNumber(body.max_tokens, 1, 1, 1_000_000)),
    stream: body.stream !== false,
    useDocs: body.useDocs === true,
    providerId: optionalString(body.providerId, "providerId", 64),
    model: optionalString(body.model, "model", 160),
  };
}
