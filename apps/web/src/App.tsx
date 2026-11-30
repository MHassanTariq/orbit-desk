import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { configured, supabase } from "./lib/supabase.ts";
import { Login } from "./pages/Login.tsx";
import { Tabs } from "./pages/Tabs.tsx";
import { JobPage } from "./pages/JobPage.tsx";
import { Settings } from "./pages/Settings.tsx";

function useHash() {
  const [h, set] = useState(location.hash || "#/apply");
  useEffect(() => {
    const f = () => set(location.hash || "#/apply");
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return h;
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const hash = useHash();
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (!configured) return <main className="wrap"><p className="error">This site isn't configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in Netlify.</p></main>;
  if (session === undefined) return <main className="wrap"><p>Loading…</p></main>;
  if (!session) return <Login />;
  const [, route, id] = hash.split("/");
  const nav = [["apply", "Apply Now"], ["applied", "Applied"], ["responded", "Responded"], ["checking", "Needs checking"], ["settings", "Settings"]];
  return (
    <>
      <header className="top">
        <strong>Orbit Desk</strong>
        <nav>{nav.map(([k, l]) => <a key={k} href={`#/${k}`} className={route === k ? "on" : ""}>{l}</a>)}</nav>
        <button className="small" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </header>
      <main className="wrap">
        {route === "job" && id ? <JobPage appId={id} /> : route === "settings" ? <Settings /> : <Tabs route={route || "apply"} />}
      </main>
    </>
  );
}
