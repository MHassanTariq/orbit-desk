// Extension tests on saved FAKE Greenhouse, Ashby and Lever forms in headless
// Chromium. Proves: exact job matching, field states, exact option matching,
// file attach via DataTransfer, demographic fields left alone, and that
// nothing is ever submitted. Also loads the unpacked extension.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const HERE = new URL(".", import.meta.url).pathname;
const FIX = join(HERE, "../fixtures");
const DIST = join(HERE, "../../dist");
const FILL = readFileSync(join(DIST, "fill.js"), "utf8");
const PDF_B64 = Buffer.from("%PDF-1.4\n% fake test pdf\n%%EOF").toString("base64");
const UUID = "0e6f1d9a-1111-4222-8333-444455556666";
let failures = 0;
const ok = (cond, name) => { console.log(`${cond ? "  ✓" : "  ✗"} ${name}`); if (!cond) failures++; };

const browser = await chromium.launch();
async function open(url, fixture) {
  const page = await browser.newPage();
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/_guard.js") return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(FIX, "_guard.js"), "utf8") });
    if (route.request().url() === url) return route.fulfill({ contentType: "text/html", body: readFileSync(join(FIX, fixture), "utf8") });
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(url);
  await page.addScriptTag({ content: FILL });
  return page;
}
const fill = (page, plan) => page.evaluate((p) => window.__orbitFill.fill(p), plan);
const state = (r, q) => r.fields.find((f) => f.question === q)?.state;

// ---------- Greenhouse ----------
console.log("Greenhouse");
{
  const url = "https://boards.greenhouse.io/fakeco/jobs/1234567";
  const page = await open(url, "greenhouse.html");
  const job = { site: "greenhouse", board: "fakeco", external_id: "1234567" };
  const wrong = await fill(page, { job: { ...job, external_id: "7654321" }, fields: [{ question: "First Name", answer: "Alex" }], files: [] });
  ok(!wrong.ok && (await page.inputValue("#first_name")) === "", "a different job ID fills nothing");
  const r = await fill(page, {
    job,
    fields: [
      { question: "First Name", answer: "Alex" }, { question: "Last Name", answer: "Example" }, { question: "Email", answer: "alex@example.test" },
      { question: "Will you now or in the future require visa sponsorship?", answer: "No" },
      { question: "Can you work weekends?", answer: "No" },
      { question: "Gender", answer: "Man" },
      { question: "I have read the privacy notice", answer: "Yes" },
    ],
    files: [{ slot: "resume", filename: "CV.pdf", base64: PDF_B64 }],
  });
  ok(r.ok, "matching page is filled");
  ok((await page.inputValue("#first_name")) === "Alex" && state(r, "First Name") === "filled", "text field filled and read back");
  ok((await page.inputValue("#q_sponsor")) === "0" && state(r, "Will you now or in the future require visa sponsorship?") === "filled", "native select filled with the exact option");
  ok((await page.inputValue("#q_weekends")) === "" && state(r, "Can you work weekends?") === "needs_you", '"No" never matches "Non-binary"');
  ok((await page.inputValue("#q_gender")) === "" && state(r, "Gender") === "needs_you", "demographic question left for the user");
  ok(state(r, "Why Fakeco?") === "needs_you", "missing required answer is flagged, not invented");
  ok((await page.evaluate(() => document.getElementById("resume").files[0]?.name)) === "CV.pdf" && state(r, "Resume/CV") === "filled", "resume attached with DataTransfer and filename confirmed");
  ok(state(r, "Cover Letter") === "needs_you", "no cover letter file: left for the user");
  ok(await page.isChecked("#q_privacy"), "checkbox ticked");
  ok(r.captcha === true, "CAPTCHA detected and left for the user");
  ok(r.questions.some((q) => q.text === "Will you now or in the future require visa sponsorship?" && q.required && q.options.join() === "Yes,No"), "questions captured with wording, options and required flag");
  ok((await page.evaluate(() => window.__submits)) === 0 && page.url() === url, "never submitted");
  // Embedded Greenhouse form URL is identified exactly.
  const id = await page.evaluate(() => window.__orbitFill.identify("https://boards.greenhouse.io/embed/job_app?for=fakeco&token=1234567"));
  ok(id && id.board === "fakeco" && id.external_id === "1234567", "embedded form identified");
  ok((await page.evaluate(() => window.__orbitFill.identify("https://boards.greenhouse.io.evil.test/fakeco/jobs/1"))) === null, "look-alike hosts rejected");
  await page.close();
}

