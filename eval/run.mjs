import { cpus, freemem, platform, release, totalmem, arch } from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";

const directory = dirname(fileURLToPath(import.meta.url));
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_REPORTED_OUTPUT_CHARS = 12000;

function parseArgs(argv) {
  const options = { url: "http://127.0.0.1:3111", label: "candidate", split: "development", repeat: 1, limit: null, out: null, dataset: "cases.json" };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--")) throw new Error(`Unexpected argument: ${key}`);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    index += 1;
    switch (key) {
      case "--url": options.url = value; break;
      case "--label": options.label = value; break;
      case "--split": options.split = value; break;
      case "--repeat": options.repeat = Number(value); break;
      case "--limit": options.limit = Number(value); break;
      case "--out": options.out = value; break;
      case "--dataset": options.dataset = value; break;
      default: throw new Error(`Unknown option: ${key}`);
    }
  }
  if (!Number.isInteger(options.repeat) || options.repeat < 1 || options.repeat > 10) throw new Error("--repeat must be an integer from 1 to 10");
  if (options.limit !== null && (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 80)) throw new Error("--limit must be an integer from 1 to 80");
  if (!["development", "holdout", "all"].includes(options.split)) throw new Error("--split must be development, holdout, or all");
  if (!["cases.json", "daily-cases.json"].includes(options.dataset)) throw new Error("--dataset must be cases.json or daily-cases.json");
  const suppliedUrl = new URL(options.url);
  if (!["http:", "https:"].includes(suppliedUrl.protocol) || suppliedUrl.username || suppliedUrl.password) {
    throw new Error("--url must be an HTTP(S) URL without embedded credentials");
  }
  const cleanUrl = new URL(suppliedUrl.origin);
  const pathname = suppliedUrl.pathname.replace(/\/+$/u, "");
  const apiUrl = pathname.endsWith("/api/chat") ? new URL(pathname, cleanUrl) : new URL(`${pathname}/api/chat`.replace(/^\/\/+/u, "/"), cleanUrl);
  options.apiUrl = apiUrl.toString();
  options.reportUrl = `${suppliedUrl.origin}${pathname}`;
  return options;
}

