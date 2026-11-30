import { useState } from "react";
import { supabase } from "../lib/supabase.ts";

// Email and password. Sign-ups are off: only existing accounts work. The
// password is sent to Supabase Auth and never stored by this site.
export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  return (
    <main className="wrap narrow">
      <h1>Orbit Desk</h1>
      <form onSubmit={async (e) => {
        e.preventDefault();
        setErr(undefined);
        setBusy(true);
        try {
          const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
          if (error) setErr(error.message);
        } catch {
          setErr("Couldn't sign in. Try again.");
        } finally {
          setPassword("");
          setBusy(false);
        }
      }}>
        <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></label>
        <label>Password<input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        <button type="submit" disabled={busy}>Sign in</button>
      </form>
      {err && <p className="error" role="alert">{err}</p>}
    </main>
  );
}
