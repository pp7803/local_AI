import "server-only";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

export interface RetrievedDoc {
  path: string;
  startLine: number;
  endLine: number;
  hash: string;
  text: string;
  score: number;
}

interface DocumentChunk {
  path: string;
  startLine: number;
  endLine: number;
  hash: string;
  text: string;
  terms: Map<string, number>;
  length: number;
}

const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_QUERY_CHARS = 4000;
const MAX_CHUNK_CHARS = 1800;
const MAX_RESULTS = 6;
const SECRET_PATTERNS = [
  /\b(?:[A-Z0-9]+[_-])*(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|password|passwd|authorization|auth[_ -]?token|bearer|token|secret)\b\s*[:=]\s*\S+/iu,
  /\bbearer\s+\S+/iu,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/u,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/u,
  /https?:\/\/[^/\s:@]+:[^/\s@]+@/iu,
];
const STOP_WORDS = new Set(
  "a an and are as at be been being by can could cua cung da dang de den dieu do duoc gi hay hoac khi la lam len lieu ma moi mot nhu noi o qua se so tai theo thi trong tu toi voi va ve vi yeu what which who where when why how the this that from into about your you it is of to in on for".split(/\s+/u),
);

function repositoryRoot(): string {
  // Sources are read from the local checkout at runtime, not bundled for deployment.
  const cwd = resolve(/* turbopackIgnore: true */ process.cwd());
  return basename(cwd).toLowerCase() === "web-ui" ? dirname(cwd) : cwd;
}

function samePath(left: string, right: string): boolean {
  const normalizedLeft = resolve(left);
  const normalizedRight = resolve(right);
  return process.platform === "win32"
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

function isWithinRoot(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return pathFromRoot === "" || (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== ".." && !isAbsolute(pathFromRoot));
}

async function safeFileText(root: string, filePath: string, relativePath: string): Promise<{ text: string; bytes: number } | null> {
  try {
    const rootRealPath = await realpath(root);
    const expectedPath = resolve(rootRealPath, ...relativePath.split("/"));
    if (!isWithinRoot(rootRealPath, expectedPath) || !samePath(expectedPath, filePath)) return null;

    const before = await lstat(expectedPath);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_FILE_BYTES) return null;
    const resolvedPath = await realpath(expectedPath);
    if (!samePath(resolvedPath, expectedPath) || !isWithinRoot(rootRealPath, resolvedPath)) return null;

    const noFollow = process.platform === "win32" ? 0 : (constants.O_NOFOLLOW ?? 0);
    const handle = await open(expectedPath, constants.O_RDONLY | noFollow);
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.size > MAX_FILE_BYTES || opened.ino !== before.ino || opened.dev !== before.dev) return null;
      const content = await handle.readFile();
      const after = await handle.stat();
      if (content.byteLength > MAX_FILE_BYTES || after.ino !== opened.ino || after.dev !== opened.dev || after.size !== opened.size) return null;
      const finalPath = await realpath(expectedPath);
      const finalLstat = await lstat(expectedPath);
      if (finalLstat.isSymbolicLink() || !samePath(finalPath, expectedPath) || !isWithinRoot(rootRealPath, finalPath)) return null;
      return { text: content.toString("utf8"), bytes: content.byteLength };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

async function readAllowlistedDocuments(): Promise<Array<{ path: string; text: string }>> {
  const root = repositoryRoot();
  let rootRealPath: string;
  try {
    rootRealPath = await realpath(root);
  } catch {
    return [];
  }

  const allowlisted: Array<{ relativePath: string; absolutePath: string }> = [
    { relativePath: "README.md", absolutePath: resolve(rootRealPath, "README.md") },
  ];
  const docsPath = resolve(rootRealPath, "docs");
  try {
    const docsStat = await lstat(docsPath);
    const docsRealPath = await realpath(docsPath);
    if (docsStat.isDirectory() && !docsStat.isSymbolicLink() && samePath(docsRealPath, docsPath) && isWithinRoot(rootRealPath, docsRealPath)) {
      const entries = await readdir(docsPath, { withFileTypes: true });
      for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
        if (entry.isFile() && !entry.isSymbolicLink() && !entry.name.startsWith(".") && entry.name.toLowerCase().endsWith(".md")) {
          allowlisted.push({ relativePath: `docs/${entry.name}`, absolutePath: resolve(docsPath, entry.name) });
        }
      }
    }
  } catch {
    // A missing or unreadable docs directory does not widen the allowlist.
  }

  const documents: Array<{ path: string; text: string }> = [];
  let totalBytes = 0;
  for (const file of allowlisted) {
    if (totalBytes >= MAX_TOTAL_BYTES) break;
    const result = await safeFileText(rootRealPath, file.absolutePath, file.relativePath);
    if (!result || totalBytes + result.bytes > MAX_TOTAL_BYTES) continue;
    totalBytes += result.bytes;
    documents.push({ path: file.relativePath, text: suppressSecretLines(result.text) });
  }
  return documents;
}

