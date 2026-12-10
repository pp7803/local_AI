import type { McpServer } from "../src/lib/server/mcp-servers";
import { setMcpServersForTests } from "../src/lib/server/mcp-servers";
import { detectProtocol } from "../src/lib/server/mcp-validation";

/** Builds a saved-server record for tests; the protocol follows the address like the real code. */
export function fixtureServer(overrides: Partial<McpServer> & { baseUrl: string }): McpServer {
  const stamp = "2026-11-17T00:00:00Z";
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Fixture",
    protocol: detectProtocol(overrides.baseUrl),
    authMode: "none",
    apiKey: null,
    enabled: true,
    instruction: "",
    context: "",
    toolNames: [],
    serverInstructions: null,
    oauth: {},
    createdAt: stamp,
    updatedAt: stamp,
    ...overrides,
  };
}

/** Pins a single system-monitor style server in memory (no disk). Pass `null` to leave nothing connected. */
export function connectMonitor(baseUrl: string | null, apiKey: string | null = "fixture-secret-token"): void {
  setMcpServersForTests(baseUrl === null ? [] : [fixtureServer({ baseUrl, apiKey, authMode: apiKey ? "key" : "none" })]);
}
