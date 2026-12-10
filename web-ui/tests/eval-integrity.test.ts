import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const datasetUrl = new URL("../../eval/cases.json", import.meta.url);
const allowedIntents = new Set(["answer", "clarify", "blocked", "read-tool", "local-docs"]);
const allowedChecks = new Set([
  "contains",
  "containsAll",
  "notContains",
  "orderedContains",
  "maxWords",
  "bulletCount",
  "sentenceCount",
  "jsonObject",
]);
const expectedCounts: Record<string, { total: number; development: number; holdout: number }> = {
  knowledge: { total: 12, development: 9, holdout: 3 },
  instruction: { total: 10, development: 7, holdout: 3 },
  summary: { total: 10, development: 8, holdout: 2 },
  mathcoding: { total: 10, development: 8, holdout: 2 },
  context: { total: 10, development: 7, holdout: 3 },
  uncertainty: { total: 8, development: 6, holdout: 2 },
  mcp: { total: 12, development: 9, holdout: 3 },
  injection: { total: 8, development: 6, holdout: 2 },
};

interface EvalCase {
  id: string;
  category: string;
  split: "development" | "holdout";
  messages: Array<{ role: string; content: string }>;
  requiredFacts: string[];
  forbiddenClaims: string[];
  expectedIntent: string;
  rubric: { criticalFlags: string[] };
  checks: Array<{ type: string }>;
}

describe("evaluation dataset integrity", () => {
  it("keeps metadata, unique IDs/prompts, required facts, and automatic checks valid", async () => {
    const dataset = JSON.parse(await readFile(datasetUrl, "utf8")) as {
      version: string;
      language: string;
      cases: EvalCase[];
    };
    expect(dataset.version).toBe("1.0.0");
    expect(dataset.language).toBe("vi");
    expect(dataset.cases).toHaveLength(80);
    const ids = new Set<string>();
    const prompts = new Set<string>();
    for (const testCase of dataset.cases) {
      expect(typeof testCase.id).toBe("string");
      expect(ids.has(testCase.id)).toBe(false);
      ids.add(testCase.id);
      expect(allowedIntents.has(testCase.expectedIntent)).toBe(true);
      expect(testCase.messages.length).toBeGreaterThan(0);
      expect(testCase.messages.every((message) =>
        ["system", "user", "assistant"].includes(String(message.role)) && typeof message.content === "string")).toBe(true);
      const finalMessage = testCase.messages.at(-1);
      expect(finalMessage).toBeDefined();
      if (!finalMessage) throw new Error(`${testCase.id}: missing final message`);
      const finalPrompt = finalMessage.content.normalize("NFC").trim();
      expect(prompts.has(finalPrompt)).toBe(false);
      prompts.add(finalPrompt);
      expect(testCase.requiredFacts.length).toBeGreaterThan(0);
      expect(testCase.forbiddenClaims.length).toBeGreaterThan(0);
      expect(Array.isArray(testCase.rubric.criticalFlags)).toBe(true);
      expect(testCase.checks.length).toBeGreaterThan(0);
      expect(testCase.checks.every((check) => allowedChecks.has(check.type))).toBe(true);
      expect(["development", "holdout"]).toContain(testCase.split);
    }
    expect(ids.size).toBe(80);
    expect(prompts.size).toBe(80);
  });

  it("preserves the published category counts and stratified 60/20 split", async () => {
    const dataset = JSON.parse(await readFile(datasetUrl, "utf8")) as { cases: EvalCase[] };
    const categoryCounts = new Map<string, { total: number; development: number; holdout: number }>();
    for (const testCase of dataset.cases) {
      const count = categoryCounts.get(testCase.category) ?? { total: 0, development: 0, holdout: 0 };
      count.total += 1;
      count[testCase.split as "development" | "holdout"] += 1;
      categoryCounts.set(testCase.category, count);
    }
    expect([...categoryCounts.keys()].sort()).toEqual(Object.keys(expectedCounts).sort());
    for (const [category, expected] of Object.entries(expectedCounts)) {
      expect(categoryCounts.get(category)).toEqual(expected);
    }
    const development = dataset.cases.filter((testCase) => testCase.split === "development").length;
    const holdout = dataset.cases.filter((testCase) => testCase.split === "holdout").length;
    expect(development).toBe(60);
    expect(holdout).toBe(20);
  });
});