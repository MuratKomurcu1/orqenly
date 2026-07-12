import { spawnSync } from "node:child_process";
import process from "node:process";

const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("npm_execpath is unavailable; run this check through npm");
const result = spawnSync(process.execPath, [npmCli, "query", ":not(.dev)"], {
  encoding: "utf8",
  shell: false,
  maxBuffer: 20 * 1024 * 1024,
});

if (result.status !== 0) {
  process.stderr.write(result.stderr || result.stdout || result.error?.message || "npm query failed");
  process.exit(1);
}

const packages = JSON.parse(result.stdout);
const allowed = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "0BSD",
  "Unlicense",
]);
const ignoredPrivate = new Set([
  "orqenly-monorepo",
  "@orqenly/contracts",
  "@orqenly/core",
  "@orqenly/cli",
  "orqenly",
]);
const violations = packages
  .filter((pkg) => !ignoredPrivate.has(pkg.name))
  .filter((pkg) => {
    const licenses = String(pkg.license ?? "UNKNOWN")
      .replace(/[()]/g, "")
      .split(/\s+(?:OR|AND)\s+/);
    return licenses.every((license) => !allowed.has(license));
  })
  .map((pkg) => `${pkg.name}@${pkg.version}: ${pkg.license ?? "UNKNOWN"}`);

if (violations.length > 0) {
  throw new Error(`Disallowed or unknown production licenses:\n${violations.join("\n")}`);
}

process.stdout.write(`Production license check passed for ${packages.length} packages.\n`);
