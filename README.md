# orbit-desk

A personal tool for tracking and preparing job applications. Single user. **This repo is public: never commit personal data or secrets.**

| Folder | What |
|---|---|
| `supabase/migrations` | Schema, RLS, private storage, agent SQL functions |
| `supabase/functions/agent-api` | Edge Function for scheduled tasks (fixed actions, hashed keys) |
| `supabase/functions/_shared/core` | Shared logic (dedupe, statuses, answers, claims, readiness, ranking) |
| `apps/web` | Private dashboard (Netlify) |
| `apps/extension` | Chrome extension (MV3, unpacked). Fills forms, never submits |
| `tasks` | Task commands (`node tasks/cli.ts help`) and scheduled-task prompts |
| `tools/pdf` | CV / cover letter PDFs with fixed fonts and checks |
| `tools/import` | Old-data import (dry run only) |
| `scripts` | DB tests, backup / restore, secrets scanner |
| `docs` | Brief, status and runbooks |

Start with [docs/runbooks/setup.md](docs/runbooks/setup.md). Tests: see *Test summary* in [docs/STATUS.md](docs/STATUS.md).
