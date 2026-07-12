import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertRelativePath, buildWorkspaceDigest, listWorkspaceFiles, resolveExistingPath } from "./workspace.js";

describe("workspace boundary", () => {
  it("rejects traversal and absolute paths", () => {
    expect(() => assertRelativePath("../secret.txt")).toThrow(/escapes/);
    expect(() => assertRelativePath(path.resolve("secret.txt"))).toThrow(/relative/);
  });

  it("does not follow symlinks while listing", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    await writeFile(path.join(root, "safe.txt"), "safe");
    const outside = await mkdtemp(path.join(tmpdir(), "orqenly-outside-"));
    await writeFile(path.join(outside, "secret.txt"), "secret");
    await symlink(outside, path.join(root, "linked"), "junction");
    expect(await listWorkspaceFiles(root)).toEqual(["safe.txt"]);
  });

  it("rejects a symlink that resolves outside the workspace", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    const outside = await mkdtemp(path.join(tmpdir(), "orqenly-outside-"));
    await writeFile(path.join(outside, "secret.txt"), "secret");
    await symlink(outside, path.join(root, "linked"), "junction");
    await expect(resolveExistingPath(root, "linked/secret.txt")).rejects.toThrow(/escapes/);
  });

  it("excludes generated hidden directories while retaining approved metadata", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    await mkdir(path.join(root, ".playwright-mcp"));
    await mkdir(path.join(root, ".github"));
    await writeFile(path.join(root, ".playwright-mcp", "console.log"), "generated");
    await writeFile(path.join(root, ".github", "CODEOWNERS"), "* @owner");

    expect(await listWorkspaceFiles(root)).toEqual([path.join(".github", "CODEOWNERS")]);
  });

  it("retrieves task-relevant source while excluding sensitive files", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src", "payment-service.ts"), "export const settlePayment = () => 'relevant';");
    await writeFile(path.join(root, "src", "profile.ts"), "export const profile = true;");
    await writeFile(path.join(root, ".env"), "OPENAI_API_KEY=must-not-leak");

    const digest = await buildWorkspaceDigest(root, "fix payment settlement");
    expect(digest).toContain("payment-service.ts");
    expect(digest).toContain("settlePayment");
    expect(digest).not.toContain("must-not-leak");
    expect(digest).not.toContain(".env");
  });

  it("honors a task-specific context budget", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-"));
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src", "large.ts"), `export const value = '${"x".repeat(20_000)}';`);
    const digest = await buildWorkspaceDigest(root, "large value", { maxChars: 8_000 });
    expect(digest.length).toBeLessThanOrEqual(8_000);
  });
});
