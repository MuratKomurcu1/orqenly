import { mkdtemp, symlink, writeFile } from "node:fs/promises";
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
});
