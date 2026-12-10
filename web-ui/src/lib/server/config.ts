import "server-only";

// MCP is not configured here: the user adds each server by URL in the Web UI
// (see mcp-servers.ts). Nothing is linked automatically.
export interface ServerConfig {
  llamaBaseUrl: string;
  contextTokens: number;
  maxOutputTokens: number;
  maxConcurrency: number;
  modelId: string | null;
  docsEnabled: boolean;
}

function boundedInteger(value: string | undefined, fallback: number, min: number, max: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function baseUrl(value: string | undefined, fallback: string): string {
  const parsed = new URL(value || fallback);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Invalid server endpoint configuration");
  }
  return parsed.toString().replace(/\/+$/, "");
}

export function getServerConfig(): ServerConfig {
  return {
    llamaBaseUrl: baseUrl(process.env.LLAMA_BASE_URL, "http://127.0.0.1:3002"),
    contextTokens: boundedInteger(process.env.LLAMA_CONTEXT_SIZE, 4096, 512, 131072),
    maxOutputTokens: boundedInteger(process.env.LLAMA_MAX_OUTPUT_TOKENS, 768, 32, 8192),
    maxConcurrency: boundedInteger(process.env.LOCAL_AI_MAX_CONCURRENCY, 2, 1, 8),
    modelId: process.env.LLAMA_MODEL_ID?.trim() || null,
    docsEnabled: process.env.LOCAL_DOCS_ENABLED === "true",
  };
}

export function endpointUrl(base: string, path: string): string {
  return new URL(path.replace(/^\/+/, ""), `${base.replace(/\/+$/, "")}/`).toString();
}