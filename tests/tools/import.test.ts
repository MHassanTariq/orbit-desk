import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dryRun, parseCsv, siteFromUrl } from "../../tools/import/import.ts";

const map = JSON.parse(readFileSync("tools/import/mapping.example.json", "utf8"));
const rows = [
  { company: "Fakeco", role: "Backend Engineer", link: "https://boards.greenhouse.io/fakeco/jobs/123?gh_src=x", location: "Berlin", applied_on: "2026-02-01", status: "Applied" },
  { company: "Fakeco", role: "Backend Engineer", link: "https://boards.greenhouse.io/fakeco/jobs/123", location: "Berlin", status: "applied" },
  { company: "Samplesoft", role: "Data Engineer", link: "https://jobs.lever.co/samplesoft/0e6f1d9a-1111-4222-8333-444455556666/apply", location: "London / Amsterdam", status: "maybe sent?" },
  { company: "Nolinkco", role: "Engineer", link: "", status: "applied" },
  { company: "Otherco", role: "Engineer", link: "https://careers.example.test/jobs/9", location: "Remote", status: "interview" },
];

describe("import dry run", () => {
  it("dedupes, maps statuses and marks unclear submissions unknown", () => {
    const { records, report } = dryRun(rows, map);
    expect(report).toMatchObject({ total: 5, ready: 3, unknown_submission: 1, unknown_status_values: ["maybe sent?"] });
    expect(report.duplicates_in_file).toEqual([{ row: 2, same_as_row: 1 }]);
    expect(report.skipped).toEqual([{ row: 4, reason: "missing url" }]);
    expect(records.map((r) => [r.dedupe_key, r.submission_status, r.response_status])).toEqual([
      ["greenhouse:fakeco:123", "submitted", "none"],
      ["lever:samplesoft:0e6f1d9a-1111-4222-8333-444455556666", "unknown", "none"],
      ["url:https://careers.example.test/jobs/9", "submitted", "moved_ahead"],
    ]);
    expect(records[1].countries).toEqual(["GB", "NL"]);
    expect(report.needs_input).toContainEqual({ row: 5, missing: ["country", "applied date"] });
  });
  it("parses quoted CSV", () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\n')).toEqual([{ a: "x, y", b: 'he said "hi"' }]);
  });
  it("reads site, board and id from known job-site URLs", () => {
    expect(siteFromUrl("https://jobs.ashbyhq.com/fakeco/0e6f1d9a-1111-4222-8333-444455556666")).toEqual({ site: "ashby", board: "fakeco", external_id: "0e6f1d9a-1111-4222-8333-444455556666" });
  });
  it("CLI refuses to read or write private files inside the repo", () => {
    const run = (args: string[]) => {
      try { execFileSync("node", ["tools/import/cli.ts", ...args], { stdio: "pipe" }); return "ok"; } catch (e: any) { return String(e.stderr); }
    };
    const d = mkdtempSync(join(tmpdir(), "orbit-import-test-"));
    const input = join(d, "rows.json");
    writeFileSync(input, JSON.stringify(rows));
    expect(run(["--in", input, "--map", "tools/import/mapping.example.json", "--out", "private-out"])).toContain("inside the repo");
    expect(existsSync("private-out")).toBe(false);
    expect(run(["--in", input, "--map", "tools/import/mapping.example.json", "--out", join(d, "out")])).toBe("ok");
    expect(readFileSync(join(d, "out", "import-report.md"), "utf8")).toContain("Nothing has been uploaded");
  });
});
