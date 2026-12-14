import { beforeEach, describe, expect, it, vi } from "vitest";
import { completeWithMcp, discoverChatTools } from "../src/lib/server/mcp-chat";
import { callStreamableTool, inspectStreamable } from "../src/lib/server/mcp-streamable";
import { fixtureServer } from "./mcp-fixture";

vi.mock("../src/lib/server/mcp-streamable", () => ({ callStreamableTool: vi.fn(), inspectStreamable: vi.fn() }));

const server = fixtureServer({ baseUrl: "http://127.0.0.1:3020/mcp" });
const signal = new AbortController().signal;
const schema = { type: "object", properties: { filter: { type: "string" } }, required: ["filter"] };
const reply = (message: object) => ({ choices: [{ message: { role: "assistant", ...message } }] });
const call = (name: string, args = '{"filter":"0042"}', id = "call_1") => ({
  id, type: "function", function: { name, arguments: args },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(inspectStreamable).mockResolvedValue({ tools: [{ name: "export_records", description: "Export records", inputSchema: schema }], instructions: "Use the filter from the request.", serverName: null });
  vi.mocked(callStreamableTool).mockResolvedValue({ text: "ready", isError: false });
});

describe("model-selected MCP tools", () => {
  it("discovers only enabled connectors and assigns unique provider-safe names", async () => {
    const second = fixtureServer({ ...server, id: "second" });
    const tools = await discoverChatTools([server, { ...server, enabled: false }, second], signal);
    expect(inspectStreamable).toHaveBeenCalledTimes(2);
    expect(tools[0].definition.function.parameters).toEqual(schema);
    expect(tools[0].definition.function.name).not.toBe(tools[1].definition.function.name);
  });

  it("uses the model's choice and exact arguments, then returns the tool result to the model", async () => {
    const tools = await discoverChatTools([server], signal);
    const complete = vi.fn()
      .mockResolvedValueOnce(reply({ tool_calls: [call(tools[0].definition.function.name)] }))
      .mockImplementationOnce(async (history) => {
        expect(history.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_1", content: JSON.stringify({ text: "ready", isError: false }) });
        return reply({ content: "Xong." });
      });
    const answer = await completeWithMcp({ tools, signal, complete, messages: [{ role: "user", content: "Lấy giúp tôi bảng này" }] });
    expect(answer.content).toBe("Xong.");
    expect(callStreamableTool).toHaveBeenCalledExactlyOnceWith(server, "export_records", { filter: "0042" }, signal, 70_000);
  });

  it("does not call anything when the model asks a follow-up or names an unavailable tool", async () => {
    const tools = await discoverChatTools([server], signal);
    const complete = vi.fn().mockResolvedValueOnce(reply({ tool_calls: [call("unknown")] })).mockResolvedValueOnce(reply({ content: "Bạn muốn lọc theo gì?" }));
    const answer = await completeWithMcp({ tools, signal, complete, messages: [{ role: "user", content: "xuất kho mb51" }] });
    expect(answer.content).toContain("lọc");
    expect(callStreamableTool).not.toHaveBeenCalled();
  });

  it("does not execute identical non-idempotent requests twice", async () => {
    const tools = await discoverChatTools([server], signal);
    const name = tools[0].definition.function.name;
    const complete = vi.fn().mockResolvedValueOnce(reply({ tool_calls: [call(name)] }))
      .mockResolvedValueOnce(reply({ tool_calls: [call(name, '{ "filter": "0042" }', "call_2")] }))
      .mockResolvedValueOnce(reply({ content: "Xong." }));
    await completeWithMcp({ tools, signal, complete, messages: [{ role: "user", content: "Xuất báo cáo" }] });
    expect(callStreamableTool).toHaveBeenCalledTimes(1);
  });
});