// Supabase Edge Function entry point (Deno). Secrets come from the platform:
// SUPABASE_DB_URL, SUPABASE_URL and SUPABASE_SECRET_KEYS (or the legacy
// SUPABASE_SERVICE_ROLE_KEY). The secret key never leaves this function.
import postgres from "npm:postgres@3.4.5";
import { createHandler, type Storage } from "./handler.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 3, prepare: false });
const base = Deno.env.get("SUPABASE_URL")!;

function secretKey(): string {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) {
    const k = JSON.parse(keys)["default"];
    if (k) return k;
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("no storage key configured");
  return legacy;
}
const authHeaders = () => {
  const k = secretKey();
  return { apikey: k, authorization: `Bearer ${k}` };
};

const storage: Storage = {
  async signedUploadUrl(path) {
    const r = await fetch(`${base}/storage/v1/object/upload/sign/documents/${path}`, { method: "POST", headers: authHeaders() });
    if (!r.ok) throw new Error(`storage sign failed: ${r.status}`);
    const j = await r.json(); // { url: "/object/upload/sign/documents/<path>?token=..." }
    const url = `${base}/storage/v1${j.url}`;
    return { url, token: new URL(url).searchParams.get("token") ?? "" };
  },
  async head(path) {
    const r = await fetch(`${base}/storage/v1/object/info/authenticated/documents/${path}`, { headers: authHeaders() });
    if (r.status === 404 || r.status === 400) return null;
    if (!r.ok) throw new Error(`storage info failed: ${r.status}`);
    const j = await r.json();
    return { size: Number(j.size ?? j.metadata?.size ?? 0) };
  },
  async read(path) {
    const r = await fetch(`${base}/storage/v1/object/authenticated/documents/${path}`, { headers: authHeaders() });
    if (!r.ok) return null;
    return new Uint8Array(await r.arrayBuffer());
  },
};

const handler = createHandler({
  storage,
  db: {
    tx: (fn) => sql.begin((t) => fn((q, params = []) => t.unsafe(q, params as any[]) as unknown as Promise<any[]>)) as any,
  },
});

Deno.serve(handler);
