// agent-api client for scheduled tasks. The X-Agent-Key header is added by a
// network secret scoped to the Supabase host, so this code never holds a key.
// ORBIT_API_URL (the function URL) is set in the task environment, not in Git.

export type Caller = (action: string, input?: unknown) => Promise<any>;

export function apiUrl(): string {
  const u = process.env.ORBIT_API_URL;
  if (!u || !/^https:\/\/[a-z0-9.-]+\/functions\/v1\/agent-api$/.test(u)) {
    throw new Error("ORBIT_API_URL must be set to https://<project host>/functions/v1/agent-api");
  }
  return u;
}

export function makeCaller(url: string, f: typeof fetch = fetch): Caller {
  return async (action, input = {}) => {
    const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
    let body: any = null;
    try {
      body = await r.json();
    } catch {
      /* non-JSON */
    }
    if (!r.ok || !body?.ok) throw new Error(`${action} failed: HTTP ${r.status} ${body?.error ?? ""}`.trim());
    return body.data;
  };
}
