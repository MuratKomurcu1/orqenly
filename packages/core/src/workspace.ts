import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

const ignored = new Set([
  ".git",
  ".playwright-mcp",
  ".cache",
  ".next",
  ".turbo",
  ".vercel",
  "node_modules",
  "dist",
  "build",
  "coverage",
  "out",
  "tmp",
  "temp",
  "logs",
]);
const allowedHiddenDirectories = new Set([".github", ".vscode"]);
const maxFileBytes = 128 * 1024;

export async function resolveWorkspaceRoot(root: string): Promise<string> {
  const resolved = await realpath(path.resolve(root));
  if (!(await stat(resolved)).isDirectory()) {
    throw new Error("Workspace root must be a directory");
  }
  return resolved;
}

export function assertRelativePath(relativePath: string): void {
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes("\0")) {
    throw new Error("Only non-empty relative paths are allowed");
  }
  const normalized = path.normalize(relativePath);
  if (normalized === ".." || normalized.startsWith(`..${path.sep}`)) {
    throw new Error("Path escapes the workspace root");
  }
}

export async function resolveExistingPath(root: string, relativePath: string): Promise<string> {
  assertRelativePath(relativePath);
  const workspace = await resolveWorkspaceRoot(root);
  const target = await realpath(path.resolve(workspace, relativePath));
  if (target !== workspace && !target.startsWith(`${workspace}${path.sep}`)) {
    throw new Error("Resolved path escapes the workspace root");
  }
  return target;
}

export async function resolveWritablePath(root: string, relativePath: string): Promise<string> {
  assertRelativePath(relativePath);
  const workspace = await resolveWorkspaceRoot(root);
  const target = path.resolve(workspace, relativePath);
  let ancestor = path.dirname(target);
  while (ancestor !== workspace) {
    try {
      ancestor = await realpath(ancestor);
      break;
    } catch {
      const next = path.dirname(ancestor);
      if (next === ancestor) throw new Error("Could not resolve write path ancestor");
      ancestor = next;
    }
  }
  if (ancestor !== workspace && !ancestor.startsWith(`${workspace}${path.sep}`)) {
    throw new Error("Write path escapes the workspace root");
  }
  if (target.includes(`${path.sep}.git${path.sep}`) || target.endsWith(`${path.sep}.git`)) {
    throw new Error("Direct writes to .git are forbidden");
  }
  return target;
}

async function walk(root: string, current: string, output: string[], limit: number): Promise<void> {
  if (output.length >= limit) return;
  const entries = await readdir(current, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (
      output.length >= limit
      || ignored.has(entry.name)
      || (entry.isDirectory() && entry.name.startsWith(".") && !allowedHiddenDirectories.has(entry.name))
    ) continue;
    const full = path.join(current, entry.name);
    const relative = path.relative(root, full);
    const info = await lstat(full);
    if (info.isSymbolicLink()) continue;
    if (entry.isDirectory()) await walk(root, full, output, limit);
    else if (entry.isFile()) output.push(relative);
  }
}

export async function listWorkspaceFiles(root: string, limit = 500): Promise<string[]> {
  const workspace = await resolveWorkspaceRoot(root);
  const files: string[] = [];
  await walk(workspace, workspace, files, limit);
  return files;
}

export async function readWorkspaceFile(root: string, relativePath: string): Promise<string> {
  const target = await resolveExistingPath(root, relativePath);
  const info = await stat(target);
  if (!info.isFile()) throw new Error("Path is not a file");
  if (info.size > maxFileBytes) throw new Error(`File exceeds ${maxFileBytes} byte read limit`);
  const content = await readFile(target);
  if (content.includes(0)) throw new Error("Binary files are not included in agent context");
  return content.toString("utf8");
}

export async function buildWorkspaceDigest(root: string): Promise<string> {
  const files = await listWorkspaceFiles(root, 300);
  const priority = /(^|\\|\/)(package\.json|pyproject\.toml|Cargo\.toml|go\.mod|README(?:\.md)?|AGENTS\.md|tsconfig\.json|requirements\.txt)$/i;
  const selected = files.filter((file) => priority.test(file)).slice(0, 20);
  const excerpts: string[] = [];
  for (const file of selected) {
    try {
      const content = await readWorkspaceFile(root, file);
      excerpts.push(`--- FILE: ${file} ---\n${content.slice(0, 12_000)}`);
    } catch {
      // A changing or unreadable file should not fail repository discovery.
    }
  }
  return `WORKSPACE FILES (${files.length}${files.length === 300 ? "+" : ""}):\n${files.join("\n")}\n\nKEY FILE EXCERPTS:\n${excerpts.join("\n\n")}`;
}
