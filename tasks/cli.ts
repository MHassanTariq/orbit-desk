#!/usr/bin/env node
// Commands for the scheduled tasks. Run with: node tasks/cli.ts <command> ...
// Prints JSON. Never prints keys (it never has one).
import { readFileSync } from "node:fs";
import { apiUrl, makeCaller } from "./lib/api.ts";
import { checkBoards } from "./jobs/check-boards.ts";
import { greenhouseQuestions } from "./lib/boards.ts";
import { uploadPdf } from "./jobs/upload.ts";
import { saveDraft } from "./jobs/draft.ts";
import { saveEmails } from "./inbox/save.ts";

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const need = (name: string) => {
  const v = flag(name);
  if (!v) throw new Error(`--${name} is required`);
  return v;
};
const readInput = (src?: string) => (src ? JSON.parse(src === "-" ? readFileSync(0, "utf8") : readFileSync(src, "utf8")) : {});

const HELP = `Usage: node tasks/cli.ts <command>
  call <action> [input.json | -]              Call one agent-api action
  inbox:save --run <run_id> --input <classified.json>   Match, excerpt and save classified emails
  jobs:check-boards --run <run_id> [--only site:board,...]
  jobs:gh-questions --job <job_id> --board <slug> --id <greenhouse id>
  jobs:upload --run <run_id> --app <application_id> --kind cv|cover_letter|other --file <pdf>
  jobs:draft --run <run_id> --app <application_id> --input <draft.json>
             draft.json: {country, documents:[{kind, content}], answers:[...]} (see tools/pdf/fixtures)
Actions: run.start, run.finish, inbox.*, jobs.* (see docs/runbooks/daily-tasks.md)`;

async function main() {
  if (!cmd || cmd === "help" || cmd === "--help") return console.log(HELP);
  const call = makeCaller(apiUrl());
  let out: unknown;
  switch (cmd) {
    case "call":
      out = await call(need0(rest[0]), readInput(rest[1]));
      break;
    case "inbox:save":
      out = await saveEmails(call, need("run"), readInput(need("input")));
      break;
    case "jobs:check-boards":
      out = await checkBoards(call, need("run"), { only: flag("only")?.split(",").map((s) => s.toLowerCase()) });
      break;
    case "jobs:gh-questions": {
      const r = await greenhouseQuestions(need("board"), need("id"));
      if (!r.ok) throw new Error(`questions not read: ${r.error}`);
      out = await call("jobs.save_questions", { job_id: need("job"), questions: r.questions });
      break;
    }
    case "jobs:upload":
      out = await uploadPdf(call, need("run"), need("app"), need("kind"), need("file"));
      break;
    case "jobs:draft":
      out = await saveDraft(call, need("run"), need("app"), readInput(need("input")));
      break;
    default:
      throw new Error(`unknown command ${cmd}\n${HELP}`);
  }
  console.log(JSON.stringify(out, null, 2));
}
function need0(v?: string) {
  if (!v) throw new Error("action is required");
  return v;
}

main().catch((e) => {
  console.error(String(e?.message || e));
  process.exit(1);
});
