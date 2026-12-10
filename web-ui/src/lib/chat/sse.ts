export interface ChatMeta {
  requestId?: string;
  model?: string;
  promptVersion?: string;
  contextDropped?: number;
  tokenEstimate?: boolean;
  tokenization?: string;
  inputTokens?: number;
  decision?: string;
  sapExport?: { confirmation: string; expiresAt: string; params: object };
  tool?: {
    name?: string;
    status?: string;
    capturedAt?: string | null;
    data?: unknown;
    error?: unknown;
  };
  sources?: unknown[];
}

export interface ChatUsage {
  completion_tokens?: number;
  prompt_tokens?: number;
  total_tokens?: number;
}

export type SseEvent =
  | { type: "delta"; content: string }
  | { type: "meta"; meta: ChatMeta }
  | { type: "usage"; usage: ChatUsage }
  | { type: "finish"; reason: string }
  | { type: "error"; error: { code?: string; message: string } }
  | { type: "done" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFrame(frame: string): SseEvent[] {
  let eventName = "message";
  const dataLines: string[] = [];
  for (const line of frame.split(/\r\n|\r|\n/)) {
    if (!line || line.startsWith(":")) continue;
    const separator = line.indexOf(":");
    const field = separator < 0 ? line : line.slice(0, separator);
    const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
    if (field === "event") eventName = value;
    if (field === "data") dataLines.push(value);
  }

  if (dataLines.length === 0) return [];
  const data = dataLines.join("\n");
  if (data.trim() === "[DONE]") return [{ type: "done" }];

  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return [];
  }
  if (!isRecord(parsed)) return [];

  if (eventName === "error" || parsed.error !== undefined) {
    const error = isRecord(parsed.error) ? parsed.error : parsed;
    return [{
      type: "error",
      error: {
        code: typeof error.code === "string" ? error.code : undefined,
        message: typeof error.message === "string" ? error.message : "The chat stream reported an error.",
      },
    }];
  }

  if (eventName === "meta" || isRecord(parsed.meta)) {
    const meta = isRecord(parsed.meta) ? parsed.meta as ChatMeta : parsed as ChatMeta;
    return [{ type: "meta", meta }];
  }

  const events: SseEvent[] = [];
  if (isRecord(parsed.usage)) {
    const usage = parsed.usage;
    events.push({
      type: "usage",
      usage: {
        completion_tokens: typeof usage.completion_tokens === "number" ? usage.completion_tokens : undefined,
        prompt_tokens: typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : undefined,
        total_tokens: typeof usage.total_tokens === "number" ? usage.total_tokens : undefined,
      },
    });
  }

  const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
  const choice = isRecord(choices[0]) ? choices[0] : null;
  if (choice && isRecord(choice.delta) && typeof choice.delta.content === "string" && choice.delta.content) {
    events.push({ type: "delta", content: choice.delta.content });
  }
  if (choice && typeof choice.finish_reason === "string") {
    events.push({ type: "finish", reason: choice.finish_reason });
  }
  return events;
}

export function createSseParser() {
  let buffer = "";

  function drain(final: boolean): SseEvent[] {
    const events: SseEvent[] = [];
    const delimiter = /(?:\r\n|\r|\n)(?:\r\n|\r|\n)/g;
    let start = 0;
    let match: RegExpExecArray | null;
    while ((match = delimiter.exec(buffer)) !== null) {
      events.push(...parseFrame(buffer.slice(start, match.index)));
      start = delimiter.lastIndex;
    }
    buffer = buffer.slice(start);
    if (final && buffer.trim()) {
      events.push(...parseFrame(buffer));
      buffer = "";
    }
    return events;
  }

  return {
    push(text: string): SseEvent[] {
      buffer += text;
      return drain(false);
    },
    finish(): SseEvent[] {
      return drain(true);
    },
  };
}
