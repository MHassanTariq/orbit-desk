import { validateConfig } from "./config.ts";
const url = document.getElementById("url") as HTMLInputElement;
const key = document.getElementById("key") as HTMLInputElement;
const msg = document.getElementById("msg")!;
chrome.storage.local.get("config").then(({ config }) => { if (config) { url.value = config.url; key.value = config.key; } });
document.getElementById("save")!.addEventListener("click", async () => {
  const c = { url: url.value.trim().replace(/\/$/, ""), key: key.value.trim() };
  const bad = validateConfig(c);
  if (bad) { msg.textContent = bad; return; }
  await chrome.storage.local.set({ config: c });
  msg.textContent = "Saved.";
});