function suppressSecretLines(text: string): string {
  let insidePrivateKey = false;
  return text.split(/\r?\n/u).map((line) => {
    if (/-----BEGIN [^-]*PRIVATE KEY-----/u.test(line)) {
      insidePrivateKey = true;
      return "";
    }
    if (insidePrivateKey) {
      if (/-----END [^-]*PRIVATE KEY-----/u.test(line)) insidePrivateKey = false;
      return "";
    }
    return SECRET_PATTERNS.some((pattern) => pattern.test(line)) ? "" : line;
  }).join("\n");
}

function splitIntoChunks(path: string, text: string): DocumentChunk[] {
  const lines = text.split(/\r?\n/u);
  const chunks: DocumentChunk[] = [];
  let currentLines: string[] = [];
  let currentStart = 1;
  let currentLength = 0;

  const flush = (endLine: number) => {
    const chunkText = currentLines.join("\n").trim();
    if (chunkText) {
      chunks.push({
        path,
        startLine: currentStart,
        endLine,
        hash: createHash("sha256").update(chunkText, "utf8").digest("hex"),
        text: chunkText,
        terms: termFrequencies(chunkText),
        length: tokenize(chunkText).length,
      });
    }
    currentLines = [];
    currentLength = 0;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s{0,3}#{1,6}\s+/u.test(line) && currentLines.length > 0) flush(index);
    if (currentLines.length === 0) currentStart = index + 1;

    if (line.length > MAX_CHUNK_CHARS) {
      if (currentLines.length > 0) flush(index);
      for (let offset = 0; offset < line.length; offset += MAX_CHUNK_CHARS) {
        currentStart = index + 1;
        currentLines.push(line.slice(offset, offset + MAX_CHUNK_CHARS));
        flush(index + 1);
      }
      continue;
    }

    if (currentLength + line.length + 1 > MAX_CHUNK_CHARS && currentLines.length > 0) {
      flush(index);
      currentStart = index + 1;
    }
    currentLines.push(line);
    currentLength += line.length + 1;
  }
  flush(lines.length);
  return chunks;
}

function tokenize(value: string): string[] {
  return value
    .replace(/[đĐ]/gu, (letter) => letter === "Đ" ? "D" : "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]{2,}/gu) ?? [];
}

function termFrequencies(text: string): Map<string, number> {
  const frequencies = new Map<string, number>();
  for (const term of tokenize(text)) {
    if (STOP_WORDS.has(term)) continue;
    frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  }
  return frequencies;
}

function rankChunks(chunks: DocumentChunk[], query: string): RetrievedDoc[] {
  const queryTerms = [...new Set(tokenize(query).filter((term) => !STOP_WORDS.has(term)))];
  if (queryTerms.length === 0 || chunks.length === 0) return [];

  const documentFrequency = new Map<string, number>();
  for (const chunk of chunks) {
    for (const term of queryTerms) {
      if (chunk.terms.has(term)) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }
  if (documentFrequency.size === 0) return [];

  const averageLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0) / chunks.length || 1;
  const ranked = chunks.map((chunk) => {
    let weightedScore = 0;
    let totalWeight = 0;
    let matchedTerms = 0;
    for (const term of queryTerms) {
      const frequency = chunk.terms.get(term) ?? 0;
      const inverseFrequency = Math.log(1 + (chunks.length - (documentFrequency.get(term) ?? 0) + 0.5) / ((documentFrequency.get(term) ?? 0) + 0.5));
      totalWeight += inverseFrequency;
      if (frequency === 0) continue;
      matchedTerms += 1;
      const normalizedFrequency = (frequency * 2.2) / (frequency + 1.2 * (0.25 + 0.75 * chunk.length / averageLength));
      weightedScore += inverseFrequency * normalizedFrequency;
    }
    return {
      chunk,
      coverage: matchedTerms / queryTerms.length,
      score: totalWeight > 0 ? weightedScore / totalWeight : 0,
    };
  });

  return ranked
    .filter((result) => result.coverage >= 0.25 && result.score >= 0.08)
    .sort((left, right) => right.score - left.score || left.chunk.path.localeCompare(right.chunk.path) || left.chunk.startLine - right.chunk.startLine)
    .slice(0, MAX_RESULTS)
    .map(({ chunk, score }) => ({
      path: chunk.path,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      hash: chunk.hash,
      text: chunk.text,
      score: Number(score.toFixed(6)),
    }));
}

export async function retrieveDocs(query: string): Promise<RetrievedDoc[]> {
  if (typeof query !== "string" || query.trim().length === 0 || query.length > MAX_QUERY_CHARS) return [];
  const documents = await readAllowlistedDocuments();
  const chunks = documents.flatMap((document) => splitIntoChunks(document.path, document.text));
  return rankChunks(chunks, query);
}