# Orbit Desk: project brief

## Goal
Help the owner find and prepare relevant applications with less repetitive work, without duplicate applications or made-up claims. It starts with one user. Others can be added later with separate accounts.

## How it fits together
- **Claude scheduled tasks:** an inbox task and a jobs task.
- **Supabase:** database, private files, sign-in and Edge Functions. This is the main record. Each scheduled run may start from a fresh copy of the repo, so don't rely on local files.
- **Netlify:** private React + TypeScript dashboard.
- **GitHub:** public repo, with no personal data, for the website, extension, shared code, database migrations, Edge Functions and tests.
- **Chrome extension:** Manifest V3, installed unpacked. It fills forms but never submits them.

Use code for repeatable work, such as fetching jobs, checking for duplicates, updating statuses and checking documents. Use Claude to research companies, judge fit, classify emails and write drafts.

## Inbox task: daily, before the jobs task
1. On the first run, search application emails from the start date returned by `agent-api`. I'll set that date in Settings. After that, start from the last successful sync with a two-day overlap. Read every page of results. Only move the sync point forward once everything is saved.
2. Search using employer names, job-site senders and application terms. Open only likely matches.
3. Classify each email as a confirmation, rejection, next step, offer, action needed, or unrelated. Match it using the thread, sender, company and role.
4. A confirmation means **submitted**, but the job stays in Applied. Interviews, assessments that move me forward, and offers mean **moved ahead**. Requests for more information mean **action needed**. Send unclear matches to **Needs checking**.
5. Flag suspicious recruiter emails. Never open their links or attachments.
6. Save the Gmail message and thread IDs, sender, date, type, confidence and a short excerpt. Don't save full emails. If the same email is processed twice, nothing should be duplicated.

## Jobs task: daily, after the inbox task
1. Read my countries and search rules from Settings in Supabase, not Google Sheets.
2. Check saved company boards using public job feeds such as Greenhouse, Ashby and Lever. Extend the reference code to other job sites where it's reliable.
3. Research about 20 companies a day, rotating through my countries. Save why each is relevant, with a source. If a job site isn't supported, save a link for me to check.
4. Save every matching job and explain its ranking. Keep every location for multi-country jobs. Show the evidence for sponsorship and the date it was checked. Recheck visa and salary rules against official sources before using them to filter jobs.
5. Choose up to 10 jobs from **all** open, unprepared matches, not just today's. Jobs I request go first and count towards the 10. Skip dismissed jobs and applications that are submitted or have an unknown submission status. Prevent overlapping runs from preparing the same job twice.
6. Prepare a tailored CV, cover letter, any other documents needed, and answers. Save after each job so one failure doesn't lose the others.
7. Finish with a summary covering both tasks.

A failed board check is an error, **not** "no jobs found". Close a listing only after two successful checks in a row don't find it. A job that misses today's limit must still be available tomorrow.

## Application questions
- **Greenhouse:** get them from `GET /v1/boards/{board}/jobs/{id}?questions=true`.
- **Ashby and Lever:** their public job APIs don't include custom questions. Test reading the public form in the cloud browser without entering or submitting anything. If that fails, the extension captures the questions when I open the form.
- Save each question's exact wording, type, options and whether it's required. Never invent questions that couldn't be read.

## Duplicates
- Build a stable key from the job site, board and external job ID. If there's no ID, use the cleaned-up job URL. Make it unique for each user.
- If company, title and country match but the key differs, flag a **possible duplicate**. Don't delete it automatically.
- Don't skip a whole company just because I've applied there before.

## Data
Suggested tables: `settings`, `companies`, `jobs`, `applications`, `documents`, `questions`, `answers`, `career_facts`, `email_events`, `application_events` and `runs`. Every user-owned row needs an owner ID. Keep a history of status changes and document versions.

Keep these statuses separate:
- **Preparation:** `not_requested | queued | preparing | needs_input | ready | error`
- **Form:** `not_started | partial | filled`
- **Submission:** `not_submitted | submitted | unknown`
- **Response:** `none | action_needed | moved_ahead | rejected`

## Task access to Supabase
- Use a small `agent-api` Edge Function with fixed, validated actions. Don't allow raw SQL, deletes, approvals, or changes to settings or career facts.
- Use separate keys. The inbox key can read only the job details needed for matching, and can save email events and status updates. The jobs key can read settings, jobs, career facts and approved answers, and can save jobs, drafts and run results. For the combined summary, it can read the inbox task's run status and counts, but not emails. Each key can also record its own runs.
- Upload files through short-lived URLs that work for one application only.
- Use network secrets limited to the Supabase host, not environment variables. Store only hashes of these keys in Supabase.
- Never use Supabase or Netlify connectors, for setup or daily tasks. Use a manual GitHub workflow for Supabase deployments, with a Supabase token limited to this project. Deploy the website through Netlify's link to the repo. Daily tasks use only `agent-api`, with the `X-Agent-Key` header added by a network secret.

