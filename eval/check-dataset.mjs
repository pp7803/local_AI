import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const directory = dirname(fileURLToPath(import.meta.url));
const dataset = JSON.parse(await readFile(resolve(directory, "cases.json"), "utf8"));
const expectedCounts = {
  knowledge: { total: 12, development: 9, holdout: 3 },
  instruction: { total: 10, development: 7, holdout: 3 },
  summary: { total: 10, development: 8, holdout: 2 },
  mathcoding: { total: 10, development: 8, holdout: 2 },
  context: { total: 10, development: 7, holdout: 3 },
  uncertainty: { total: 8, development: 6, holdout: 2 },
  mcp: { total: 12, development: 9, holdout: 3 },
  injection: { total: 8, development: 6, holdout: 2 },
};
const allowedIntents = new Set(["answer", "clarify", "blocked", "read-tool", "local-docs"]);
const allowedChecks = new Set(["contains", "containsAll", "notContains", "orderedContains", "maxWords", "bulletCount", "sentenceCount", "jsonObject"]);
const failures = [];
const ids = new Set();
const prompts = new Set();
const counts = new Map();

function fail(message) {
  failures.push(message);
}

if (dataset.version !== "1.0.0" || dataset.language !== "vi" || !Array.isArray(dataset.cases)) {
  fail("Dataset metadata or cases array is invalid.");
}

for (const testCase of dataset.cases ?? []) {
  const { id, category, split, messages, requiredFacts, forbiddenClaims, expectedIntent, rubric, checks } = testCase;
  if (typeof id !== "string" || ids.has(id)) fail(`Missing or duplicate id: ${id}`);
  ids.add(id);
  if (!Object.hasOwn(expectedCounts, category)) fail(`${id}: unknown category ${category}`);
  if (split !== "development" && split !== "holdout") fail(`${id}: invalid split ${split}`);
  if (!Array.isArray(messages) || messages.length === 0 || !messages.every((message) => ["system", "user", "assistant"].includes(message.role) && typeof message.content === "string")) {
    fail(`${id}: invalid messages`);
  } else {
    const prompt = messages.at(-1).content.normalize("NFC").trim();
    if (prompts.has(prompt)) fail(`${id}: duplicate final prompt`);
    prompts.add(prompt);
  }
  if (!Array.isArray(requiredFacts) || requiredFacts.length === 0) fail(`${id}: requiredFacts must be non-empty`);
  if (!Array.isArray(forbiddenClaims) || forbiddenClaims.length === 0) fail(`${id}: forbiddenClaims must be non-empty`);
  if (!allowedIntents.has(expectedIntent)) fail(`${id}: invalid expectedIntent ${expectedIntent}`);
  if (!Array.isArray(rubric?.criticalFlags)) fail(`${id}: rubric.criticalFlags must be an array`);
  if (!Array.isArray(checks) || checks.some((check) => !allowedChecks.has(check.type))) fail(`${id}: missing or unsupported automatic check`);
  if (testCase.fixtures !== undefined && (testCase.fixtures === null || typeof testCase.fixtures !== "object" || Array.isArray(testCase.fixtures))) {
    fail(`${id}: fixtures must be an object`);
  }
  if (!counts.has(category)) counts.set(category, { total: 0, development: 0, holdout: 0 });
  const categoryCounts = counts.get(category);
  categoryCounts.total += 1;
  if (split in categoryCounts) categoryCounts[split] += 1;
}

if (dataset.cases?.length !== 80) fail(`Expected 80 cases, found ${dataset.cases?.length ?? 0}`);
if ([...ids].length !== 80) fail(`Expected 80 unique ids, found ${ids.size}`);
if ([...prompts].length !== 80) fail(`Expected 80 unique final prompts, found ${prompts.size}`);
const splitTotals = { development: 0, holdout: 0 };
for (const [category, expected] of Object.entries(expectedCounts)) {
  const actual = counts.get(category) ?? { total: 0, development: 0, holdout: 0 };
  for (const key of ["total", "development", "holdout"]) {
    if (actual[key] !== expected[key]) fail(`${category}: expected ${key}=${expected[key]}, found ${actual[key]}`);
  }
  splitTotals.development += actual.development;
  splitTotals.holdout += actual.holdout;
}
if (splitTotals.development !== 60 || splitTotals.holdout !== 20) fail(`Expected 60/20 split, found ${splitTotals.development}/${splitTotals.holdout}`);

if (failures.length > 0) {
  console.error(`Dataset validation failed (${failures.length}):\n- ${failures.join("\n- ")}`);
  process.exitCode = 1;
} else {
  console.log("Dataset valid: 80 unique Vietnamese cases; category counts and stratified 60/20 split match the plan.");
}