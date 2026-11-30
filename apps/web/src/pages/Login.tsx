import { useState } from "react";
import { supabase } from "../lib/supabase.ts";

// One-time email code. Sign-ups are off: only the existing owner account works.
export function Login() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState("");
  return (
    <main className="wrap narrow">
      <h1>Orbit Desk</h1>
      {!sent ? (
        <form onSubmit={async (e) => {
          e.preventDefault();
          const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
          if (error) setMsg(error.message); else { setSent(true); setMsg("Check your email for a code."); }
        }}>
          <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
          <button type="submit">Send code</button>
        </form>
      ) : (
        <form onSubmit={async (e) => {
          e.preventDefault();
          const { error } = await supabase.auth.verifyOtp({ email, token: code.trim(), type: "email" });
          if (error) setMsg(error.message);
        }}>
          <label>Code<input inputMode="numeric" required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" /></label>
          <button type="submit">Sign in</button>
          <button type="button" className="link" onClick={() => setSent(false)}>Use another email</button>
        </form>
      )}
      <p className="muted">{msg}</p>
    </main>
  );
}
