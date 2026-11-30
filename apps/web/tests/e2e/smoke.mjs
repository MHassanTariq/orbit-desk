// Browser smoke test of the built dashboard with FAKE data. Serves dist/ with
// the generated _headers (so the CSP is enforced), mocks the Supabase API,
// and checks the main views render on a phone-sized screen.
// Run: VITE_SUPABASE_URL=https://fake-test-project.supabase.co npm run build && node tests/e2e/smoke.mjs [screenshot-dir]
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import { chromium } from "playwright";

const DIST = new URL("../../dist/", import.meta.url).pathname;
const API = "https://fake-test-project.supabase.co";
const shots = process.argv[2];
const headers = Object.fromEntries(readFileSync(join(DIST, "_headers"), "utf8").split("\n").slice(1).filter((l) => l.includes(":")).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain" };
const server = http.createServer((req, res) => {
  const p = join(DIST, req.url === "/" ? "index.html" : req.url.split("?")[0]);
  const file = existsSync(p) ? p : join(DIST, "index.html");
  res.writeHead(200, { ...headers, "content-type": types[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

const now = Date.now();
const job = (id, title, over = {}) => ({ id, status: "open", dismissed: false, possible_duplicate_of: null, title, company_name: "Fakeco", ranking_score: 60, ranking_reason: "title matches rules", first_seen_at: "2026-11-01", url: "https://jobs.example.test/1", apply_url: "https://jobs.example.test/1/apply", countries: ["NL"], sponsorship: "unknown", sponsorship_evidence: null, sponsorship_checked_at: null, injection_flag: false, ...over });
const apps = [
  { id: "a1", preparation_status: "ready", form_status: "not_started", submission_status: "not_submitted", response_status: "none", submitted_at: null, approved_at: null, requested_at: null, readiness: { problems: [] }, gmail_thread_ids: [], notes: null, job: job("j1", "Backend Engineer") },
  { id: "a2", preparation_status: "needs_input", form_status: "not_started", submission_status: "not_submitted", response_status: "none", submitted_at: null, approved_at: null, requested_at: null, readiness: { problems: ["required answer missing"] }, gmail_thread_ids: [], notes: null, job: job("j2", "Platform Engineer") },
  { id: "a3", preparation_status: "ready", form_status: "filled", submission_status: "submitted", response_status: "none", submitted_at: new Date(now - 5 * 864e5).toISOString(), approved_at: null, requested_at: null, readiness: null, gmail_thread_ids: [], notes: null, job: job("j3", "Data Engineer") },
  { id: "a4", preparation_status: "not_requested", form_status: "not_started", submission_status: "unknown", response_status: "none", submitted_at: null, approved_at: null, requested_at: null, readiness: null, gmail_thread_ids: [], notes: null, job: job("j4", "Old Imported Role") },
];

// One submitted and one unsubmitted application have stored files.
const OWNER = "00000000-0000-4000-8000-000000000001";
const DONE = "00000000-0000-4000-9000-000000000001", OPEN = "00000000-0000-4000-9000-000000000002";
let stored = [`${OWNER}/${DONE}/cv-1.pdf`, `${OWNER}/${DONE}/cover_letter-1.pdf`, `${OWNER}/${OPEN}/cv-1.pdf`];
const removed = [];

const authCalls = [];
const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
await page.route(`${API}/**`, async (route) => {
  const u = new URL(route.request().url());
  const json = (b) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(b) });
  if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (u.pathname === "/auth/v1/token") {
    const b = route.request().postDataJSON();
    authCalls.push(`token:${u.searchParams.get("grant_type")}:${b.password}`);
    if (b.password === "wrong-password") return route.fulfill({ status: 400, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }) });
    return json({ access_token: "fake.header.payload", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "fake", user: { id: OWNER, email: "owner@example.test", aud: "authenticated" } });
  }
  if (u.pathname === "/auth/v1/logout") { authCalls.push(`logout:${u.searchParams.get("scope")}`); return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } }); }
  if (u.pathname === "/auth/v1/user" && route.request().method() === "PUT") authCalls.push(`update:${route.request().postDataJSON().password}`);
  if (u.pathname.startsWith("/auth/v1/user")) return json({ id: "00000000-0000-4000-8000-000000000001", email: "owner@example.test", aud: "authenticated", role: "authenticated" });
  if (u.pathname === "/storage/v1/object/list/documents") {
    const { prefix } = route.request().postDataJSON();
    if (prefix === OWNER) return json([...new Set(stored.map((p) => p.split("/")[1]))].map((name) => ({ name, id: null })));
    return json(stored.filter((p) => p.startsWith(`${prefix}/`)).map((p) => ({ name: p.split("/")[2], id: "file-id" })));
  }
  if (u.pathname === "/storage/v1/object/documents" && route.request().method() === "DELETE") {
    const { prefixes } = route.request().postDataJSON();
    removed.push(...prefixes);
    stored = stored.filter((p) => !prefixes.includes(p));
    return json(prefixes.map((name) => ({ name })));
  }
  if (u.pathname === "/rest/v1/applications" && u.searchParams.get("submission_status") === "eq.submitted") return json(u.searchParams.get("id").includes(DONE) ? [{ id: DONE }] : []);
  if (u.pathname === "/rest/v1/applications") return json(apps);
  if (u.pathname === "/rest/v1/runs") return json([{ task: "inbox", status: "succeeded", started_at: new Date(now - 3600e3).toISOString(), finished_at: new Date(now - 3500e3).toISOString() }, { task: "jobs", status: "failed", started_at: new Date(now - 30 * 3600e3).toISOString(), finished_at: null, error: "fake board error" }]);
  return json([]);
});
// A fake signed-in session (never a real token), except in the sign-in test.
await page.addInitScript(() => {
  if (sessionStorage.getItem("no-fake-session")) return;
  const exp = Math.floor(Date.now() / 1000) + 3600;
  localStorage.setItem("sb-fake-test-project-auth-token", JSON.stringify({ access_token: "fake.header.payload", token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "fake", user: { id: "00000000-0000-4000-8000-000000000001", email: "owner@example.test", aud: "authenticated" } }));
});

