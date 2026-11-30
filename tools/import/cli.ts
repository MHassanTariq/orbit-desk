#!/usr/bin/env node
// node tools/import/cli.ts --in <export.json|csv> --map <mapping.json> --out <folder outside the repo>
import { readFileSync, writeFileSync, mkdirSync, realpathSync, existsSync } from "node:fs";
import { resolve, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { dryRun, parseCsv, reportMarkdown } from "./import.ts";

const REPO = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), "../.."));
const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  if (i < 0 || !process.argv[i + 1]) throw new Error(`--${n} is required`);
  return process.argv[i + 1];
};
export function insideRepo(p: string): boolean {
  const abs = existsSync(p) ? realpathSync(p) : resolve(p);
  return abs === REPO || abs.startsWith(REPO + sep);
}

try {
  const input = arg("in"), mapFile = arg("map"), out = arg("out");
  // Private data must stay outside the repo folder.
  for (const p of [input, out]) if (insideRepo(p)) throw new Error(`${p} is inside the repo; keep private files outside it`);
  const text = readFileSync(input, "utf8");
  const rows = input.toLowerCase().endsWith(".csv") ? parseCsv(text) : JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error("input must be a JSON array or a CSV file");
  const { records, report } = dryRun(rows, JSON.parse(readFileSync(mapFile, "utf8")));
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, "import-payload.json"), JSON.stringify(records, null, 2));
  writeFileSync(resolve(out, "import-report.md"), reportMarkdown(report));
  // Counts only on screen.
  console.log(JSON.stringify({ rows: report.total, ready: report.ready, skipped: report.skipped.length, duplicates_in_file: report.duplicates_in_file.length, unknown_submission: report.unknown_submission, out }));
} catch (e: any) {
  console.error(String(e?.message || e));
  process.exit(1);
}
