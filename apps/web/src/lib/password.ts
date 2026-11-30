import { supabase } from "./supabase.ts";

export const MIN_PASSWORD = 12;

// Returns a message if the new password can't be used.
export function passwordProblem(current: string, next: string, repeat: string): string | null {
  if (next.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (next !== repeat) return "The new passwords don't match.";
  if (next === current) return "Choose a password you aren't already using.";
  return null;
}

// Signing in again proves the current password and gives a fresh session, so
// Supabase doesn't need to email a code. Then other sessions are signed out,
// including the extension.
export async function changePassword(current: string, next: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const email = data.session?.user.email;
  if (!email) throw new Error("Sign in again first.");
  const check = await supabase.auth.signInWithPassword({ email, password: current });
  if (check.error) throw new Error(check.error.code === "invalid_credentials" ? "Your current password is wrong." : check.error.message);
  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) throw new Error(error.message);
  const out = await supabase.auth.signOut({ scope: "others" });
  return out.error
    ? "Password changed, but your other sessions couldn't be signed out."
    : "Password changed. Your other sessions, including the extension, need to sign in again.";
}
