import "server-only";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { ApiError } from "./errors";
import {
  MAX_CONTEXT_LENGTH,
  MAX_INSTRUCTION_LENGTH,
  detectProtocol,
  normalizeAuthMode,
  normalizeMcpBaseUrl,
  normalizeMcpKey,
  normalizeMcpName,
  normalizeMcpText,
  type McpAuthMode,
  type McpProtocol,
} from "./mcp-validation";

/**
 * MCP servers entered manually by the user in the Web UI. Stored only on this machine
 * (`.local/mcp-servers.json`, git-ignored, mode 0600). Keys and OAuth tokens never go to the browser.
 * Nothing is linked automatically: with no entries, no MCP is contacted.
 */
export interface McpOAuthState {
  clientInformation?: OAuthClientInformationMixed;
  /** Redirect URL the client was registered with; a different origin forces re-registration. */
  redirectUrl?: string;
  tokens?: OAuthTokens;
  codeVerifier?: string;
  discoveryState?: OAuthDiscoveryState;
  pending?: { state: string; expiresAt: number };
}

export interface McpServer {
  id: string;
  name: string;
  baseUrl: string;
  protocol: McpProtocol;
  authMode: McpAuthMode;
  apiKey: string | null;
  enabled: boolean;
  /** Written by the user; added to the assistant's system prompt. */
  instruction: string;
  /** Written by the user; added as reference context. */
  context: string;
  /** Tool names seen at the last successful connection. */
  toolNames: string[];
  /** `instructions` the server returned at initialize (read-only hint). */
  serverInstructions: string | null;
  oauth: McpOAuthState;
  createdAt: string;
  updatedAt: string;
}

export type OAuthStatus = "not_required" | "needs_login" | "authorized";

export interface PublicMcpServer {
  id: string;
  name: string;
  baseUrl: string;
  protocol: McpProtocol;
  authMode: McpAuthMode;
  hasKey: boolean;
  enabled: boolean;
  instruction: string;
  context: string;
  toolNames: string[];
  serverInstructions: string | null;
  oauth: OAuthStatus;
  createdAt: string;
  updatedAt: string;
}

export interface McpServerInput {
  name: unknown;
  baseUrl: unknown;
  authMode: unknown;
  apiKey?: unknown;
  instruction?: unknown;
  context?: unknown;
  enabled?: unknown;
}

export const MAX_SERVERS = 8;
export const SERVER_INSTRUCTIONS_CAP = 2000;

// undefined = not loaded yet. The loopback and LAN Web UI processes share one file, so the cache is
// refreshed whenever the file's modification time changes.
let cached: McpServer[] | undefined;
let cachedStamp: number | null = null;
let pinnedForTests = false;

function storeDir(): string {
  const cwd = path.resolve(/* turbopackIgnore: true */ process.cwd());
  const root = path.basename(cwd).toLowerCase() === "web-ui" ? path.dirname(cwd) : cwd;
  return path.join(root, ".local");
}

const storePath = () => path.join(storeDir(), "mcp-servers.json");
const legacyPath = () => path.join(storeDir(), "mcp-connection.json");

function toStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 100).map((item) => item.slice(0, 80)) : [];
}

function toRecord(raw: unknown): McpServer | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  try {
    const baseUrl = normalizeMcpBaseUrl(item.baseUrl);
    const authMode = normalizeAuthMode(item.authMode);
    const now = new Date().toISOString();
    return {
      id: typeof item.id === "string" && /^[0-9a-f-]{36}$/i.test(item.id) ? item.id : randomUUID(),
      name: normalizeMcpName(item.name),
      baseUrl,
      protocol: detectProtocol(baseUrl),
      authMode,
      apiKey: authMode === "key" ? normalizeMcpKey(item.apiKey) : null,
      enabled: item.enabled !== false,
      instruction: normalizeMcpText(item.instruction, "Instruction", MAX_INSTRUCTION_LENGTH),
      context: normalizeMcpText(item.context, "Context", MAX_CONTEXT_LENGTH),
      toolNames: toStringArray(item.toolNames),
      serverInstructions: typeof item.serverInstructions === "string" ? item.serverInstructions.slice(0, SERVER_INSTRUCTIONS_CAP) : null,
      oauth: item.oauth && typeof item.oauth === "object" ? item.oauth as McpOAuthState : {},
      createdAt: typeof item.createdAt === "string" ? item.createdAt : now,
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : now,
    };
  } catch {
    return null;
  }
}

