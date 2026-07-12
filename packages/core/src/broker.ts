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
      env: { ...process.env, CI: "1" },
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
      const clipped = output.slice(-50_000);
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
  const results: ActionResult[] = [];
  for (const action of actions) {
    signal?.throwIfAborted();
    if (!(await approve(action))) {
      results.push({ actionId: action.id, status: "rejected", output: "User rejected action" });
      continue;
    }
    try {
      if (action.type === "write_file") {
        const target = await resolveWritablePath(workspaceRoot, action.path);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, action.content, { encoding: "utf8", flag: "w" });
        results.push({ actionId: action.id, status: "applied", output: action.path });
      } else {
        results.push({ actionId: action.id, status: "applied", output: await runProcess(action, workspaceRoot, signal) });
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      results.push({
        actionId: action.id,
        status: "failed",
        output: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}