// ---------- Ashby ----------
console.log("Ashby");
{
  const url = `https://jobs.ashbyhq.com/fakeco/${UUID}/application`;
  const page = await open(url, "ashby.html");
  const job = { site: "ashby", board: "fakeco", external_id: UUID };
  const r = await fill(page, { job, fields: [
    { question: "Name", answer: "Alex Example" }, { question: "Email", answer: "alex@example.test" },
    { question: "Are you legally authorized to work in the Netherlands?", answer: "Yes" },
    { question: "Location", answer: "Lisbon, Portugal" },
  ], files: [{ slot: "resume", filename: "CV.pdf", base64: PDF_B64 }] });
  ok(r.ok && state(r, "Name") === "filled", "text filled");
  ok((await page.locator("button[data-yesno]").first().getAttribute("aria-pressed")) === "true" && state(r, "Are you legally authorized to work in the Netherlands?") === "filled", "yes/no button chosen");
  ok((await page.inputValue("#loc")) === "" && state(r, "Location") === "needs_you", "location with no exact option is left empty, not the first option");
  const r2 = await fill(page, { job, fields: [{ question: "Location", answer: "Berlin, Germany" }], files: [] });
  ok((await page.inputValue("#loc")) === "Berlin, Germany" && state(r2, "Location") === "filled", "location combobox filled with the exact option");
  ok(state(r, "Resume") === "filled", "resume attached");
  ok(state(r, "LinkedIn profile") === "needs_you", "unanswered optional field reported");
  ok((await page.evaluate(() => window.__submits)) === 0, "never submitted");
  await page.close();
}

// ---------- Lever ----------
console.log("Lever");
{
  const url = `https://jobs.lever.co/fakeco/${UUID}/apply`;
  const page = await open(url, "lever.html");
  const job = { site: "lever", board: "fakeco", external_id: UUID };
  const r = await fill(page, { job, fields: [
    { question: "Full name", answer: "Alex Example" }, { question: "Email", answer: "alex@example.test" },
    { question: "Which office location?", answer: "Berlin" }, { question: "Are you over 18?", answer: "Yes" },
  ], files: [{ slot: "resume", filename: "CV.pdf", base64: PDF_B64 }] });
  ok(r.ok && state(r, "Full name") === "filled", "text filled");
  ok((await page.inputValue("#location")) === "" && state(r, "Which office location?") === "needs_you", "no matching location: nothing chosen (not the first)");
  ok(await page.isChecked('input[name="over18"][value="y"]'), "radio chosen exactly");
  ok(state(r, "Are you a protected veteran?") === "needs_you" && !(await page.isChecked('input[name="vet"][value="1"]')) && !(await page.isChecked('input[name="vet"][value="2"]')), "veteran status left for the user");
  ok((await page.evaluate(() => window.__submits)) === 0, "never submitted");
  const other = await fill(page, { job: { ...job, board: "otherco" }, fields: [], files: [] });
  ok(!other.ok, "a different board fills nothing");
  await page.close();
}

// ---------- confirmation detection ----------
console.log("Confirmation");
{
  const page = await open("https://jobs.lever.co/fakeco/thanks", "thanks.html");
  ok(await page.evaluate(() => window.__orbitFill.looksLikeConfirmation(document)), "confirmation page detected (the user is then asked)");
  await page.close();
}
await browser.close();

// ---------- unpacked extension loads ----------
console.log("Unpacked extension");
{
  const dir = mkdtempSync(join(tmpdir(), "orbit-ext-"));
  try {
    const ctx = await chromium.launchPersistentContext(dir, { channel: "chromium", headless: true, args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`] });
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 10000 });
    ok(!!sw && sw.url().endsWith("/background.js"), "service worker starts");
    const extId = new URL(sw.url()).host;
    const p = await ctx.newPage();
    await p.goto(`chrome-extension://${extId}/options.html`);
    await p.fill("#url", "https://fake-test-project.supabase.co");
    await p.fill("#key", ["sb", "secret", "fake_should_be_refused"].join("_"));
    await p.click("#save");
    ok((await p.textContent("#msg")).includes("secret key"), "options page refuses a secret key");
    await p.fill("#key", "sb_publishable_fake_test_key");
    await p.click("#save");
    ok((await p.textContent("#msg")) === "Saved.", "options page accepts a publishable key");
    // Popup sign-in. Messages are stubbed because the background refuses
    // messages from tabs, so this doesn't test the background's sign-in call.
    const pop = await ctx.newPage();
    await pop.addInitScript(() => {
      window.__sent = [];
      chrome.runtime.sendMessage = (m, cb) => { window.__sent.push(m); cb(m.type === "status" ? { ok: true, data: { signedIn: false } } : { ok: false, error: "Invalid login credentials" }); };
    });
    await pop.goto(`chrome-extension://${extId}/popup.html`);
    await pop.fill("#email", "owner@example.test");
    await pop.fill("#password", "fake-password");
    await pop.click("#signin");
    await pop.waitForFunction(() => document.querySelector("#msg").textContent === "Invalid login credentials");
    ok(await pop.evaluate(() => JSON.stringify(window.__sent.at(-1)) === JSON.stringify({ type: "sign_in", email: "owner@example.test", password: "fake-password" })), "popup sends the sign-in to the background only");
    ok((await pop.inputValue("#password")) === "", "popup clears the password");
    // Page scripts and content scripts can't read the session storage area.
    const level = await sw.evaluate(async () => { await chrome.storage.session.set({ probe: 1 }); return (await chrome.storage.session.get("probe")).probe; });
    ok(level === 1, "session storage works in the service worker");
    await ctx.close();
  } catch (e) {
    ok(false, `unpacked extension: ${e.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (failures) { console.error(`${failures} extension test(s) failed`); process.exit(1); }
console.log("extension tests: ok");
