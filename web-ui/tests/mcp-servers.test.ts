import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildMcpServer, findServerWithTool, listMcpServers, removeMcpServer, saveMcpServer, setMcpServersForTests, toPublicMcpServer } from "../src/lib/server/mcp-servers";
import { mcpContextBlock, mcpInstructionBlock } from "../src/lib/server/prompt";
import { fixtureServer } from "./mcp-fixture";

afterEach(() => {
  setMcpServersForTests(null);
  vi.restoreAllMocks();
});

describe("saved MCP servers", () => {
  beforeEach(() => setMcpServersForTests([]));

  it("finds a tool only on an enabled server that offers it", () => {
    setMcpServersForTests([
      fixtureServer({ id: "00000000-0000-4000-8000-000000000001", baseUrl: "http://127.0.0.1:3011/mcp", enabled: false, toolNames: ["sap_xuat_bao_cao"] }),
      fixtureServer({ id: "00000000-0000-4000-8000-000000000002", baseUrl: "http://127.0.0.1:3020/mcp", toolNames: ["sap_xuat_bao_cao"] }),
    ]);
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

describe("saved MCP servers on disk", () => {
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

  it("starts empty when nothing was saved, creating no file", async () => {
    vi.resetModules();
    const store = await import("../src/lib/server/mcp-servers");
    expect(store.listMcpServers()).toEqual([]);
    expect(existsSync(path.join(root, ".local", "mcp-servers.json"))).toBe(false);
  });

  it("saves to .local/mcp-servers.json and reads it back", async () => {
    vi.resetModules();
    const store = await import("../src/lib/server/mcp-servers");
    store.saveMcpServer(store.buildMcpServer({ name: "SAP", baseUrl: "http://127.0.0.1:3020/mcp", authMode: "none" }));
    const saved = JSON.parse(readFileSync(path.join(root, ".local", "mcp-servers.json"), "utf8"));
    expect(saved.servers).toHaveLength(1);
    expect(saved.servers[0]).toMatchObject({ name: "SAP", baseUrl: "http://127.0.0.1:3020/mcp" });
    expect(store.listMcpServers()).toHaveLength(1);
  });
});
