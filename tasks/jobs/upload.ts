// Uploads a generated PDF through a one-time signed URL for one application.
import { readFileSync } from "node:fs";
import type { Caller } from "../lib/api.ts";

export async function uploadPdf(call: Caller, runId: string, appId: string, kind: string, file: string, f: typeof fetch = fetch) {
  const bytes = readFileSync(file);
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("not a PDF");
  const u = await call("jobs.upload_url", { run_id: runId, application_id: appId, kind });
  const r = await f(u.signed_url, { method: "PUT", headers: { "content-type": "application/pdf", "x-upsert": "false" }, body: bytes });
  if (!r.ok) throw new Error(`upload failed: HTTP ${r.status}`);
  return { storage_path: u.path, bytes: bytes.length };
}
