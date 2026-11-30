# Setup runbook

Do these in order. Menu names were written from the services' docs and memory and may have moved; if one differs, look for the same setting nearby. Nothing here should ever be pasted into a chat, an issue
or a commit: enter secrets only in each service's own settings.

## 1. Merge the code
Review and merge the pull request into `master`.

## 2. Supabase: auth settings (dashboard)
In this tool's Supabase project (check the project name before every change):
1. **Authentication → Sign In / Providers**: turn off *Allow new users to sign up*. Keep *Email* enabled.
2. **Authentication → Users → Add user → Create new user**: enter your email and a long, unique password (at least 12 characters), and turn on *Auto Confirm User*. Save the password in your password manager. If *Password settings* has a minimum length, set it to 12 or more.
3. **Authentication → URL Configuration**: set *Site URL* to your Netlify site URL (after step 5).

Signing in and changing your password don't normally send emails. Email templates can't be edited here without custom SMTP, and the built-in service only emails members of the project's team (about 2 an hour), so the app doesn't offer password resets by email.

**Don't delete a user to reset a forgotten password.** That also deletes their database records. Ask Claude for a safe way to reset it instead.

## 3. GitHub: `prod` environment secrets
**Repo → Settings → Environments → prod**:
1. *Deployment branches and tags*: allow `master` only. Keep *Required reviewers* = you.
2. *Environment secrets*: add `SUPABASE_ACCESS_TOKEN` (the token limited to this project), `SUPABASE_DB_PASSWORD` (the project's database password) and `SUPABASE_PROJECT_ID` (the project ref).

## 4. Deploy the database and agent-api
**Actions → Deploy Supabase → Run workflow** on `master`:
1. `migrations-dry-run`: approve, then read the log. It should list three migrations.
2. `migrations`: approve. This creates the tables, RLS, private bucket and functions.
3. `functions`: approve. This deploys `agent-api` (JWT check off; it uses its own hashed keys).

## 5. Netlify
In the Netlify site that's linked to this repo:
1. **Site configuration → Environment variables**: `VITE_SUPABASE_URL` (the project URL) and `VITE_SUPABASE_PUBLISHABLE_KEY` (the *publishable* key, never the secret key).
2. Trigger a deploy. `netlify.toml` builds `apps/web` and refuses to publish if the scanner finds a secret.
3. Open the site and sign in with your email and password.

## 6. Fill in Settings (dashboard)
Countries, title rules, sponsorship needs per country, blocked companies, daily limit and inbox start date. Then add career facts (tick *Confirmed* only when accurate) and saved answers (right-to-work, sponsorship, salary and legal answers need a country and your approval).

## 7. Extension
1. On your computer: `npm ci && npm run build -w apps/extension`.
2. Chrome → `chrome://extensions` → *Developer mode* → *Load unpacked* → `apps/extension/dist`.
3. Extension *Options*: the project URL and the publishable key. Then sign in from the popup with your email and password.

## 8. Old applications (stage 4, later)
Keep your export outside the repo. See [import.md](import.md).

## 9. Scheduled tasks (stage 8, later)
Ask Claude to prepare these. It needs your approval for each: two cloud environments, task keys, network secrets and the tasks themselves. See [daily-tasks.md](daily-tasks.md). The deferred stage 2 risk tests run then.

## 10. Backups
Monthly, and before any risky change: [backup-restore.md](backup-restore.md).

## 11. Adding another person
1. **First, with no real data in the new account**, check both accounts on the live project: neither can see or change the other's rows or files.
2. Create their user as in step 2. They choose their own password in **Settings → Change password**.
3. They fill in their own Settings, career facts and answers, and use the extension in their own Chrome profile.
4. They create their own inbox and jobs keys while signed in to their own account. Set up separate tasks, environments and Gmail access for them, preferably on their own Claude account. Check that their plan supports this. Never put two inboxes in one task.

Tell them first: the Supabase project admin can see everyone's data, backups include everyone's data, and all accounts share the project's limits.
