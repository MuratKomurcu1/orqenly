import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(path.resolve("package.json"), "utf8")) as {
  pricing?: string;
  engines?: { vscode?: string };
  capabilities?: { untrustedWorkspaces?: { supported?: string; restrictedConfigurations?: string[] } };
  contributes?: { viewsContainers?: Record<string, unknown>; commands?: Array<{ command: string }> };
};

describe("extension manifest", () => {
  it("targets the secondary sidebar and declares free pricing", () => {
    expect(manifest.pricing).toBe("Free");
    expect(manifest.engines?.vscode).toBe("^1.106.0");
    expect(manifest.contributes?.viewsContainers).toHaveProperty("secondarySidebar");
  });

  it("gates execution-sensitive settings behind Workspace Trust", () => {
    expect(manifest.capabilities?.untrustedWorkspaces?.supported).toBe("limited");
    expect(manifest.capabilities?.untrustedWorkspaces?.restrictedConfigurations).toContain("orqenly.codexPath");
    expect(manifest.capabilities?.untrustedWorkspaces?.restrictedConfigurations).toContain("orqenly.claudePath");
    expect(manifest.capabilities?.untrustedWorkspaces?.restrictedConfigurations).toContain("orqenly.provider");
  });

  it("exposes onboarding, diagnostics, logs, and credential cleanup", () => {
    const commands = manifest.contributes?.commands?.map(({ command }) => command) ?? [];
    expect(commands).toEqual(expect.arrayContaining([
      "orqenly.installCodex",
      "orqenly.connectCodex",
      "orqenly.installClaude",
      "orqenly.connectClaude",
      "orqenly.configureAnthropicApiKey",
      "orqenly.manageMemory",
      "orqenly.runDoctor",
      "orqenly.showLogs",
      "orqenly.clearCredentials",
    ]));
  });
});
