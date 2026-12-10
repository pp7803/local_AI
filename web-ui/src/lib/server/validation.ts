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
  requestedMaxTokens: number;
  stream: boolean;
  useDocs: boolean;
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ApiError("Tham số số học không hợp lệ.", "INVALID_ARGUMENT", 400);
  }
  return Math.min(max, Math.max(min, value));
}

export function validateChatRequest(value: unknown): ChatRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("Nội dung yêu cầu không hợp lệ.", "INVALID_REQUEST", 400);
  }
  const body = value as Record<string, unknown>;
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 40) {
    throw new ApiError("messages phải có từ 1 đến 40 lượt.", "INVALID_MESSAGES", 400);
  }
  let systemChars = 0;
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
    const maxLength = role === "system" ? 2000 : 8000;
    if (content.length > maxLength) {
      throw new ApiError("Một message vượt quá giới hạn ký tự.", "MESSAGE_TOO_LARGE", 413);
    }
    if (role === "system") systemChars += content.length;
    return { role: role as ChatMessage["role"], content };
  });
  if (systemChars > 3000) throw new ApiError("Tùy chỉnh phong cách quá dài.", "STYLE_TOO_LARGE", 413);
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
    requestedMaxTokens: boundedNumber(body.max_tokens, 768, 1, 8192),
    stream: body.stream !== false,
    useDocs: body.useDocs === true,
  };
}