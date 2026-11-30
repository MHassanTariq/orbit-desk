// Builds the unpacked extension into dist/. No project URL or key is built in.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
const common = { bundle: true, minifyWhitespace: true, sourcemap: false, target: "chrome116", legalComments: "none" };
await build({ ...common, entryPoints: ["src/background.ts"], outfile: "dist/background.js", format: "esm" });
await build({ ...common, entryPoints: ["src/fill.ts"], outfile: "dist/fill.js", format: "iife" });
await build({ ...common, entryPoints: ["src/popup.ts"], outfile: "dist/popup.js", format: "iife" });
await build({ ...common, entryPoints: ["src/options.ts"], outfile: "dist/options.js", format: "iife" });
cpSync("static", "dist", { recursive: true });
console.log("built dist/");
