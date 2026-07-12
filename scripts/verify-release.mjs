import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const extensionRoot = path.join(root, "apps", "vscode-extension");
const manifest = JSON.parse(readFileSync(path.join(extensionRoot, "package.json"), "utf8"));
const require = createRequire(import.meta.url);
const vscePackagePath = require.resolve("@vscode/vsce/package.json");
const vscePackage = JSON.parse(readFileSync(vscePackagePath, "utf8"));
const vsceEntry = path.resolve(path.dirname(vscePackagePath), vscePackage.bin.vsce);
const listing = spawnSync(process.execPath, [vsceEntry, "ls", "--tree", "--no-dependencies"], {
  cwd: extensionRoot,
  encoding: "utf8",
  shell: false,
  maxBuffer: 20 * 1024 * 1024,
});

if (listing.status !== 0) {
  process.stderr.write(listing.stderr || listing.stdout || listing.error?.message || "vsce ls failed");
  process.exit(1);
}

const files = listing.stdout.toLowerCase();
const forbidden = [".env", ".map", "src/", "src\\", "node_modules/", "node_modules\\", ".test.", "tsconfig.json"];
const leaked = forbidden.filter((entry) => files.includes(entry));
if (leaked.length > 0) {
  throw new Error(`Forbidden files are present in the VSIX input: ${leaked.join(", ")}`);
}

const required = ["license", "privacy.md", "terms.md", "security.md", "support.md", "third_party_notices.md", "dist/extension.js"];
const missing = required.filter((entry) => !files.includes(entry));
if (missing.length > 0) {
  throw new Error(`Required release files are missing: ${missing.join(", ")}`);
}

if (process.argv.includes("--identity")) {
  const errors = [];
  if (manifest.publisher === "local-orqenly") errors.push("replace placeholder publisher ID");
  if (!manifest.repository?.url) errors.push("add public repository URL");
  if (!manifest.homepage) errors.push("add product homepage");
  if (!manifest.bugs?.url) errors.push("add issue/support URL");
  if (!manifest.icon || !/\.png$/i.test(manifest.icon)) errors.push("add a Marketplace-safe PNG icon");
  if (errors.length > 0) throw new Error(`Publisher identity is incomplete:\n- ${errors.join("\n- ")}`);
}

process.stdout.write("Release package verification passed.\n");