function fileStamp(): number | null {
  try {
    return statSync(storePath()).mtimeMs;
  } catch {
    return null;
  }
}

function persist(servers: McpServer[]): void {
  const file = storePath();
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, JSON.stringify({ version: 1, servers }), { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, file);
}

/** One-time import of the single connection the user had typed in before multi-server support. */
function migrateLegacy(): McpServer[] {
  try {
    const raw = JSON.parse(readFileSync(legacyPath(), "utf8")) as Record<string, unknown>;
    const record = toRecord({
      name: "System Monitor",
      baseUrl: raw.baseUrl,
      authMode: typeof raw.apiKey === "string" && raw.apiKey ? "key" : "none",
      apiKey: raw.apiKey,
      updatedAt: raw.updatedAt,
    });
    if (!record) return [];
    persist([record]);
    renameSync(legacyPath(), `${legacyPath()}.migrated`);
    return [record];
  } catch {
    return [];
  }
}

function load(): McpServer[] {
  try {
    if (!existsSync(storePath())) return existsSync(legacyPath()) ? migrateLegacy() : [];
    const parsed = JSON.parse(readFileSync(storePath(), "utf8")) as { servers?: unknown };
    if (!Array.isArray(parsed.servers)) return [];
    return parsed.servers.map(toRecord).filter((item): item is McpServer => item !== null).slice(0, MAX_SERVERS);
  } catch {
    return [];
  }
}

function all(): McpServer[] {
  if (pinnedForTests) return cached ?? [];
  const stamp = fileStamp();
  if (cached === undefined || stamp !== cachedStamp) {
    cached = load();
    cachedStamp = fileStamp();
  }
  return cached;
}

function commit(next: McpServer[]): void {
  if (pinnedForTests) {
    cached = next;
    return;
  }
  persist(next);
  cached = next;
  cachedStamp = fileStamp();
}

export function listMcpServers(): McpServer[] {
  return [...all()];
}

export function getMcpServer(id: string): McpServer | null {
  return all().find((server) => server.id === id) ?? null;
}

export function requireMcpServer(id: string): McpServer {
  const server = getMcpServer(id);
  if (!server) throw new ApiError("Không tìm thấy máy chủ MCP này.", "MCP_SERVER_NOT_FOUND", 404);
  return server;
}

export function toPublicMcpServer(server: McpServer): PublicMcpServer {
  return {
    id: server.id,
    name: server.name,
    baseUrl: server.baseUrl,
    protocol: server.protocol,
    authMode: server.authMode,
    hasKey: Boolean(server.apiKey),
    enabled: server.enabled,
    instruction: server.instruction,
    context: server.context,
    toolNames: server.toolNames,
    serverInstructions: server.serverInstructions,
    oauth: server.authMode !== "oauth" ? "not_required" : server.oauth.tokens ? "authorized" : "needs_login",
    createdAt: server.createdAt,
    updatedAt: server.updatedAt,
  };
}

export function toPublicMcpServers(servers: McpServer[] = all()): PublicMcpServer[] {
  return servers.map(toPublicMcpServer);
}

