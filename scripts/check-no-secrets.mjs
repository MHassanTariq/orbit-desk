#!/usr/bin/env node
// Fails if tracked files or build output contain secrets or personal data
// patterns. Usage: node scripts/check-no-secrets.mjs [dir ...]
// With no args: every git-tracked file plus existing build folders.
// ORBIT_PRIVATE_TERMS (comma-separated, set locally, never committed) adds
// your own words to look for, such as your name or phone number.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const RULES = [
  ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{10,}/],
  ["Supabase access token", /\bsbp_[a-f0-9]{20,}/],
  ["service_role JWT", /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*c2VydmljZV9yb2xl[A-Za-z0-9_-]*\./],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["GitHub token", /\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/],
  ["AWS key", /\bAKIA[0-9A-Z]{16}\b/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["Orbit task key", /\bodk_[A-Za-z0-9_-]{30,}/],
  ["Supabase project host", /\b(?!fake-test-project\b|your-project\b)[a-z0-9]{20}\.supabase\.co\b/],
  ["database URL with password", /postgres(ql)?:\/\/[^:\s/]+:[^@\s]{6,}@/],
];
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
// Reserved test domains (.test, example.com/org) and noreply addresses only.
const OK_EMAIL = /(@example\.(com|org)|\.test|@users\.noreply\.github\.com|@anthropic\.com)$|^noreply@|^git@/i;
const PHONE = /(?<![\d.])\+\d{1,3}[ -]?\(?\d{2,4}\)?[ -]?\d{3,4}[ -]?\d{3,4}(?!\d)/;
const extra = (process.env.ORBIT_PRIVATE_TERMS || "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 3);
const SKIP = /(^|\/)(node_modules|\.git)(\/|$)|package-lock\.json$|\.(png|jpg|jpeg|gif|ico|woff2?|ttf|otf|pdf)$/;

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (SKIP.test(p)) continue;
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}

const args = process.argv.slice(2);
let files;
if (args.length) files = args.flatMap((a) => (statSync(a).isDirectory() ? walk(a) : [a]));
else {
  files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean).map((f) => join(ROOT, f));
  for (const d of ["apps/web/dist", "apps/extension/dist"]) if (existsSync(join(ROOT, d))) files.push(...walk(join(ROOT, d)));
}

// The website needs its own project URL, which is public. When scanning named
// folders (the Netlify build), allow only the exact host it was built with.
// The Git scan (no args) never allows a project host.
let ownHost = "";
if (args.length) {
  try { ownHost = new URL(process.env.VITE_SUPABASE_URL || "").host; } catch { /* not set */ }
  if (!/^[a-z0-9]{20}\.supabase\.co$/.test(ownHost)) ownHost = "";
}
// Only whole hosts match, not longer names that contain this one.
const ownHostRe = ownHost && new RegExp(`(?<![A-Za-z0-9.-])${ownHost.replaceAll(".", "\\.")}(?![A-Za-z0-9.-])`, "g");

const problems = [];
for (const f of files) {
  if (SKIP.test(f) || !existsSync(f)) continue;
  const text = readFileSync(f, "utf8");
  const rel = relative(ROOT, f);
  if (rel === "scripts/check-no-secrets.mjs") continue;
  for (const [name, re] of RULES) if (re.test(ownHostRe && name === "Supabase project host" ? text.replace(ownHostRe, "") : text)) problems.push(`${rel}: ${name}`);
  for (const m of text.match(EMAIL) || []) if (!OK_EMAIL.test(m) && !/\.(png|svg|js|ts)$/.test(m)) problems.push(`${rel}: email address`);
  if (!/\.(js|mjs|map)$/.test(rel) && PHONE.test(text)) problems.push(`${rel}: phone number`);
  const low = text.toLowerCase();
  for (const t of extra) if (low.includes(t)) problems.push(`${rel}: private term`);
}
if (problems.length) {
  console.error("Possible secrets or personal data found (values not shown):\n" + [...new Set(problems)].map((p) => "  " + p).join("\n"));
  process.exit(1);
}
console.log(`check-no-secrets: ${files.length} files clean`);
