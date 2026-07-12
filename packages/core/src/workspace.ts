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
const defaultMaxDigestChars = 120_000;
const sourceExtension = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|cs|cpp|cxx|cc|c|h|hpp|php|rb|swift|vue|svelte|astro|sql|graphql|gql|html|css|scss|less|json|ya?ml|toml|md)$/i;
const importantFile = /(^|\|\/)(?:package\.json|pyproject\.toml|Cargo\.toml|go\.mod|README(?:\.md)?|AGENTS\.md|tsconfig\.json|requirements\.txt|dockerfile|compose\.ya?ml)$/i;
const sensitiveFile = /(^|\|\/)(?:\.env(?:\..*)?|credentials?(?:\.[^.]+)?|secrets?(?:\.[^.]+)?|id_(?:rsa|dsa|ecdsa|ed25519)|[^/\\]+\.(?:pem|key|p12|pfx|jks|keystore))$/i;
const stopWords = new Set(["the", "and", "for", "with", "from", "this", "that", "bir", "ile", "icin", "olan", "veya", "mode", "task"]);

function tokens(value: string): Set<string> {
  const normalized = value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("ı", "i");
  return new Set(
    normalized.split(/[^a-z0-9_]+/).filter((token) => token.length >= 3 && !stopWords.has(token)),
  );
}

function retrievalScore(file: string, queryTokens: Set<string>): number {
  const normalized = file.replaceAll("\\", "/").toLowerCase();
  const pathTokens = tokens(normalized);
  let score = importantFile.test(file) ? 40 : sourceExtension.test(file) ? 10 : 0;
  for (const token of queryTokens) {
    if (pathTokens.has(token)) score += 18;
    else if (normalized.includes(token)) score += 7;
  }
  const depth = normalized.split("/").length - 1;
  score += Math.max(0, 4 - depth);
  if (/(?:^|\/)(?:src|app|lib|server|client|api|components?)\//.test(normalized)) score += 4;
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normalized)) score += 2;
  return score;
}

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

export interface WorkspaceDigestOptions {
  maxChars?: number;
  maxExcerpts?: number;
}

export async function buildWorkspaceDigest(
  root: string,
  query = "",
  options: WorkspaceDigestOptions = {},
): Promise<string> {
  const maxDigestChars = Math.max(8_000, Math.min(options.maxChars ?? defaultMaxDigestChars, defaultMaxDigestChars));
  const maxExcerpts = Math.max(1, Math.min(options.maxExcerpts ?? 24, 40));
  const files = await listWorkspaceFiles(root, 1_000);
  const queryTokens = tokens(query);
  const candidates = files
    .filter((file) => !sensitiveFile.test(file) && (sourceExtension.test(file) || importantFile.test(file)))
    .map((file) => ({ file, score: retrievalScore(file, queryTokens) }))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  const excerpts: string[] = [];
  let usedChars = 0;
  const excerptBudget = Math.floor(maxDigestChars * 0.8);
  for (const { file } of candidates.slice(0, 40)) {
    if (excerpts.length >= maxExcerpts || usedChars >= excerptBudget) break;
    try {
      const content = await readWorkspaceFile(root, file);
      const excerpt = content.slice(0, Math.min(12_000, excerptBudget - usedChars));
      if (!excerpt.trim()) continue;
      excerpts.push(`--- FILE: ${file} ---\n${excerpt}`);
      usedChars += excerpt.length;
    } catch {
      // A changing or unreadable file should not fail repository discovery.
    }
  }
  const inventoryBudget = maxDigestChars - usedChars;
  const inventory: string[] = [];
  let inventoryChars = 0;
  for (const file of files.filter((item) => !sensitiveFile.test(item)).slice(0, 500)) {
    if (inventoryChars + file.length + 1 > inventoryBudget) break;
    inventory.push(file);
    inventoryChars += file.length + 1;
  }
  return `WORKSPACE FILES (${files.length}${files.length === 1_000 ? "+" : ""}):\n${inventory.join("\n")}\n\nRETRIEVED FILE EXCERPTS (${excerpts.length}):\n${excerpts.join("\n\n")}`.slice(0, maxDigestChars);
}
