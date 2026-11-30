// Writes dist/_headers for Netlify with a strict CSP. connect-src names the
// exact Supabase host from the build environment (not stored in Git).
import { writeFileSync } from "node:fs";

const url = process.env.VITE_SUPABASE_URL || "";
let host = "";
try { host = new URL(url).host; } catch { /* unset in CI */ }
const connect = host ? `https://${host} wss://${host}` : "https://*.supabase.co wss://*.supabase.co";
const csp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self' ${connect}`,
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
].join("; ");

writeFileSync(new URL("../dist/_headers", import.meta.url), `/*
  Content-Security-Policy: ${csp}
  X-Robots-Tag: noindex, nofollow
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Strict-Transport-Security: max-age=31536000
`);
console.log(`wrote _headers (connect-src ${host ? "project host" : "wildcard fallback"})`);
