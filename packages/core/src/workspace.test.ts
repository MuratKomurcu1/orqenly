import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertRelativePath, listWorkspaceFiles, resolveExistingPath } from "./workspace.js";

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
});