## Dashboard
- **Apply Now:** all open, unsubmitted jobs, old and new. Filters: ready, needs input and not prepared. Actions: Prepare, Approve, Open application and Dismiss.
- **Applied:** submitted, with no response yet. Show the date and days waiting. The job page keeps the document record, but not the files.
- **Responded:** All, Moved ahead, Rejected and Action needed. Show the short email excerpt, Gmail link, history and a way to correct the status.
- **Needs checking:** unknown submissions, unclear emails and possible duplicates. Keep this separate from the three main tabs. Unknown submissions never appear in Apply Now.
- **Settings:** countries, roles, salary and sponsorship rules, blocked companies, daily limit (10), career facts, saved answers, storage use and data export.
- Each job page shows its link, fit, documents, questions and answers, with copy and download buttons.
- Show each task's last result, and a warning if either hasn't succeeded for 26 hours. "Prepare" adds a job to the next run; don't promise instant results.
- Sign in with an email and password, with public sign-ups turned off. Create each account by hand. Never store passwords. Settings has a Change password option that checks the current one and signs out other sessions.
- Each person has their own account, data, files, settings, career facts, task keys, daily tasks and Gmail access. Never share a task or key, or put two people's inboxes in one task. Test access on the live project with two accounts before a second person adds real data.
- Add a strict content security policy and `noindex`. Make it work on phones.

## File cleanup
- Once an application is **submitted**, permanently delete all its stored files, however it was marked: in the dashboard, in the extension or by a Gmail confirmation. Keep the database records, including the job, statuses, answers and history, so duplicates are still caught. Never delete files for `unknown` or unsubmitted applications.
- The signed-in dashboard does this through the Storage API, on each list load and when a job is marked as applied there. `agent-api` still has no delete action.

## Chrome extension
1. I approve an application and open its form. Match the site, board and job ID **exactly**; if they don't match, don't fill anything.
2. When I click Fill, use approved answers and attach approved PDFs. Then read the form back and show each field as **filled**, **needs you** or **failed**.
3. Save new questions. Reuse an answer automatically only if the question is an exact match, non-sensitive and already approved.
4. I handle CAPTCHAs, review the form and click Submit. If a page looks like a confirmation, ask me whether I submitted it. A Gmail confirmation can add evidence.

- Build Greenhouse first, then Ashby, then Lever, including supported embedded forms. Use copy and download buttons on other sites.
- Sign in with the same email and password as the dashboard. Never store the password. Keep the sign-in session away from page scripts. Recheck the tab, frame, URL and job before each fill.
- Download PDFs through short-lived links. Attach them using `File` and `DataTransfer`, then confirm the filename on the form. Offer manual upload if that fails.
- Never use loose matching for short answers. For example, "No" must never match "Non-binary".

## Documents
- Save confirmed CV facts with IDs. Drafts must link each claim to those IDs. Reject unknown IDs, and flag unsupported employers, dates, numbers and skills. An ID alone doesn't prove that a sentence is accurate.
- Create PDFs on Linux with fixed fonts. CVs can be up to two pages and cover letters one. Check that the PDF was created, its page count, its text and the employer name. Any failure must stop it being marked ready.
- Don't turn old skill ratings into years of experience. Calculate years from confirmed dates instead of copying "six years".

## Old data
I'll share my old application data and private notes at Message 4. Never commit them. Do a dry run first, and don't upload anything to Supabase until I approve the import report. If it's unclear whether an application was submitted, mark its submission `unknown`.

## Reference code
Review and test this code before reusing it. Some imports may be missing because files with personal data were left out. Known problems:
- In the old selection code (not uploaded), jobs that missed the daily limit could be lost. Don't repeat this.
- Failed board checks can look like empty boards. SmartRecruiters fetches only its first 100 jobs and 12 descriptions per board.
- Multi-country jobs can lose countries, and some sponsor matches are too loose.
- The old title filters exclude mobile and ML jobs. Make these rules editable in Settings instead of copying them.
- Native dropdowns may not be filled, and some upload fields or Ashby location fields can be missed. Lever can choose the first location when none matches.
- `preflight.js` can miss custom required fields, so it can't prove that a form is complete.
- `formlib.js` can attach files using `DataTransfer`, but test this on each job site.

## Done means
- Running either task twice doesn't create duplicates. Overlapping runs don't prepare the same job twice, and a failed board check doesn't close jobs.
- Signed-out users and a second test user can't see any data. Each task key is refused when it tries the other task's actions.
- Tests cover every email type, two jobs at one company, manual corrections, and hidden instructions in emails and listings.
- Made-up facts, missing required answers, reversed visa answers and failed PDFs all stop an application being marked ready.
- The extension is tested on saved Greenhouse, Ashby and Lever forms, then checked on real forms while I watch. Tests prove that it never clicks Submit.
- Git history, the website build and the extension contain no personal data or secret keys.
- A backup of the database **and** files has been restored successfully.
- The daily summary matches Supabase, and task failures are visible. We've tested whether alerts reach my phone.
