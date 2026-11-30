// Supabase URL + publishable key, entered on the options page and kept in
// chrome.storage.local. Nothing project-specific is built into the package.
export interface Config { url: string; key: string }

export function validateConfig(c: Partial<Config>): string | null {
  try {
    const u = new URL(c.url || "");
    if (u.protocol !== "https:" || !u.hostname.endsWith(".supabase.co")) return "URL must be https://<project>.supabase.co";
  } catch {
    return "URL is not valid";
  }
  const k = c.key || "";
  if (k.startsWith("sb_secret_")) return "That's a secret key. Use the publishable key.";
  if (k.startsWith("eyJ")) {
    try {
      if (JSON.parse(atob(k.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role === "service_role") return "That's a service-role key. Use the publishable key.";
    } catch { /* not a JWT */ }
  }
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(k) && !k.startsWith("eyJ")) return "Key must be the publishable key (sb_publishable_…)";
  return null;
}