/** Validates user input into a full record without saving it. `previous` supplies the saved key when none is typed. */
export function buildMcpServer(input: McpServerInput, previous?: McpServer): McpServer {
  const baseUrl = normalizeMcpBaseUrl(input.baseUrl);
  const authMode = normalizeAuthMode(input.authMode);
  const protocol = detectProtocol(baseUrl);
  if (authMode === "oauth" && protocol !== "streamable") {
    throw new ApiError("OAuth chỉ dùng được với địa chỉ MCP chuẩn kết thúc bằng /mcp.", "INVALID_MCP_AUTH", 400);
  }
  const typedKey = normalizeMcpKey(input.apiKey);
  const apiKey = authMode !== "key" ? null : typedKey ?? (previous?.baseUrl === baseUrl ? previous.apiKey : null);
  if (authMode === "key" && !apiKey) throw new ApiError("Hãy nhập key MCP hoặc chọn cách xác thực khác.", "INVALID_MCP_KEY", 400);
  const sameTarget = previous !== undefined && previous.baseUrl === baseUrl && previous.authMode === authMode;
  const now = new Date().toISOString();
  return {
    id: previous?.id ?? randomUUID(),
    name: normalizeMcpName(input.name),
    baseUrl,
    protocol,
    authMode,
    apiKey,
    enabled: input.enabled === undefined ? previous?.enabled ?? true : input.enabled === true,
    instruction: normalizeMcpText(input.instruction, "Instruction", MAX_INSTRUCTION_LENGTH),
    context: normalizeMcpText(input.context, "Context", MAX_CONTEXT_LENGTH),
    toolNames: sameTarget ? previous.toolNames : [],
    serverInstructions: sameTarget ? previous.serverInstructions : null,
    // Tokens belong to one address; changing it drops them.
    oauth: sameTarget && authMode === "oauth" ? previous.oauth : {},
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

export function saveMcpServer(server: McpServer): McpServer {
  const current = all();
  const index = current.findIndex((item) => item.id === server.id);
  if (index < 0 && current.length >= MAX_SERVERS) {
    throw new ApiError(`Tối đa ${MAX_SERVERS} máy chủ MCP. Hãy xóa bớt trước khi thêm.`, "MCP_TOO_MANY", 409);
  }
  const next = index < 0 ? [...current, server] : current.map((item, position) => position === index ? server : item);
  commit(next);
  return server;
}

/** Applies a change to one saved server (used for OAuth state and the tool cache). Returns the new record. */
export function patchMcpServer(id: string, change: (server: McpServer) => McpServer): McpServer {
  const server = requireMcpServer(id);
  const updated = change(server);
  commit(all().map((item) => item.id === id ? updated : item));
  return updated;
}

export function removeMcpServer(id: string): boolean {
  const current = all();
  if (!current.some((server) => server.id === id)) return false;
  commit(current.filter((server) => server.id !== id));
  return true;
}

export function findMcpServerByOAuthState(state: string, now = Date.now()): McpServer | null {
  return all().find((server) => server.oauth.pending && server.oauth.pending.state === state && server.oauth.pending.expiresAt > now) ?? null;
}

/** Enabled server speaking the legacy system-monitor HTTP API, used for the built-in read-only tools. */
export function getMonitorServer(): McpServer | null {
  return all().find((server) => server.enabled && server.protocol === "legacy") ?? null;
}

export function requireMonitorServer(): McpServer {
  const server = getMonitorServer();
  if (!server) {
    throw new ApiError("Chưa kết nối MCP. Mở trang Kết nối MCP, thêm máy chủ bằng địa chỉ (URL) rồi thử lại.", "MCP_NOT_CONFIGURED", 503);
  }
  return server;
}

/** Enabled standard-MCP server that exposes `toolName` (known from its last successful connection). */
export function findServerWithTool(toolName: string): McpServer | null {
  return all().find((server) => server.enabled && server.protocol === "streamable" && server.toolNames.includes(toolName)) ?? null;
}

/** Test hook: pins the servers in memory and stops reading or writing the disk. Pass `null` to release. */
export function setMcpServersForTests(servers: McpServer[] | null): void {
  pinnedForTests = servers !== null;
  cached = servers ?? undefined;
  cachedStamp = null;
}
