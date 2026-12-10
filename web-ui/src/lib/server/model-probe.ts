import "server-only";
import { endpointUrl } from "./config";
import { ApiError } from "./errors";
import { modelHeaders } from "./model-store";
import { hasModel, parseModelIds } from "./model-validation";
import { createAbortScope, readLimitedText } from "./request";

export interface ProbeTarget {
  /** OpenAI-compatible base, e.g. `https://api.openai.com/v1`. */
  apiBase: string;
  apiKey: string | null;
  /** When set, the probe also checks that the API lists this model. */
  model?: string | null;
}

export interface ProbeResult {
  reachable: boolean;
  /** Models the API lists; empty when it does not offer `/models`. */
  available: string[];
  /** `true` / `false` when the API lists models, `null` when it cannot tell. */
  modelFound: boolean | null;
  /** The API answered 401/403. */
  authFailed: boolean;
  /** Short, key-free reason when something is wrong. */
  problem: string | null;
}

async function getJson(url: string, target: ProbeTarget, signal: AbortSignal): Promise<{ status: number; data: unknown } | null> {
  try {
    const response = await fetch(url, { headers: modelHeaders(target, false), signal, redirect: "manual", cache: "no-store" });
    if (response.status >= 300 && response.status < 400) return { status: response.status, data: null };
    const text = await readLimitedText(response, 1024 * 1024);
    let data: unknown = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = null; }
    }
    return { status: response.status, data };
  } catch (error) {
    if (error instanceof ApiError) return { status: 502, data: null };
    return null;
  }
}

/** Reads `/models` of an OpenAI-compatible API and, when asked, checks that one model is listed. */
export async function probeEndpoint(target: ProbeTarget, parent: AbortSignal, timeoutMs = 6000): Promise<ProbeResult> {
  const scope = createAbortScope(parent, timeoutMs);
  const result0 = { available: [] as string[], modelFound: null as boolean | null };
  try {
    const result = await getJson(endpointUrl(target.apiBase, "/models"), target, scope.signal);
    if (!result) {
      return { reachable: false, ...result0, authFailed: false, problem: "Không kết nối được endpoint. Kiểm tra địa chỉ, mạng và dịch vụ đang chạy." };
    }
    if (result.status === 401 || result.status === 403) {
      return { reachable: true, ...result0, authFailed: true, problem: "Endpoint từ chối key. Kiểm tra key." };
    }
    if (result.status === 404 || result.status === 405) {
      // Some APIs have no model list; they can still chat.
      return { reachable: true, ...result0, authFailed: false, problem: null };
    }
    if (result.status < 200 || result.status >= 300) {
      return { reachable: true, ...result0, authFailed: false, problem: `Endpoint trả lỗi ${result.status}.` };
    }
    const available = parseModelIds(result.data);
    if (!target.model || available.length === 0) return { reachable: true, available, modelFound: null, authFailed: false, problem: null };
    const found = hasModel(available, target.model);
    return {
      reachable: true,
      available,
      modelFound: found,
      authFailed: false,
      problem: found ? null : `Endpoint không liệt kê model “${target.model}”.`,
    };
  } finally {
    scope.dispose();
  }
}
