import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const configured = !!url && !!key;

// Only the publishable key belongs in the browser. Refuse secret keys and
// legacy service_role JWTs outright.
function isSecret(k: string): boolean {
  if (k.startsWith("sb_secret_")) return true;
  if (k.startsWith("eyJ")) {
    try {
      return JSON.parse(atob(k.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role === "service_role";
    } catch {
      return false;
    }
  }
  return false;
}
if (key && isSecret(key)) throw new Error("Refusing a secret key in the browser. Use the publishable key.");

export const supabase = createClient(url || "http://localhost", key || "missing", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});
