import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyActions } from "./broker.js";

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
});
