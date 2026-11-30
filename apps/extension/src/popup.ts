const $ = (id: string) => document.getElementById(id)!;
const send = (m: object) => new Promise<any>((res) => chrome.runtime.sendMessage(m, res));
let email = "";
let appId = "";

function show(id: string) {
  for (const s of ["login", "code", "main"]) $(s).hidden = s !== id;
}
function msg(t: string) { $("msg").textContent = t; }

async function refresh() {
  const r = await send({ type: "status" });
  if (!r.ok) return msg(r.error);
  if (!r.data.signedIn) return show("login");
  show("main");
  const a = r.data.application;
  appId = a?.id || "";
  $("job").textContent = a ? `${a.title} · ${a.company}` : r.data.page ? "No approved application matches this exact job." : "Not a supported application form.";
  ($("fill") as HTMLButtonElement).disabled = !a || a.submission_status === "submitted";
  const c = await send({ type: "check_confirmation" });
  $("confirm").hidden = !(c.ok && c.data.looksSubmitted && a);
}

$("send").addEventListener("click", async () => {
  email = ($("email") as HTMLInputElement).value.trim();
  const r = await send({ type: "send_code", email });
  if (r.ok) { show("code"); msg("Check your email for a code."); } else msg(r.error);
});
$("verify").addEventListener("click", async () => {
  const r = await send({ type: "verify", email, code: ($("otp") as HTMLInputElement).value.trim() });
  if (r.ok) { msg(""); refresh(); } else msg(r.error);
});
$("fill").addEventListener("click", async () => {
  msg("Filling…");
  const r = await send({ type: "fill" });
  if (!r.ok) return msg(r.error);
  if (!r.data.ok) return msg(r.data.reason);
  const list = $("report");
  list.textContent = "";
  for (const f of r.data.fields) {
    const li = document.createElement("li");
    li.className = f.state;
    li.textContent = `${f.state === "filled" ? "✓ filled" : f.state === "needs_you" ? "• needs you" : "✗ failed"} — ${f.question}${f.reason ? ` (${f.reason})` : ""}`;
    list.append(li);
  }
  msg(`${r.data.captcha ? "There's a CAPTCHA: complete it yourself. " : ""}Review everything, then click Submit yourself.`);
});
$("yes").addEventListener("click", async () => { const r = await send({ type: "confirm_submitted", application_id: appId }); msg(r.ok ? "Marked submitted." : r.error); $("confirm").hidden = true; });
$("no").addEventListener("click", () => { $("confirm").hidden = true; });
$("signout").addEventListener("click", async () => { await send({ type: "sign_out" }); show("login"); });
$("options").addEventListener("click", () => chrome.runtime.openOptionsPage());
refresh();
