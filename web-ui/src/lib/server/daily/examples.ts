import "server-only";
import dataset from "./daily-qa.json";
import { normalizeVietnamese } from "../intent";

export interface DailyExample {
  id: string;
  topic: string;
  question: string;
  answer: string;
}

interface IndexedExample extends DailyExample {
  terms: Set<string>;
}

export const DAILY_QA_VERSION: string = dataset.version;
const MIN_SCORE = 0.34;

// Very common Vietnamese function words carry no topical signal.
const STOP_WORDS = new Set(
  "a ah anh ba ban bi bao cac cach can cho chi co cua cung da dang de den di duoc gi giup hay hoac khi khong la lam len mot minh nao nay nen nhe nhu nhung noi o oi ra roi sao se tai the thi thu toi trong tu va ve vi voi vay".split(" "),
);

function terms(value: string): Set<string> {
  const words = normalizeVietnamese(value).match(/[a-z0-9]+/g) ?? [];
  const result = new Set<string>();
  const content = words.filter((word) => !STOP_WORDS.has(word));
  for (const word of content) if (word.length >= 2 || /\d/.test(word)) result.add(word);
  // Vietnamese meaning lives in syllable pairs ("nau com", "tu lanh"), so index bigrams too.
  for (let index = 0; index + 1 < words.length; index += 1) {
    if (STOP_WORDS.has(words[index]) && STOP_WORDS.has(words[index + 1])) continue;
    result.add(`${words[index]}_${words[index + 1]}`);
  }
  return result;
}

const INDEX: IndexedExample[] = (dataset.examples as DailyExample[]).map((example) => ({
  ...example,
  terms: terms(example.question),
}));

/** Returns the best matching curated Q&A pairs, most relevant first. */
export function findDailyExamples(query: string, limit = 2): DailyExample[] {
  if (typeof query !== "string" || !query.trim() || query.length > 4000 || limit < 1) return [];
  const queryTerms = terms(query);
  if (queryTerms.size === 0) return [];
  return INDEX
    .map((example) => {
      let overlap = 0;
      for (const term of queryTerms) if (example.terms.has(term)) overlap += term.includes("_") ? 2 : 1;
      const weight = (set: Set<string>) => [...set].reduce((sum, term) => sum + (term.includes("_") ? 2 : 1), 0);
      // Dice coefficient over weighted terms; robust to short questions.
      const score = (2 * overlap) / (weight(queryTerms) + weight(example.terms));
      return { example, score };
    })
    .filter((entry) => entry.score >= MIN_SCORE)
    .sort((left, right) => right.score - left.score || left.example.id.localeCompare(right.example.id))
    .slice(0, limit)
    .map(({ example }) => ({ id: example.id, topic: example.topic, question: example.question, answer: example.answer }));
}

export function allDailyExamples(): DailyExample[] {
  return INDEX.map(({ id, topic, question, answer }) => ({ id, topic, question, answer }));
}
