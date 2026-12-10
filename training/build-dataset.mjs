// Builds chat-format JSONL for LoRA fine-tuning from the curated daily Q&A set.
// Usage: node training/build-dataset.mjs [--extra training/data/extra.jsonl]
// Output: training/data/train.jsonl and training/data/valid.jsonl
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, "..");
const SYSTEM = "Bạn là trợ lý AI local. Trả lời câu hỏi bằng tiếng Việt ngắn gọn, đúng trọng tâm và chính xác. Nếu không biết hãy nói rõ, không bịa.";

const args = process.argv.slice(2);
const extraIndex = args.indexOf("--extra");
const extraPath = extraIndex >= 0 ? resolve(process.cwd(), args[extraIndex + 1] ?? "") : resolve(directory, "data", "extra.jsonl");

const dataset = JSON.parse(await readFile(resolve(root, "web-ui/src/lib/server/daily/daily-qa.json"), "utf8"));
const evalSet = JSON.parse(await readFile(resolve(root, "eval/daily-cases.json"), "utf8"));
const evalPrompts = new Set(evalSet.cases.map((testCase) => normalize(testCase.messages.at(-1).content)));

function normalize(value) {
  return value.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

const pairs = dataset.examples.map((example) => ({ id: example.id, topic: example.topic, question: example.question, answer: example.answer }));

// Optional user-written pairs: one JSON object per line {"question": "...", "answer": "...", "topic": "..."}.
if (existsSync(extraPath)) {
  const lines = (await readFile(extraPath, "utf8")).split(/\r?\n/).filter((line) => line.trim());
  lines.forEach((line, index) => {
    const parsed = JSON.parse(line);
    if (typeof parsed.question !== "string" || typeof parsed.answer !== "string" || !parsed.question.trim() || !parsed.answer.trim()) {
      throw new Error(`${extraPath}:${index + 1} needs non-empty "question" and "answer"`);
    }
    pairs.push({ id: `EXTRA${index + 1}`, topic: parsed.topic ?? "extra", question: parsed.question, answer: parsed.answer });
  });
}

const seen = new Set();
const unique = [];
for (const pair of pairs) {
  const key = normalize(pair.question);
  if (seen.has(key)) continue;
  // Keep the evaluation set honest: never train on its prompts.
  if (evalPrompts.has(key)) {
    console.warn(`Skipped ${pair.id}: identical to an eval/daily-cases.json prompt.`);
    continue;
  }
  seen.add(key);
  unique.push(pair);
}

// Deterministic split: every 10th example per topic goes to validation.
const train = [];
const valid = [];
const perTopic = new Map();
for (const pair of unique) {
  const count = (perTopic.get(pair.topic) ?? 0) + 1;
  perTopic.set(pair.topic, count);
  const record = {
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: pair.question },
      { role: "assistant", content: pair.answer },
    ],
  };
  (count % 10 === 0 ? valid : train).push(record);
}

await mkdir(resolve(directory, "data"), { recursive: true });
const toJsonl = (records) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";
await writeFile(resolve(directory, "data", "train.jsonl"), toJsonl(train), "utf8");
await writeFile(resolve(directory, "data", "valid.jsonl"), toJsonl(valid), "utf8");
console.log(`Wrote ${train.length} train / ${valid.length} valid examples to training/data/.`);
if (unique.length < 300) {
  console.log(`Note: ${unique.length} examples is enough for a smoke test only; add ~300-1000 reviewed pairs to training/data/extra.jsonl for a meaningful LoRA.`);
}
