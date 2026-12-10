import "server-only";
import { ApiError } from "./errors";
import type { ChatMessage } from "./validation";
import { SYSTEM_POLICY } from "./prompt";

export interface PolicyAdditions {
  /** Server-generated facts that are always present (e.g. today's date). */
  required?: string;
  /** Server-curated reference text (MCP context, few-shot examples). */
  optional?: string;
}

/**
 * Messages sent to the model: the server policy, then the whole conversation up to the latest user turn.
 * Nothing is trimmed or counted: how much fits is the provider's concern, so the full history is always sent.
 * System messages from the browser never override or extend the server policy.
 */
export function buildMessages(incoming: ChatMessage[], additions: PolicyAdditions = {}): ChatMessage[] {
  const latestUserIndex = incoming.findLastIndex((message) => message.role === "user");
  if (latestUserIndex < 0) throw new ApiError("Thiếu câu hỏi mới nhất.", "INVALID_MESSAGES", 400);
  const policy = [SYSTEM_POLICY, additions.required?.trim(), additions.optional?.trim()].filter(Boolean).join("\n\n");
  const conversation = incoming.slice(0, latestUserIndex + 1).filter((message) => message.role !== "system");
  return [{ role: "system", content: policy }, ...conversation];
}
