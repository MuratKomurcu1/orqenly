import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runTests } from "@vscode/test-electron";

const extensionRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
delete process.env.ELECTRON_RUN_AS_NODE;
try {
  await runTests({
    version: process.env.VSCODE_TEST_VERSION || "stable",
    extensionDevelopmentPath: extensionRoot,
    extensionTestsPath: path.join(extensionRoot, "e2e", "suite.cjs"),
    launchArgs: ["--disable-extensions"],
  });
} catch (error) {
  console.error("VS Code integration tests failed", error);
  process.exit(1);
}
