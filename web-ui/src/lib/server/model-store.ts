import "server-only";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ApiError } from "./errors";
import { storeDir } from "./mcp-servers";
import {
  MAX_PROVIDERS,
  apiBaseUrl,
  isLocalEndpoint,
  normalizeApiKey,
  normalizeEndpoint,
  normalizeModelId,
  normalizeModelList,
  normalizeProviderName,
} from "./model-validation";

/**
 * AI providers entered by the user in the Web UI. A provider is one OpenAI-compatible endpoint with an optional key and the
 * list of models the user wants to chat with. Stored only on this machine (`.local/models.json`, git-ignored, mode 0600).
 * Keys never go to the browser. Which model a chat uses is chosen in the chat box, not stored here.
 */
export interface Provider {
  id: string;
  name: string;
  endpoint: string;
  apiKey: string | null;
  models: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PublicProvider {
  id: string;
  name: string;
  endpoint: string;
  hasKey: boolean;
  models: string[];
  /** Address is this machine or the local network, so chat content stays off the Internet. */
  local: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderInput {
  name: unknown;
  endpoint: unknown;
  apiKey?: unknown;
  models: unknown;
}

/** What a chat request actually calls. */
export interface ResolvedModel {
  providerId: string;
  providerName: string;
  /** OpenAI-compatible base, e.g. `https://api.openai.com/v1`. */
  apiBase: string;
  apiKey: string | null;
  model: string;
}

interface StoreFile {
  version: 2;
  providers: Provider[];
}

let cached: StoreFile | undefined;
let cachedStamp: number | null = null;
let pinnedForTests = false;

const storePath = () => path.join(storeDir(), "models.json");

/** Reads a saved provider. Also upgrades the first-generation file (`models[]` with one `model`, `baseUrl`, `kind`). */
function toRecord(raw: unknown): Provider | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  try {
    const now = new Date().toISOString();
    let endpoint = item.endpoint ?? item.baseUrl;
    // Old Ollama entries were bare addresses served under /v1.
    if (item.kind === "ollama" && typeof endpoint === "string" && !/\/v1\/?$/i.test(endpoint)) endpoint = `${endpoint.replace(/\/+$/, "")}/v1`;
    return {
      id: typeof item.id === "string" && /^[0-9a-f-]{36}$/i.test(item.id) ? item.id : randomUUID(),
      name: normalizeProviderName(item.name),
      endpoint: normalizeEndpoint(endpoint),
      apiKey: normalizeApiKey(item.apiKey),
      models: normalizeModelList(Array.isArray(item.models) ? item.models : [item.model]),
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

function persist(store: StoreFile): void {
  const file = storePath();
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, JSON.stringify(store), { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, file);
}

function load(): StoreFile {
  const empty: StoreFile = { version: 2, providers: [] };
  try {
    if (!existsSync(storePath())) return empty;
    const parsed = JSON.parse(readFileSync(storePath(), "utf8")) as { providers?: unknown; models?: unknown };
    const list = Array.isArray(parsed.providers) ? parsed.providers : Array.isArray(parsed.models) ? parsed.models : [];
    return { version: 2, providers: list.map(toRecord).filter((item): item is Provider => item !== null).slice(0, MAX_PROVIDERS) };
  } catch {
    return empty;
  }
}

function state(): StoreFile {
  if (pinnedForTests) return cached ?? { version: 2, providers: [] };
  const stamp = fileStamp();
  if (cached === undefined || stamp !== cachedStamp) {
    cached = load();
    cachedStamp = fileStamp();
  }
  return cached;
}

function commit(next: StoreFile): void {
  if (pinnedForTests) {
    cached = next;
    return;
  }
  persist(next);
  cached = next;
  cachedStamp = fileStamp();
}

export function listProviders(): Provider[] {
  return [...state().providers];
}

export function getProvider(id: string): Provider | null {
  return state().providers.find((provider) => provider.id === id) ?? null;
}

export function requireProvider(id: string): Provider {
  const provider = getProvider(id);
  if (!provider) throw new ApiError("Không tìm thấy nhà cung cấp này.", "PROVIDER_NOT_FOUND", 404);
  return provider;
}

export function toPublicProvider(provider: Provider): PublicProvider {
  return {
    id: provider.id,
    name: provider.name,
    endpoint: provider.endpoint,
    hasKey: Boolean(provider.apiKey),
    models: provider.models,
    local: isLocalEndpoint(provider.endpoint),
    createdAt: provider.createdAt,
    updatedAt: provider.updatedAt,
  };
}

export function toPublicProviders(): PublicProvider[] {
  return state().providers.map(toPublicProvider);
}

/** Validates user input into a full record without saving it. `previous` supplies the saved key when none is typed. */
export function buildProvider(input: ProviderInput, previous?: Provider): Provider {
  const endpoint = normalizeEndpoint(input.endpoint);
  const typedKey = normalizeApiKey(input.apiKey);
  const now = new Date().toISOString();
  return {
    id: previous?.id ?? randomUUID(),
    name: normalizeProviderName(input.name),
    endpoint,
    // A saved key belongs to one address; pointing the provider elsewhere drops it.
    apiKey: typedKey ?? (previous && previous.endpoint === endpoint ? previous.apiKey : null),
    models: normalizeModelList(input.models),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

export function saveProvider(provider: Provider): Provider {
  const current = state().providers;
  const index = current.findIndex((item) => item.id === provider.id);
  if (index < 0 && current.length >= MAX_PROVIDERS) {
    throw new ApiError(`Tối đa ${MAX_PROVIDERS} nhà cung cấp. Hãy xóa bớt trước khi thêm.`, "TOO_MANY_PROVIDERS", 409);
  }
  commit({ version: 2, providers: index < 0 ? [...current, provider] : current.map((item, position) => position === index ? provider : item) });
  return provider;
}

export function removeProvider(id: string): boolean {
  const current = state().providers;
  if (!current.some((provider) => provider.id === id)) return false;
  commit({ version: 2, providers: current.filter((provider) => provider.id !== id) });
  return true;
}

/**
 * The provider and model a chat request asked for. Unknown or missing choices fall back to the first model of the first
 * provider, so a stale selection in the browser never breaks chat. Returns `null` when no provider has been added.
 */
export function resolveModel(providerId?: string | null, model?: string | null): ResolvedModel | null {
  const providers = state().providers;
  const provider = (providerId ? providers.find((item) => item.id === providerId) : undefined) ?? providers[0];
  if (!provider) return null;
  let chosen = provider.models[0];
  if (typeof model === "string" && model) {
    try {
      const id = normalizeModelId(model);
      if (provider.models.includes(id)) chosen = id;
    } catch {
      // Invalid id: keep the provider's first model.
    }
  }
  return { providerId: provider.id, providerName: provider.name, apiBase: apiBaseUrl(provider.endpoint), apiKey: provider.apiKey, model: chosen };
}

/** Headers for a call to the model API. */
export function modelHeaders(provider: { apiKey: string | null }, json = true): Record<string, string> {
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
  };
}

/** Test hook: pins the store in memory and stops reading or writing the disk. Pass `null` to release. */
export function setProvidersForTests(providers: Provider[] | null): void {
  pinnedForTests = providers !== null;
  cached = providers ? { version: 2, providers } : undefined;
  cachedStamp = null;
}
