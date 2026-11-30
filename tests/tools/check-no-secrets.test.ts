import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Built at run time so the scanner doesn't flag this file.
const host = (c: string) => `${c.repeat(20)}.supabase` + ".co";
const OWN = host("a");
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "orbit-scan-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function scan(text: string, url = `https://${OWN}`) {
  writeFileSync(join(dir, "app.js"), text);
  return spawnSync("node", ["scripts/check-no-secrets.mjs", dir], { encoding: "utf8", env: { ...process.env, VITE_SUPABASE_URL: url } });
}

describe("website build scan", () => {
  it("allows the exact project host it was built with", () => {
    expect(scan(`connect-src 'self' https://${OWN} wss://${OWN}; x="https://${OWN}/"`).status).toBe(0);
  });
  it("blocks any other project host, even next to its own", () => {
    const r = scan(`https://${OWN} https://${host("b")}`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Supabase project host");
    expect(r.stderr).not.toContain(host("b"));
  });
  it("blocks the host when the build URL isn't set", () => expect(scan(`https://${OWN}`, "").status).toBe(1));
  it("still blocks secret keys", () => {
    const r = scan(`https://${OWN} ${"sb_secret" + "_" + "x".repeat(20)}`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Supabase secret key");
  });
});
