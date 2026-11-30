# Daily tasks runbook

Two scheduled tasks, each in its own cloud environment, running a prompt
from `tasks/prompts/`. Creating, enabling or changing them needs the
owner's approval.

| | Inbox task | Jobs task |
|---|---|---|
| Runs | daily, first | daily, after the inbox task finishes |
| Prompt | `tasks/prompts/inbox.md` | `tasks/prompts/jobs.md` |
| Connectors | Gmail only (write and attachment tools blocked) | none |
| Network | the Supabase host | the Supabase host, the public job feeds, web search |
| Key | inbox key | jobs key |

Each person needs their own pair of tasks, environments and keys. Create
the keys while signed in to that person's account, because a key only
reaches the data of the account that created it.

## Keys and network secrets
1. Dashboard → Settings → *Task keys* → **New inbox key**. The key is shown once.
2. In the inbox environment's settings, add a **network secret**: host = your Supabase project host, header `X-Agent-Key`, value = the key. Then click *I've stored it*. Don't put the key in an environment variable or a chat.
3. Repeat for the jobs key in the jobs environment.
4. In each environment, set the variable `ORBIT_API_URL` to `https://<project host>/functions/v1/agent-api`. This isn't a secret, but keep it out of Git because it contains the project ref.
5. To rotate a key: create a new one, update the network secret, then *Revoke* the old one.

## What agent-api allows
- Both keys: `run.start`, `run.finish` (their own runs only).
- Inbox key: `inbox.sync_state`, `inbox.candidates`, `inbox.save_events`, `inbox.advance_sync`.
- Jobs key: `jobs.settings`, `jobs.inbox_status` (status and counts only), `jobs.companies`, `jobs.save_companies`, `jobs.save_jobs`, `jobs.board_check`, `jobs.claim`, `jobs.context`, `jobs.save_questions`, `jobs.upload_url`, `jobs.save_draft`, `jobs.prep_error`.
- There is no raw SQL, delete, approve, settings or career-fact action. Each key is refused for the other task's actions (tested).

## Commands
`node tasks/cli.ts help` lists them. All print JSON and never print keys.

## When something fails
- The dashboard shows each task's last result and warns after 26 hours without a success.
- A failed board check is recorded as an error and never closes jobs.
- A failed jobs run releases its claimed jobs so the next run can pick them up.
- Phone alerts for task failures haven't been tested yet (deferred to stage 8).
