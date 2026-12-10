import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildMcpServer, findServerWithTool, getMonitorServer, listMcpServers, removeMcpServer, saveMcpServer, setMcpServersForTests, toPublicMcpServer } from "../src/lib/server/mcp-servers";
import { mcpContextBlock, mcpInstructionBlock } from "../src/lib/server/prompt";
import { fixtureServer } from "./mcp-fixture";

afterEach(() => {
  setMcpServersForTests(null);
  vi.restoreAllMocks();
});

describe("saved MCP servers", () => {
  beforeEach(() => setMcpServersForTests([]));

  it("selects the monitor and tool servers only from enabled entries", () => {
    setMcpServersForTests([
      fixtureServer({ id: "00000000-0000-4000-8000-000000000001", baseUrl: "http://127.0.0.1:3011", enabled: false }),
      fixtureServer({ id: "00000000-0000-4000-8000-000000000002", baseUrl: "http://127.0.0.1:3020/mcp", toolNames: ["sap_xuat_bao_cao"] }),
    ]);
    expect(getMonitorServer()).toBeNull();
    expect(findServerWithTool("sap_xuat_bao_cao")?.id).toBe("00000000-0000-4000-8000-000000000002");
    expect(findServerWithTool("another_tool")).toBeNull();
  });

  it("keeps the saved key when none is typed for the same address, and drops it for another", () => {
    const saved = fixtureServer({ baseUrl: "http://127.0.0.1:3011", apiKey: "old-key", authMode: "key" });
    const same = buildMcpServer({ name: "A", baseUrl: "http://127.0.0.1:3011", authMode: "key" }, saved);
    expect(same.apiKey).toBe("old-key");
    expect(() => buildMcpServer({ name: "A", baseUrl: "http://127.0.0.1:3012", authMode: "key" }, saved)).toThrow(/key/i);
  });

  it("drops OAuth tokens and the tool cache when the address changes", () => {
    const saved = fixtureServer({
      baseUrl: "http://127.0.0.1:3020/mcp", authMode: "oauth", toolNames: ["a"],
      oauth: { tokens: { access_token: "tok", token_type: "Bearer" } },
    });
    const kept = buildMcpServer({ name: "S", baseUrl: "http://127.0.0.1:3020/mcp", authMode: "oauth", instruction: "x" }, saved);
    expect(kept.oauth.tokens?.access_token).toBe("tok");
    expect(kept.toolNames).toEqual(["a"]);
    const moved = buildMcpServer({ name: "S", baseUrl: "http://127.0.0.1:3021/mcp", authMode: "oauth" }, saved);
    expect(moved.oauth).toEqual({});
    expect(moved.toolNames).toEqual([]);
  });

  it("never exposes keys or tokens in the public view", () => {
    const view = toPublicMcpServer(fixtureServer({
      baseUrl: "http://127.0.0.1:3020/mcp", authMode: "oauth",
      oauth: { tokens: { access_token: "TOKEN_VALUE", refresh_token: "REFRESH_VALUE", token_type: "Bearer" }, codeVerifier: "VERIFIER_VALUE" },
    }));
    const text = JSON.stringify(view);
    for (const secret of ["TOKEN_VALUE", "REFRESH_VALUE", "VERIFIER_VALUE"]) expect(text).not.toContain(secret);
    expect(view.oauth).toBe("authorized");
  });

  it("limits the number of servers and trims Instruction and Context", () => {
    for (let index = 0; index < 8; index += 1) {
      saveMcpServer(fixtureServer({ id: `00000000-0000-4000-8000-00000000010${index}`, baseUrl: `http://127.0.0.1:${3100 + index}` }));
    }
    expect(() => saveMcpServer(fixtureServer({ id: "00000000-0000-4000-8000-000000000199", baseUrl: "http://127.0.0.1:3199" }))).toThrow(/Tối đa/);
    expect(() => buildMcpServer({ name: "A", baseUrl: "http://127.0.0.1:3011", authMode: "none", instruction: "x".repeat(1001) })).toThrow(/Instruction/);
    expect(() => buildMcpServer({ name: "A", baseUrl: "http://127.0.0.1:3011", authMode: "none", context: "x".repeat(2001) })).toThrow(/Context/);
    expect(removeMcpServer("00000000-0000-4000-8000-000000000100")).toBe(true);
    expect(listMcpServers()).toHaveLength(7);
  });
});

describe("prompt guidance from MCP servers", () => {
  it("renders Instruction and Context per server, skipping empty ones", () => {
    const guidance = [
      { name: "SAP", instruction: "Chi xuat MB51.\nHoi kho truoc.", context: "Kho 1042 la kho chinh." },
      { name: "Trong", instruction: "", context: "" },
    ];
    expect(mcpInstructionBlock(guidance)).toBe("Hướng dẫn do người dùng đặt cho từng máy chủ MCP:\n- [SAP] Chi xuat MB51. Hoi kho truoc.");
    expect(mcpContextBlock(guidance)).toContain("[SAP]\nKho 1042 la kho chinh.");
    expect(mcpInstructionBlock([{ name: "Trong", instruction: "", context: "" }])).toBe("");
    expect(mcpContextBlock([])).toBe("");
  });

  it("caps the total size so many servers cannot flood the context window", () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ name: `S${index}`, instruction: "i".repeat(900), context: "c".repeat(1900) }));
    expect(mcpInstructionBlock(many).length).toBeLessThan(2300);
    expect(mcpContextBlock(many).length).toBeLessThan(3300);
  });
});

describe("migration from the single saved connection", () => {
  let root: string;
  let previous: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "testai-mcp-"));
    mkdirSync(path.join(root, ".local"), { recursive: true });
    previous = process.cwd();
    process.chdir(root);
    setMcpServersForTests(null);
  });

  afterEach(() => {
    process.chdir(previous);
    rmSync(root, { recursive: true, force: true });
  });

  it("imports the old file once and keeps the key", async () => {
    writeFileSync(path.join(root, ".local", "mcp-connection.json"), JSON.stringify({ baseUrl: "http://127.0.0.1:3011", apiKey: "legacy-key", updatedAt: "2026-11-01T00:00:00Z" }));
    vi.resetModules();
    const store = await import("../src/lib/server/mcp-servers");
    const servers = store.listMcpServers();
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({ name: "System Monitor", baseUrl: "http://127.0.0.1:3011", authMode: "key", apiKey: "legacy-key", protocol: "legacy" });
    expect(existsSync(path.join(root, ".local", "mcp-connection.json"))).toBe(false);
    expect(existsSync(path.join(root, ".local", "mcp-connection.json.migrated"))).toBe(true);
    expect(JSON.parse(readFileSync(path.join(root, ".local", "mcp-servers.json"), "utf8")).servers).toHaveLength(1);
  });

  it("starts empty when nothing was saved, creating no file", async () => {
    vi.resetModules();
    const store = await import("../src/lib/server/mcp-servers");
    expect(store.listMcpServers()).toEqual([]);
    expect(existsSync(path.join(root, ".local", "mcp-servers.json"))).toBe(false);
  });
});
