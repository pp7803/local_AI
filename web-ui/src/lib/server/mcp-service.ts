import "server-only";
import { ApiError } from "./errors";
import { listReadOnlyTools } from "./mcp-client";
import { patchMcpServer, requireMcpServer, type McpServer } from "./mcp-servers";
import { inspectStreamable } from "./mcp-streamable";

export interface ProbeResult {
  toolNames: string[];
  serverInstructions: string | null;
}

export const SERVER_ID_PATTERN = /^[0-9a-f-]{36}$/i;

export function parseServerId(value: string): string {
  if (!SERVER_ID_PATTERN.test(value)) throw new ApiError("Mã máy chủ MCP không hợp lệ.", "INVALID_ARGUMENT", 400);
  return value;
}

/** Connects once (never starts a browser sign-in) and reports the tools the server offers. */
export async function probeMcpServer(server: McpServer, signal: AbortSignal): Promise<ProbeResult> {
  if (server.protocol === "legacy") {
    const tools = await listReadOnlyTools(signal, server);
    return { toolNames: tools.map((tool) => tool.name), serverInstructions: null };
  }
  const info = await inspectStreamable(server, { signal });
  return { toolNames: info.tools.map((tool) => tool.name), serverInstructions: info.instructions };
}

/** Re-reads the tool list of a saved server and stores it. OAuth tokens saved meanwhile are kept. */
export async function refreshMcpServer(id: string, signal: AbortSignal): Promise<McpServer> {
  const server = requireMcpServer(id);
  const probe = await probeMcpServer(server, signal);
  return patchMcpServer(id, (current) => ({
    ...current,
    toolNames: probe.toolNames,
    serverInstructions: probe.serverInstructions,
  }));
}
