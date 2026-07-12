import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import type { ProposedAction } from "@orqenly/contracts";
import { resolveWritablePath, resolveWorkspaceRoot } from "./workspace.js";

const allowedPrograms = new Set([
  "npm", "npm.cmd", "npx", "npx.cmd", "node", "git", "rg", "tsc", "vitest",
  "pnpm", "pnpm.cmd", "yarn", "yarn.cmd", "pytest", "python", "python.exe",
  "cargo", "go", "dotnet",
]);
const forbiddenArgument = /(?:^|\s)(?:--?force|--no-verify)(?:\s|$)|[;&|><`]|\$\(|%[A-Za-z_][A-Za-z0-9_]*%/;
const safeEnvironmentNames = new Set([
  "APPDATA", "CARGO_HOME", "CI", "COLORTERM", "COMSPEC", "DOTNET_ROOT",
  "GOPATH", "GOROOT", "HOME", "HOMEDRIVE", "HOMEPATH", "HTTPS_PROXY",
  "HTTP_PROXY", "JAVA_HOME", "LANG", "LC_ALL", "LOCALAPPDATA", "NO_COLOR",
  "NO_PROXY", "NUMBER_OF_PROCESSORS", "NPM_CONFIG_CACHE", "PATH", "PATHEXT",
  "PNPM_HOME", "PROCESSOR_ARCHITECTURE", "PROGRAMDATA", "PROGRAMFILES",
  "PROGRAMFILES(X86)", "PYTHONHOME", "PYTHONPATH", "RUSTUP_HOME", "SSL_CERT_FILE",
  "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "TERM", "TMP", "USERPROFILE", "VIRTUAL_ENV",
  "WINDIR", "YARN_CACHE_FOLDER",
]);
const secretName = /(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|PRIVATE[_-]?KEY|COOKIE)/i;

export function buildSafeProcessEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = { CI: "1" };
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && safeEnvironmentNames.has(name.toUpperCase()) && !secretName.test(name)) {
      safe[name] = value;
    }
  }
  return safe;
}

export function sanitizeProcessOutput(output: string, source: NodeJS.ProcessEnv = process.env): string {
  let sanitized = output;
  for (const [name, value] of Object.entries(source)) {
    if (value && value.length >= 4 && secretName.test(name)) sanitized = sanitized.replaceAll(value, "[REDACTED]");
  }
  sanitized = sanitized
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi, "[REDACTED PRIVATE KEY]")
    .replace(/\b(?:sk|gh[pousr])[-_][A-Za-z0-9_-]{16,}\b/g, "[REDACTED TOKEN]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{16,}\b/g, "[REDACTED TOKEN]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED JWT]")
    .replace(/((?:api[_-]?key|token|secret|password|passwd|authorization)\s*[:=]\s*)[^\s,;]+/gi, "$1[REDACTED]");
  return sanitized.slice(-20_000);
}

export type ApprovalDecision = (action: ProposedAction) => Promise<boolean>;

export interface ActionResult {
  actionId: string;
  status: "applied" | "rejected" | "failed";
  output: string;
}

function validateCommand(action: Extract<ProposedAction, { type: "run_command" }>): void {
  const executable = path.basename(action.program).toLowerCase();
  if (!allowedPrograms.has(executable)) throw new Error(`Program is not allowlisted: ${executable}`);
  if (action.args.some((arg) => forbiddenArgument.test(arg))) {
    throw new Error("Command arguments contain forbidden shell syntax or bypass flags");
  }
}

async function runProcess(
  action: Extract<ProposedAction, { type: "run_command" }>,
  root: string,
  signal?: AbortSignal,
): Promise<string> {
  validateCommand(action);
  const cwd = action.cwd === "." ? await resolveWorkspaceRoot(root) : await resolveWritablePath(root, action.cwd);
  return await new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Operation aborted", "AbortError"));
      return;
    }
    const child = spawn(action.program, action.args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: buildSafeProcessEnv(),
    });
    let output = "";
    const timer = setTimeout(() => child.kill(), 120_000);
    const abort = () => child.kill();
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (data: Buffer) => { output += data.toString(); });
    child.stderr.on("data", (data: Buffer) => { output += data.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted) {
        reject(new DOMException("Operation aborted", "AbortError"));
        return;
      }
      const clipped = sanitizeProcessOutput(output);
      if (code === 0) resolve(clipped);
      else reject(new Error(`Command exited with ${String(code)}\n${clipped}`));
    });
  });
}

export async function applyActions(
  actions: ProposedAction[],
  workspaceRoot: string,
  approve: ApprovalDecision,
  signal?: AbortSignal,
): Promise<ActionResult[]> {
  const results = new Map<string, ActionResult>();
  const actionIds = new Set(actions.map((action) => action.id));
  if (actionIds.size !== actions.length) throw new Error("Action ids must be unique");

  const approved = new Set<string>();
  for (const action of actions) {
    signal?.throwIfAborted();
    if (!(await approve(action))) {
      results.set(action.id, { actionId: action.id, status: "rejected", output: "User rejected action" });
      continue;
    }
    approved.add(action.id);
  }

  const dependencies = new Map<string, string[]>();
  actions.forEach((action, index) => {
    const inferred = index === 0 ? [] : [actions[index - 1]!.id];
    const values = action.dependsOn ?? inferred;
    if (values.includes(action.id) || values.some((id) => !actionIds.has(id))) {
      throw new Error(`Action ${action.id} has an invalid dependency`);
    }
    dependencies.set(action.id, [...new Set(values)]);
  });

  const pending = new Map(actions.filter((action) => approved.has(action.id)).map((action) => [action.id, action]));
  while (pending.size > 0) {
    signal?.throwIfAborted();
    let progressed = false;

    for (const [id] of pending) {
      const deps = dependencies.get(id)!;
      const failedDependency = deps.find((dep) => {
        const result = results.get(dep);
        return result && result.status !== "applied";
      });
      if (failedDependency) {
        results.set(id, {
          actionId: id,
          status: "failed",
          output: `Dependency ${failedDependency} was not applied`,
        });
        pending.delete(id);
        progressed = true;
      }
    }

    const ready = [...pending.values()].filter((action) =>
      dependencies.get(action.id)!.every((dependency) => results.get(dependency)?.status === "applied"),
    );
    if (ready.length === 0) {
      if (progressed) continue;
      throw new Error("Action dependency graph contains a cycle");
    }
    const writeTargets = ready
      .filter((action): action is Extract<ProposedAction, { type: "write_file" }> => action.type === "write_file")
      .map((action) => path.normalize(action.path).toLowerCase());
    if (new Set(writeTargets).size !== writeTargets.length) {
      throw new Error("Parallel actions may not write to the same path");
    }

    const wave = await Promise.all(ready.map(async (action): Promise<ActionResult> => {
      signal?.throwIfAborted();
      try {
        if (action.type === "write_file") {
          const target = await resolveWritablePath(workspaceRoot, action.path);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, action.content, { encoding: "utf8", flag: "w" });
          return { actionId: action.id, status: "applied", output: action.path };
        }
        return { actionId: action.id, status: "applied", output: await runProcess(action, workspaceRoot, signal) };
      } catch (error) {
        if (signal?.aborted) throw error;
        return {
          actionId: action.id,
          status: "failed",
          output: error instanceof Error ? error.message : String(error),
        };
      }
    }));
    for (const result of wave) {
      results.set(result.actionId, result);
      pending.delete(result.actionId);
    }
  }

  return actions.map((action) => results.get(action.id) ?? {
    actionId: action.id,
    status: "failed",
    output: "Action was not scheduled",
  });
}
