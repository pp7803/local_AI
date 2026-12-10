import "server-only";
import { ApiError } from "./errors";
import type { ChatMessage } from "./validation";
import { SYSTEM_POLICY } from "./prompt";

export interface ContextPlan {
  messages: ChatMessage[];
  contextDropped: number;
  inputTokens: number;
  maxTokens: number;
  tokenEstimate: boolean;
  tokenization: "llama-tokenize" | "character-estimate";
}

function roughTokenCount(messages: ChatMessage[]): number {
  const text = JSON.stringify(messages);
  return Math.ceil(Array.from(text).length / 2);
}

function completePairs(messages: ChatMessage[], latestUserIndex: number): ChatMessage[][] {
  const pairs: ChatMessage[][] = [];
  for (let index = latestUserIndex - 1; index > 0; index -= 1) {
    if (messages[index].role === "assistant" && messages[index - 1]?.role === "user") {
      pairs.unshift([messages[index - 1], messages[index]]);
      index -= 1;
    }
  }
  return pairs;
}

function compose(policy: string, pairs: ChatMessage[][], latest: ChatMessage): ChatMessage[] {
  return [{ role: "system", content: policy }, ...pairs.flat(), latest];
}

export interface PolicyAdditions {
  /** Server-generated facts that must always be present (e.g. today's date). */
  required?: string;
  /** Server-curated reference examples; dropped first when they would cost history. */
  optional?: string;
}

export async function buildContext(
  incoming: ChatMessage[],
  contextTokens: number,
  requestedMaxTokens: number,
  configuredMaxOutput: number,
  tokenize: (text: string) => Promise<number | null>,
  additions: PolicyAdditions = {},
): Promise<ContextPlan & { usedOptionalPolicy: boolean }> {
  // Legacy client system messages never override or extend server policy;
  // only server-generated additions are appended here.
  const basePolicy = [SYSTEM_POLICY, additions.required?.trim()].filter(Boolean).join("\n");
  const optional = additions.optional?.trim();
  if (!optional) {
    return { ...await planContext(incoming, contextTokens, requestedMaxTokens, configuredMaxOutput, tokenize, basePolicy), usedOptionalPolicy: false };
  }
  const fullPolicy = `${basePolicy}\n\n${optional}`;
  let full: ContextPlan | null = null;
  try {
    full = await planContext(incoming, contextTokens, requestedMaxTokens, configuredMaxOutput, tokenize, fullPolicy);
    if (full.contextDropped === 0) return { ...full, usedOptionalPolicy: true };
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "CONTEXT_TOO_LONG") throw error;
  }
  const base = await planContext(incoming, contextTokens, requestedMaxTokens, configuredMaxOutput, tokenize, basePolicy);
  if (full && full.contextDropped <= base.contextDropped) return { ...full, usedOptionalPolicy: true };
  return { ...base, usedOptionalPolicy: false };
}

async function planContext(
  incoming: ChatMessage[],
  contextTokens: number,
  requestedMaxTokens: number,
  configuredMaxOutput: number,
  tokenize: (text: string) => Promise<number | null>,
  policy: string,
): Promise<ContextPlan> {
  const latestUserIndex = incoming.findLastIndex((message) => message.role === "user");
  if (latestUserIndex < 0) throw new ApiError("Thiếu câu hỏi mới nhất.", "INVALID_MESSAGES", 400);
  const latest = incoming[latestUserIndex];
  const pairs = completePairs(incoming, latestUserIndex);
  const maxTokens = Math.max(1, Math.min(Math.floor(requestedMaxTokens), configuredMaxOutput));
  const inputBudget = contextTokens - maxTokens - 256;
  if (inputBudget < 1) throw new ApiError("Ngân sách context cấu hình quá nhỏ cho lượt chat.", "CONTEXT_CONFIGURATION", 500);

  const selected = [...pairs];
  let messages = compose(policy, selected, latest);
  let inputTokens = roughTokenCount(messages);
  while (selected.length > 0 && inputTokens > inputBudget) {
    selected.shift();
    messages = compose(policy, selected, latest);
    inputTokens = roughTokenCount(messages);
  }
  if (inputTokens > inputBudget) {
    throw new ApiError("Câu hỏi mới nhất vượt quá giới hạn context; hãy rút ngắn hoặc chia nhỏ.", "CONTEXT_TOO_LONG", 413);
  }

  let tokenization: ContextPlan["tokenization"] = "character-estimate";
  const exactCount = await tokenize(JSON.stringify(messages));
  if (exactCount !== null) {
    tokenization = "llama-tokenize";
    inputTokens = exactCount;
    while (selected.length > 0 && inputTokens > inputBudget) {
      selected.shift();
      messages = compose(policy, selected, latest);
      const revisedCount = await tokenize(JSON.stringify(messages));
      if (revisedCount === null) {
        tokenization = "character-estimate";
        inputTokens = roughTokenCount(messages);
        break;
      }
      inputTokens = revisedCount;
    }
    if (inputTokens > inputBudget) {
      throw new ApiError("Câu hỏi mới nhất vượt quá giới hạn context; hãy rút ngắn hoặc chia nhỏ.", "CONTEXT_TOO_LONG", 413);
    }
  }

  const availableOutput = contextTokens - inputTokens - 256;
  const finalMaxTokens = Math.min(maxTokens, availableOutput);
  if (finalMaxTokens < 1) throw new ApiError("Không còn ngân sách cho câu trả lời; hãy rút ngắn câu hỏi.", "CONTEXT_TOO_LONG", 413);
  const keptMessages = messages.filter((message) => message.role !== "system" || message.content !== policy).length;
  const originalCount = incoming.slice(0, latestUserIndex + 1).filter((message) => message.role !== "system").length;
  return {
    messages,
    contextDropped: Math.max(0, originalCount - keptMessages),
    inputTokens,
    maxTokens: finalMaxTokens,
    // Tokenizing serialized messages does not apply the model chat template.
    // The reserved margin covers overhead, but this is still an estimate.
    tokenEstimate: true,
    tokenization,
  };
}