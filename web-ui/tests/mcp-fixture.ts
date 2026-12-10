import type { McpServer } from "../src/lib/server/mcp-servers";

/** Builds a saved-server record for tests. */
export function fixtureServer(overrides: Partial<McpServer> & { baseUrl: string }): McpServer {
  const stamp = "2026-11-17T00:00:00Z";
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Fixture",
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
