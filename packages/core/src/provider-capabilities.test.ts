import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildClaudePrintArgs } from "./claude-orchestrator.js";
import { buildCodexExecArgs } from "./codex-orchestrator.js";
import { buildTaskContext } from "./context.js";
import { createTask } from "./orchestrator.js";

describe("provider capabilities", () => {
  it("enables native web research without enabling mutation tools", () => {
    const codex = buildCodexExecArgs("schema", "output", ".", true);
    expect(codex[0]).toBe("--search");
    expect(codex).toContain("read-only");

    const claude = buildClaudePrintArgs("{}", true);
    expect(claude.slice(claude.indexOf("--tools"), claude.indexOf("--tools") + 2))
      .toEqual(["--tools", "WebSearch,WebFetch"]);
    expect(claude).toContain("plan");
  });

  it("adds authorized GitHub metadata to the common provider context", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-context-"));
    await writeFile(path.join(root, "README.md"), "context fixture");
    const task = { ...createTask("review repository", root, "review"), includeGitHub: true };
    const context = await buildTaskContext(task, "token", async () => "PR #7: security fix");
    expect(context).toContain("USER-AUTHORIZED GITHUB METADATA");
    expect(context).toContain("PR #7: security fix");
  });

  it("keeps optional GitHub metadata inside the total context budget", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-context-"));
    await writeFile(path.join(root, "README.md"), "x".repeat(20_000));
    const task = { ...createTask("Review repository security", root, "review"), includeGitHub: true };
    const context = await buildTaskContext(task, "token", async () => `PR:${"y".repeat(10_000)}`, { maxChars: 10_000 });
    expect(context.length).toBeLessThanOrEqual(10_000);
    expect(context).toContain("USER-AUTHORIZED GITHUB METADATA");
  });
});
