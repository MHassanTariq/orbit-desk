# Orbit Desk: status

This file records decisions and progress. It contains no personal data, account
details, plan details, project refs or secrets. Daily records live in Supabase, not Git.

## Stages

| # | Stage | Status |
|---|-------|--------|
| 1 | Setup | Done |
| 2 | Risk tests | Not started (waiting for owner) |
| 3 | Foundation | Not started |
| 4 | Old applications | Not started |
| 5 | Search and dashboard | Not started |
| 6 | Application prep | Not started |
| 7 | Extension | Not started |
| 8 | Daily tasks | Not started |
| 9 | Go-live | Not started |

Each stage starts only when the owner asks. Each stage gets its own branch, tests and pull request.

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

## Risk tests to run (stage 2)

Status key: **not tested** until a test has actually been run. Record results here
without personal or account details. Limits, prices and permissions must be checked
against current official docs at test time, not assumed.

| Area | Test | Pass condition | Status |
|------|------|----------------|--------|
| Phone alerts | Trigger a scheduled-task success and a deliberate failure | Owner confirms both alerts arrive on their phone, and the failure is distinguishable | Not tested |
| Phone alerts | Simulate a task not succeeding for 26 hours | Dashboard warning appears; note whether any phone alert fires | Not tested |
| Network secrets | Network secret scoped to the Supabase host adds `X-Agent-Key` | `agent-api` accepts the request; key never appears in env vars, logs or transcript | Not tested |
| Network secrets | Send a request to a different host | Header is not sent to any non-Supabase host | Not tested |
| Network secrets | Inbox key calls a jobs-only action, and vice versa | Each is refused | Not tested |
| Connector removal | Inbox task environment with Gmail write/attachment tools blocked | Record whether blocked tools still appear in the tool list; do not call them | Not tested |
| Connector removal | Jobs task environment with no connectors | No connector tools available, including Gmail, Supabase and Netlify | Not tested |
| Connector removal | Inspect each scheduled task's stored connector list | Matches the decisions above exactly | Not tested |
| Web search | Jobs task searches with no personal data in queries | Queries contain only company/role/country terms; results treated as data | Not tested |
| Web search | Listing containing hidden instructions | Instructions are ignored and the listing is saved as data | Not tested |
| PDFs | Generate a CV and cover letter from fake data on Linux with fixed fonts | PDF exists, page counts within limits (CV ≤ 2, letter ≤ 1), text and employer name extractable | Not tested |
| PDFs | Force a failure (overlong content, missing font) | Document is not marked ready | Not tested |
| Job feeds | Fetch public Greenhouse, Ashby and Lever feeds from the task environment | Each host reachable under the network policy; response parsed | Not tested |
| Job feeds | Simulate a failed board check (timeout, 4xx/5xx) | Recorded as an error, not "no jobs"; no jobs closed | Not tested |
| Job feeds | Greenhouse questions endpoint with `questions=true` | Exact wording, type, options and required flag captured | Not tested |
| Forms | Read a public Ashby and Lever form in the cloud browser | Questions read without entering or submitting anything; record if blocked | Not tested |
| GitHub deployment | Run the manual Supabase workflow on a branch | Waits for `prod` approval; no secrets printed in logs | Not tested |
| GitHub deployment | Netlify build from the repo link | Build succeeds; bundle contains no secrets or personal data | Not tested |
| Supabase permissions | Signed-out user and a second test user query every table and storage bucket | No rows or files returned (RLS and private storage hold) | Not tested |
| Supabase permissions | Publishable key only in website/extension builds | Service-role key absent from all builds and tasks | Not tested |
| Supabase backups | Back up the database and files, then restore to a test target | Restore succeeds and data matches; record what the free plan provides | Not tested |
| Supabase email limits | Check Auth email sending limits for one-time codes | Limits confirmed from official docs and a real sign-in works within them | Not tested |
| Usage | Measure one full run of each task | Record run time and usage against current plan limits | Not tested |
| Scheduling | Inbox task runs before jobs task | Ordering holds; jobs task reads inbox run status and counts only | Not tested |
| Scheduling | Overlapping runs and running a task twice | No duplicates; no job prepared twice | Not tested |
| Scheduling | Fresh-session environment per run | Task works from a fresh repo copy without local files | Not tested |

## Open items
- None recorded yet.
