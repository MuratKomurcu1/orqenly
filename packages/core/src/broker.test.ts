import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyActions, buildSafeProcessEnv, sanitizeProcessOutput } from "./broker.js";

describe("approval broker", () => {
  it("does not apply a rejected write", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    const results = await applyActions([
      { id: "a", type: "write_file", path: "x.txt", content: "x", rationale: "test", risk: "low" },
    ], root, async () => false);
    expect(results[0]?.status).toBe("rejected");
  });

  it("applies an approved in-workspace write", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    const results = await applyActions([
      { id: "a", type: "write_file", path: "x.txt", content: "hello", rationale: "test", risk: "low" },
    ], root, async () => true);
    expect(results[0]?.status).toBe("applied");
    expect(await readFile(path.join(root, "x.txt"), "utf8")).toBe("hello");
  });

  it("runs explicit independent actions and then their dependent wave", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    const results = await applyActions([
      { id: "a", type: "write_file", path: "a.txt", content: "a", rationale: "test", risk: "low", dependsOn: [] },
      { id: "b", type: "write_file", path: "b.txt", content: "b", rationale: "test", risk: "low", dependsOn: [] },
      { id: "c", type: "write_file", path: "c.txt", content: "c", rationale: "test", risk: "low", dependsOn: ["a", "b"] },
    ], root, async () => true);
    expect(results.map((result) => result.status)).toEqual(["applied", "applied", "applied"]);
    expect(await readFile(path.join(root, "c.txt"), "utf8")).toBe("c");
  });

  it("rejects cyclic action graphs", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    await expect(applyActions([
      { id: "a", type: "write_file", path: "a.txt", content: "a", rationale: "test", risk: "low", dependsOn: ["b"] },
      { id: "b", type: "write_file", path: "b.txt", content: "b", rationale: "test", risk: "low", dependsOn: ["a"] },
    ], root, async () => true)).rejects.toThrow(/cycle/);
  });

  it("rejects shell metacharacters even after approval", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    const results = await applyActions([
      { id: "a", type: "run_command", program: "npm", args: ["test", "; whoami"], cwd: ".", rationale: "test", risk: "high" },
    ], root, async () => true);
    expect(results[0]?.status).toBe("failed");
    expect(results[0]?.output).toMatch(/forbidden/);
  });

  it("cancels a running command", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    await expect(applyActions([
      { id: "a", type: "run_command", program: "node", args: ["-e", "setTimeout(Function,10000)"], cwd: ".", rationale: "test", risk: "low" },
    ], root, async () => true, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not pass credentials or process injection options to project commands", () => {
    const env = buildSafeProcessEnv({
      PATH: "bin",
      OPENAI_API_KEY: "openai-secret",
      ANTHROPIC_API_KEY: "anthropic-secret",
      GITHUB_TOKEN: "github-secret",
      NODE_OPTIONS: "--require malicious.js",
    });

    expect(env.PATH).toBe("bin");
    expect(env.CI).toBe("1");
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
  });

  it("redacts known and structured credentials from command output", () => {
    const sanitized = sanitizeProcessOutput(
      "OPENAI_API_KEY=openai-secret token=github_pat_abcdefghijklmnopqrstuvwxyz",
      { OPENAI_API_KEY: "openai-secret" },
    );

    expect(sanitized).not.toContain("openai-secret");
    expect(sanitized).not.toContain("github_pat_abcdefghijklmnopqrstuvwxyz");
    expect(sanitized).toContain("[REDACTED]");
  });
});
