// Prints a compact view of an eval report: node eval/summarize.mjs eval/reports/x.json
import { readFile } from "node:fs/promises";

const report = JSON.parse(await readFile(process.argv[2], "utf8"));
console.log(`status=${report.status} label=${report.label}`);
console.log(JSON.stringify(report.summary));
for (const record of report.records) {
  const checks = record.automaticChecks.map((check) => (check.pass ? "P" : "F")).join("");
  const text = record.output.text.replace(/\s+/g, " ").slice(0, 240);
  console.log(`\n${record.id} [${checks}] ${record.intentCheck.observed} ${Math.round(record.latencyMs)}ms\n  ${text}`);
}
