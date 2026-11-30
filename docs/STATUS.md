# Orbit Desk: status

This file records decisions and progress. It contains no personal data, account
details, plan details, project refs or secrets. Daily records live in Supabase, not Git.

## Stages

| # | Stage | Status |
|---|-------|--------|
| 1 | Setup | Done |
| 2 | Risk tests | Skipped by owner; remaining tests deferred to stage 8 |
| 3 | Foundation | Code built and tested locally; not deployed |
| 4 | Old applications | Dry-run tool built; import not started (waiting for owner's data) |
| 5 | Search and dashboard | Code built and tested locally; not deployed |
| 6 | Application prep | Code built and tested locally |
| 7 | Extension | Code built and tested on saved fake forms; not yet checked on real forms |
| 8 | Daily tasks | Commands and prompts built; no scheduled tasks created |
| 9 | Go-live | Not started |

Each stage starts only when the owner asks. Each stage gets its own branch, tests and pull request.

**Exception (owner's instruction):** stages 3, 5, 6, 7 and 8 were built together on one branch, with one commit per part and one pull request. Nothing was deployed, no scheduled tasks were created and no real data was used.

## Decisions

### Repository and deployment
- The repository is public. Never commit personal data or the Supabase project ref.
- `master` requires pull requests. Claude never merges.
- The `prod` GitHub environment requires the owner's approval. Claude never approves deployments.
- Supabase changes deploy only through the manual GitHub workflow using `prod`. The website deploys through Netlify's link to the repo, with no Netlify token.

### Plans and credentials
- Free plans only. Any paid plan or paid service needs the owner's approval first.
- The Supabase access token is limited to this tool's single project. Claude never asks for it or any other secret in chat; the owner enters secrets in the service's own settings.

### Scheduled tasks
- Use standalone scheduled tasks, each with its own separate environment. Both tasks need this repo.
- **Jobs task:** uses only approved job sites. Links to other sites are saved for the owner to check, not fetched. No connectors.
- **Inbox task:** Gmail and Supabase (`agent-api`) only. The owner will block Gmail's write and attachment tools. A risk test must check whether blocked tools still appear to the task, without calling them.
- Creating, enabling or changing a scheduled task needs the owner's approval.

### Connectors
- Never use Supabase or Netlify connectors, even if present.

### Architecture (stages 3–8)
- **Shared logic** in `supabase/functions/_shared/core/` (pure TypeScript): dedupe keys, statuses, exact answer matching, claim tracing, readiness gate, email matching, ranking and validation. Used by agent-api, the dashboard, the extension and the task commands.
- **Database:** `supabase/migrations/`. Every table has RLS for its owner. Agent functions live in a `private` schema that the API doesn't expose. A guard trigger makes `ready` settable only by the readiness check and approval only by the owner. Manual status changes set a flag that automatic updates respect. History is kept in `application_events`, and document versions can't be changed after they're saved.
- **agent-api** (Edge Function): `X-Agent-Key` → SHA-256 → `agent_keys`, with fixed, validated actions per task. It recomputes dedupe keys, ranking, injection flags, page counts and readiness on the server, so the task can't mark something ready. JWT verification is off for this function only; it uses its own key check.
- **Job selection:** `claim_for_prep` uses `FOR UPDATE SKIP LOCKED` across all open, unprepared, unsubmitted jobs, with requested jobs first. Claims from a failed run are released, and stale claims expire after 6 hours.
- **Closing listings:** a job closes only after two successful board checks in a row don't find it. Failed checks change nothing.
- **Dashboard:** Vite + React + supabase-js, using the publishable key only (secret keys are refused at runtime). A CSP is generated at build time, scoped to the project host. noindex. Email and password sign-in, because hosted email templates can't be changed without custom SMTP. Changing a password checks the current one first, then signs out other sessions.
- **File cleanup:** when its list loads, and when a job page marks a job as applied, the dashboard deletes stored files for submitted applications (`apps/web/src/lib/cleanup.ts`). It uses the owner's session and the Storage API, so it needs no migration and no new task access. Unknown and unsubmitted applications are never touched. Cleanup only runs while the dashboard is open. Tested with mocks only; check deletion against hosted Storage with a harmless file before using real ones.
- **Extension:** MV3. The session is kept in `chrome.storage.session` in the service worker. It fills only after an exact site/board/job-ID match, and the fill engine refuses to click submit buttons.
- **PDFs:** reportlab with embedded DejaVu fonts. Checks cover page limits, extractable text and the employer name. agent-api recounts pages itself.
- **Import:** a dry-run CLI writes outside the repo. Uploading is a separate owner-only RPC under RLS that never replaces existing records.
- **Backups:** a data-only dump, row counts, storage files and checksums, kept outside the repo. The schema is rebuilt from the migrations. A local restore test is included.
- **Checked in official docs (Supabase, 2026-11-30):** default Edge Function secrets (`SUPABASE_DB_URL`, `SUPABASE_SECRET_KEYS`), per-function `verify_jwt = false`, the publishable key is safe in clients, signed upload URLs last 2 hours (fixed), email OTP limits (built-in SMTP sends about 2 emails an hour; one OTP per 60 seconds, valid for 1 hour), the free plan has no downloadable backups, and the `setup-cli` / `db push` / `functions deploy` workflow steps.

## Risk tests

Status key: **Not tested** means it can be tested in stage 2 but hasn't been run.
**Later (stage N)** means it hasn't been run and needs something built by that stage. Record results here
without personal or account details. Limits, prices and permissions must be checked
against current official docs at test time, not assumed.

| Area | Test | Pass condition | Status |
|------|------|----------------|--------|
| Phone alerts | Trigger a scheduled-task success and a deliberate failure | Owner confirms both alerts arrive on their phone, and the failure is distinguishable | Deferred to Stage 8 |
| Phone alerts | Simulate a task not succeeding for 26 hours | Dashboard warning appears; note whether any phone alert fires | Dashboard warning passed locally (fake data); phone alert later (stage 8) |
| Network secrets | Network secret scoped to the Supabase host adds `X-Agent-Key` | `agent-api` accepts the request; key never appears in env vars, logs or transcript | Later (stage 3) |
| Network secrets | Send a request to a different host | Header is not sent to any non-Supabase host | Later (stage 8) |
| Network secrets | Inbox key calls a jobs-only action, and vice versa | Each is refused | Passed locally (handler + local Postgres); live check later (stage 3) |
| Connector removal | Inbox task environment with Gmail write/attachment tools blocked | Record whether blocked tools still appear in the tool list; do not call them | Deferred to Stage 8 |
| Connector removal | Jobs task environment with no connectors | No connector tools available, including Gmail, Supabase and Netlify | Deferred to Stage 8 |
| Connector removal | Inspect each scheduled task's stored connector list | Matches the decisions above exactly | Later (stage 8) |
| Web search | Jobs task searches with no personal data in queries | Queries contain only company/role/country terms; results treated as data | Later (stage 8) |
| Web search | Listing containing hidden instructions | Instructions are ignored and the listing is saved as data | Passed locally for code paths (flagged, saved as data, score unchanged); Claude's own behaviour later (stage 8) |
| PDFs | Generate a CV and cover letter from fake data on Linux with fixed fonts | PDF exists, page counts within limits (CV ≤ 2, letter ≤ 1), text and employer name extractable | Later (stage 8, in the jobs task environment) |
| PDFs | Force a failure (overlong content, missing font) | Document is not marked ready | Passed locally |
| Job feeds | Fetch public Greenhouse, Ashby and Lever feeds from the task environment | Each host reachable under the network policy; response parsed | Later (stage 8) |
| Job feeds | Simulate a failed board check (timeout, 4xx/5xx) | Recorded as an error, not "no jobs"; no jobs closed | Passed locally (mocked feeds) |
| Job feeds | Greenhouse questions endpoint with `questions=true` | Exact wording, type, options and required flag captured | Later (stage 8) |
| Forms | Read a public Ashby and Lever form in the cloud browser | Questions read without entering or submitting anything; record if blocked | Later (stage 8) |
| GitHub deployment | Run the manual Supabase workflow from a non-master branch, then from `master` | On a non-master branch, `prod` blocks the job before it can access secrets. On `master`, it waits for owner approval. No secrets appear in logs | Later (stage 3) |
| GitHub deployment | Netlify build from the repo link | Build succeeds; bundle contains no secrets or personal data | Later (stage 5) |
| Supabase permissions | Signed-out user and a second test user query every table and storage bucket | No rows or files returned (RLS and private storage hold) | Passed locally against a Supabase stub; live check later (stage 3) |
| Supabase permissions | Publishable key only in website/extension builds | Service-role key absent from all builds and tasks | Later (stage 7) |
| Supabase backups | Back up the database and files, then restore to a test target | Restore succeeds and data matches; record what the free plan provides | Passed locally with fake data (database part). Free plan has no downloadable backups (docs). Hosted dump and file download later (stage 3) |
| Sign-in | Sign in with a password on the hosted project, in the dashboard and extension; change the password; try to sign up | Sign-in and the change work without an email; other sessions end; sign-up is refused | Not tested (passed with mocks, except the extension's background call and sign-up) |
| Usage | Measure one full run of each task | Record run time and usage against current plan limits | Later (stage 8) |
| Scheduling | Inbox task runs before jobs task | Ordering holds; jobs task reads inbox run status and counts only | Later (stage 8) |
| Scheduling | Overlapping runs and running a task twice | No duplicates; no job prepared twice | Later (stage 8) |
| Scheduling | Fresh-session environment per run | Task works from a fresh repo copy without local files | Later (stage 8) |

## Test summary (local, fake data)
Run these with `npm test`, `npm run test:db`, `npm run test:backup`, `python3 -m unittest discover -s tools/pdf -p "test_*.py"`, `npm run test:e2e -w apps/web`, `npm run test:e2e -w apps/extension` and `npm run check:secrets`. CI runs the same set on every pull request.

**Tested locally:** shared logic; RLS for signed-out and second users on every table and on storage objects; status guards; every email type; idempotent email events; manual overrides; dedupe and possible duplicates; multi-country jobs; closing rules; job selection (limit, ordering, overlap, carry-over); agent-api key scopes and the readiness gate (made-up facts, missing answers, reversed visa answers, failed or overlong PDFs); board readers with mocked feeds; PDF generation and checks; import dry run and RPC; backup/restore; the dashboard rendering at phone width with the CSP enforced; extension filling on saved fake forms and never submitting; the unpacked extension loading.

**Not tested (needs live services or the owner):** anything on the hosted Supabase project (RLS with two accounts, storage access, signed upload URLs, agent-api requests, password sign-in and password changes); the Netlify build; the extension against the real backend and real forms; live job feeds; scheduled tasks and phone alerts; the Gmail connector; a hosted backup and file download.

**Checked on the hosted project:** the manual workflow ran the three migrations and deployed `agent-api`. A read-only query showed that RLS was on for all 13 tables, signed-out users had no table access, the expected number of policies existed (including four for Storage), and the `documents` bucket was private. Access hasn't been tested with two real accounts.

## Open items
- Third-party GitHub Actions are pinned by major tag, not commit SHA. Consider pinning by SHA before go-live.
- The storage `head`/`read`/sign endpoints in agent-api haven't been tested against hosted Supabase (stage 3).
- The extension's background flow (sign-in, data loading, signed downloads) is untested until stage 3 is deployed.
- Scheduled tasks can't be created with an explicit connector list from a cloud session ("the connectors parameter is not available for this organization"). Each task's connectors must be set and checked another way before stage 8.