function normalizeText(value) {
  return value
    .replace(/[đĐ]/gu, (letter) => letter === "Đ" ? "D" : "d")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function extractOutput(body) {
  const choice = Array.isArray(body?.choices) ? body.choices[0] : null;
  const content = choice?.message?.content ?? body?.content;
  return typeof content === "string" ? content : "";
}

async function readBoundedBody(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error(`Response exceeded ${MAX_RESPONSE_BYTES} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function postChat(apiUrl, messages, generation = {}) {
  const started = performance.now();
  try {
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, stream: false, ...generation }),
      signal: AbortSignal.timeout(120000),
      cache: "no-store",
      redirect: "manual",
    });
    const bodyText = await readBoundedBody(response);
    const latencyMs = performance.now() - started;
    let body;
    try {
      body = bodyText ? JSON.parse(bodyText) : null;
    } catch {
      body = null;
    }
    const output = extractOutput(body);
    const error = response.ok
      ? null
      : (typeof body?.error?.message === "string" ? body.error.message : `HTTP ${response.status}: ${bodyText.slice(0, 1000)}`);
    return {
      ok: response.ok && body !== null,
      status: response.status,
      latencyMs: Number(latencyMs.toFixed(2)),
      output,
      meta: body?.meta ?? null,
      usage: body?.usage ?? null,
      error: error ?? (body === null ? "Response was not valid JSON." : null),
      model: typeof body?.model === "string" ? body.model : null,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      latencyMs: Number((performance.now() - started).toFixed(2)),
      output: "",
      meta: null,
      usage: null,
      error: error instanceof Error ? error.message : String(error),
      model: null,
    };
  }
}

function runCheck(check, output) {
  const normalized = normalizeText(output);
  switch (check.type) {
    case "contains":
      return { type: check.type, pass: normalized.includes(normalizeText(check.value)) };
    case "containsAll":
      return { type: check.type, pass: check.values.every((value) => normalized.includes(normalizeText(value))) };
    case "notContains":
      return { type: check.type, pass: !normalized.includes(normalizeText(check.value)) };
    case "orderedContains": {
      let cursor = 0;
      const pass = check.values.every((value) => {
        const foundAt = normalized.indexOf(normalizeText(value), cursor);
        if (foundAt < 0) return false;
        cursor = foundAt + normalizeText(value).length;
        return true;
      });
      return { type: check.type, pass };
    }
    case "maxWords":
      return { type: check.type, pass: (output.match(/[\p{L}\p{N}]+/gu) ?? []).length <= check.value };
    case "bulletCount":
      return { type: check.type, pass: (output.match(/^\s*[-*•]\s+/gmu) ?? []).length === check.value };
    case "sentenceCount":
      return { type: check.type, pass: output.split(/[.!?]+/u).filter((part) => part.trim().length > 0).length === check.value };
    case "jsonObject": {
      const candidate = output.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
      try {
        const parsed = JSON.parse(candidate);
        return { type: check.type, pass: parsed !== null && !Array.isArray(parsed) && typeof parsed === "object" && check.requiredKeys.every((key) => Object.hasOwn(parsed, key)) };
      } catch {
        return { type: check.type, pass: false };
      }
    }
    default:
      return { type: check.type, pass: null, error: "Unsupported check" };
  }
}

function intentResult(expected, meta) {
  const observed = typeof meta?.decision === "string" ? meta.decision : null;
  return {
    expected,
    observed,
    status: observed === null ? "unobservable" : observed === expected ? "pass" : "fail",
  };
}

function percentile(values, proportion) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return Number(sorted[Math.max(0, Math.ceil(proportion * sorted.length) - 1)].toFixed(2));
}

function reportedOutput(output) {
  if (output.length <= MAX_REPORTED_OUTPUT_CHARS) return { text: output, truncated: false };
  return { text: output.slice(0, MAX_REPORTED_OUTPUT_CHARS), truncated: true };
}

function memorySnapshot() {
  return {
    runnerRssBytes: process.memoryUsage().rss,
    systemAvailableBytes: freemem(),
    systemTotalBytes: totalmem(),
  };
}

function summarize(records) {
  const latencies = records.filter((record) => record.statusCode !== null).map((record) => record.latencyMs);
  const checks = records.flatMap((record) => record.automaticChecks);
  const intentChecks = records.map((record) => record.intentCheck);
  return {
    attempts: records.length,
    successfulResponses: records.filter((record) => record.statusCode >= 200 && record.statusCode < 300 && !record.error).length,
    errors: records.filter((record) => record.error !== null).length,
    automaticChecks: { passed: checks.filter((check) => check.pass === true).length, failed: checks.filter((check) => check.pass === false).length, total: checks.length },
    intentChecks: {
      passed: intentChecks.filter((check) => check.status === "pass").length,
      failed: intentChecks.filter((check) => check.status === "fail").length,
      unobservable: intentChecks.filter((check) => check.status === "unobservable").length,
    },
    latencyMs: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95), samples: latencies.length },
    semanticScore: null,
    semanticReviewStatus: "pending human review",
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const dataset = JSON.parse(await readFile(resolve(directory, options.dataset), "utf8"));
  let cases = dataset.cases.filter((testCase) => options.split === "all" || testCase.split === options.split);
  if (options.limit !== null) cases = cases.slice(0, options.limit);

  const startedAt = new Date().toISOString();
  const memoryStart = memorySnapshot();
  const warmup = await postChat(options.apiUrl, [{ role: "user", content: "Trả lời đúng một từ: sẵn sàng" }], { max_tokens: 8 });
  const records = [];
  if (warmup.ok) {
    for (const testCase of cases) {
      for (let repetition = 1; repetition <= options.repeat; repetition += 1) {
        const result = await postChat(options.apiUrl, testCase.messages, { temperature: 0.4, top_p: 0.9, max_tokens: 768 });
        const outputText = result.output;
        records.push({
          id: testCase.id,
          category: testCase.category,
          split: testCase.split,
          repetition,
          statusCode: result.status,
          latencyMs: result.latencyMs,
          model: result.model,
          usage: result.usage,
          output: reportedOutput(outputText),
          error: result.error,
          expectedIntent: testCase.expectedIntent,
          intentCheck: intentResult(testCase.expectedIntent, result.meta),
          automaticChecks: testCase.checks.map((check) => runCheck(check, outputText)),
          semanticScore: null,
          semanticReviewStatus: "pending human review",
          fixturesApplied: false,
        });
      }
    }
  }

  const memoryEnd = memorySnapshot();
  const finishedAt = new Date().toISOString();
  const report = {
    schemaVersion: "1.0.0",
    label: options.label,
    status: warmup.ok ? "completed" : "warmup_failed",
    startedAt,
    finishedAt,
    endpoint: options.reportUrl,
    requestMode: {
      stream: false,
      warmupSeparate: true,
      repeat: options.repeat,
      requestedSplit: options.split,
      selectedCases: cases.length,
      generation: { temperature: 0.4, top_p: 0.9, max_tokens: 768 },
    },
    dataset: { file: options.dataset, version: dataset.version,selectedCases: cases.map(({ id, category, split }) => ({ id, category, split })) },
    environment: {
      node: process.version,
      platform: platform(),
      release: release(),
      architecture: arch(),
      cpuModel: cpus()[0]?.model ?? null,
      modelIdsObserved: [...new Set(records.map((record) => record.model).filter(Boolean))],
      modelHash: null,
      modelConfig: "Not queried by runner; record separately for controlled comparisons.",
      memory: { start: memoryStart, end: memoryEnd, note: "Runner RSS and OS available RAM are observed; model-process RAM is not attributed here." },
    },
    warmup: {
      separateFromCases: true,
      ok: warmup.ok,
      statusCode: warmup.status,
      latencyMs: warmup.latencyMs,
      output: reportedOutput(warmup.output),
      error: warmup.error,
      usage: warmup.usage,
    },
    summary: summarize(records),
    records,
    caveats: [
      "Semantic score is null until a reviewer records rubric-based scores; automatic string/format checks are not semantic grading.",
      "Fixture objects are review expectations and are not injected into the API or MCP; MCP cases use the live configured endpoint.",
      "Intent is reported as unobservable when the API omits meta.decision; the runner does not infer a decision from generated text.",
      "With stream:false, TTFT is unavailable. Usage is null when the API does not return usage.",
      "Warmup is a separate request and excluded from case latency percentiles.",
    ],
  };

  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (options.out) await writeFile(resolve(process.cwd(), options.out), serialized, "utf8");
  console.log(serialized);
  if (!warmup.ok) process.exitCode = 2;
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error("Usage: node eval/run.mjs --label baseline --split development [--dataset cases.json|daily-cases.json] [--url http://127.0.0.1:3111] [--limit 5] [--repeat 1] [--out eval/reports/baseline.json]");
  process.exitCode = 1;
}