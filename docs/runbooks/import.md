# Old-data import runbook (stage 4)

1. Keep your export (JSON array or CSV) and notes **outside the repo**, e.g. `~/orbit-private/`.
2. Copy `tools/import/mapping.example.json` to that folder and edit it: map your column names, and map each of your status values. Any status you don't map becomes *submission unknown*. Those never appear in Apply Now; they show in Needs checking for you to decide.
3. Dry run:
   ```bash
   node tools/import/cli.ts --in ~/orbit-private/jobs.json --map ~/orbit-private/mapping.json --out ~/orbit-private/import-dry-run
   ```
   The tool refuses paths inside the repo and never uploads anything.
4. Read `import-report.md`: skipped rows, duplicates, unmapped statuses and missing fields.
5. When you approve it: dashboard → Settings → *Import old applications* → choose `import-payload.json`, tick the approval box, Import. Records already in Orbit Desk are never replaced.