const check = async (hash, expectText) => {
  await page.goto(`${base}/${hash}`);
  await page.getByText(expectText).first().waitFor({ timeout: 5000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) throw new Error(`${hash}: horizontal scroll on a phone screen`);
  if (shots) await page.screenshot({ path: join(shots, `${hash.replace(/[#/]/g, "") || "home"}.png`), fullPage: true });
};
try {
  await check("#/apply", "Backend Engineer");
  if (await page.getByText("Old Imported Role").count()) throw new Error("unknown submission shown in Apply Now");
  if (!(await page.getByText("The jobs task has never succeeded").count())) throw new Error("26-hour warning missing");
  for (let i = 0; i < 50 && removed.length < 2; i++) await page.waitForTimeout(100);
  await page.waitForTimeout(300);
  if (stored.join() !== `${OWNER}/${OPEN}/cv-1.pdf`) throw new Error("file cleanup left or removed the wrong files: " + stored.join());
  if (await page.getByText("File cleanup failed").count()) throw new Error("file cleanup reported an error");
  await check("#/applied", "Data Engineer");
  await check("#/checking", "Old Imported Role");
  await check("#/settings", "Task keys");

  // Change password: the current one is checked first, then other sessions end.
  const change = async (current) => {
    await page.getByLabel("Current password").fill(current);
    await page.getByLabel("New password (at least").fill("new-fake-password");
    await page.getByLabel("New password again").fill("new-fake-password");
    await page.getByRole("button", { name: "Change password" }).click();
  };
  await change("wrong-password");
  await page.getByText("Your current password is wrong.").waitFor({ timeout: 5000 });
  if (authCalls.some((c) => c.startsWith("update:"))) throw new Error("password changed without the current one");
  authCalls.length = 0;
  await change("old-fake-password");
  await page.getByText("Password changed. Your other sessions").waitFor({ timeout: 5000 });
  if (authCalls.join() !== "token:password:old-fake-password,update:new-fake-password,logout:others") throw new Error("wrong password change calls: " + authCalls.join());

  // Sign in from signed out: the password isn't kept in browser storage.
  await page.evaluate(() => { localStorage.clear(); sessionStorage.setItem("no-fake-session", "1"); });
  await page.goto("about:blank");
  await page.goto(`${base}/#/apply`);
  await page.getByLabel("Email").fill("owner@example.test");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("Invalid login credentials").waitFor({ timeout: 5000 });
  await page.getByLabel("Password").fill("old-fake-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("Backend Engineer").first().waitFor({ timeout: 5000 });
  if (await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes("fake-password"))) throw new Error("password found in browser storage");

  const robots = await page.locator('meta[name="robots"]').getAttribute("content");
  if (robots !== "noindex, nofollow") throw new Error("noindex missing");
  const csp = errors.filter((e) => /Content Security Policy|CSP/i.test(e));
  if (csp.length) throw new Error("CSP violations: " + csp.join("; "));
  console.log("web smoke: ok");
} catch (e) {
  console.error("web smoke: FAILED", e.message, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
