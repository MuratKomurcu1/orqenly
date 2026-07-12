import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  AgentRoleSchema,
  OrchestrationResultSchema,
  SpecialistReportSchema,
  TaskRequestSchema,
  type AgentRole,
  type OrchestrationResult,
  type SpecialistReport,
  type TaskRequest,
} from "@orqenly/contracts";
import { coordinatorPrompt, rolePrompts } from "./prompts.js";
import { buildWorkspaceDigest } from "./workspace.js";
import type { Orchestrator } from "./loop.js";

interface CommandResult {
  code: number;
  output: string;
}

export interface CodexCliStatus {
  installed: boolean;
  authenticated: boolean;
  version?: string;
  detail: string;
}

function runCommand(
  program: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Operation aborted", "AbortError"));
      return;
    }
    const child = spawn(program, args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, OPENAI_API_KEY: undefined },
    });
    let output = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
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
      if (timedOut) {
        reject(new Error(`Process timed out after ${timeoutMs}ms`));
        return;
      }
      resolve({ code: code ?? 1, output: output.slice(-100_000) });
    });
  });
}

async function codexStructuredRun<T>(
  workspaceRoot: string,
  prompt: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  const temp = await mkdtemp(path.join(tmpdir(), "orqenly-codex-"));
  const schemaPath = path.join(temp, "output-schema.json");
  const outputPath = path.join(temp, "output.json");
  try {
    await writeFile(schemaPath, JSON.stringify(z.toJSONSchema(schema), null, 2), "utf8");
    const codexPath = process.env.PROJECT_BRAIN_CODEX_PATH ?? "codex";
    const result = await runCommand(codexPath, [
      "exec",
      "--ephemeral",
      "--skip-git-repo-check",
      "--sandbox", "read-only",
      "--color", "never",
      "--output-schema", schemaPath,
      "--output-last-message", outputPath,
      "--cd", workspaceRoot,
      prompt,
    ], workspaceRoot, 15 * 60_000, signal);
    if (result.code !== 0) {
      throw new Error(`Codex CLI failed with exit code ${result.code}: ${result.output}`);
    }
    const output = await readFile(outputPath, "utf8");
    return schema.parse(JSON.parse(output));
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function getCodexCliStatus(codexPath = process.env.PROJECT_BRAIN_CODEX_PATH ?? "codex"): Promise<CodexCliStatus> {
  try {
    const version = await runCommand(codexPath, ["--version"], process.cwd(), 15_000);
    if (version.code !== 0) return { installed: false, authenticated: false, detail: version.output.trim() };
    const login = await runCommand(codexPath, ["login", "status"], process.cwd(), 15_000);
    const authenticated = login.code === 0 && /logged in using chatgpt/i.test(login.output);
    return {
      installed: true,
      authenticated,
      version: version.output.trim(),
      detail: authenticated ? "Signed in with ChatGPT" : login.output.trim() || "ChatGPT sign-in required",
    };
  } catch (error) {
    return {
      installed: false,
      authenticated: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function isCodexChatGptAuthenticated(): Promise<boolean> {
  return (await getCodexCliStatus()).authenticated;
}

export async function verifyCodexConnection(workspaceRoot: string): Promise<{
  status: "connected";
  provider: "codex-cli-chatgpt";
}> {
  return await codexStructuredRun(
    workspaceRoot,
    "Connection diagnostic only. Do not inspect or modify files. Return the required JSON confirming the Codex CLI ChatGPT session is operational.",
    z.object({
      status: z.literal("connected"),
      provider: z.literal("codex-cli-chatgpt"),
    }),
  );
}

async function specialistRun(
  role: AgentRole,
  task: TaskRequest,
  digest: string,
  peers?: SpecialistReport[],
  signal?: AbortSignal,
): Promise<SpecialistReport> {
  const peerText = peers
    ? `\nPEER REPORTS TO CHALLENGE:\n${JSON.stringify(peers, null, 2)}`
    : "";
  return await codexStructuredRun(
    task.workspaceRoot,
    `${rolePrompts[role]}\n\nTASK MODE: ${task.mode}\nUSER REQUEST:\n${task.prompt}\nCONSTRAINTS:\n${task.constraints.join("\n")}\nNETWORK RESEARCH: ${task.allowNetwork ? "allowed when available" : "do not use"}\n\n${digest}${peerText}\n\nInspect evidence and return only the required structured report.`,
    SpecialistReportSchema,
    signal,
  );
}

export class CodexCliOrchestrator implements Orchestrator {
  async run(input: TaskRequest, signal?: AbortSignal): Promise<OrchestrationResult> {
    const task = TaskRequestSchema.parse(input);
    const roles = task.requestedRoles.length > 0 ? task.requestedRoles : [...AgentRoleSchema.options];
    const digest = await buildWorkspaceDigest(task.workspaceRoot);
    const firstPass = await Promise.all(roles.map((role) => specialistRun(role, task, digest, undefined, signal)));
    const reviewed = await Promise.all(roles.map((role) => specialistRun(
      role,
      task,
      digest,
      firstPass.filter((report) => report.role !== role),
      signal,
    )));
    return await codexStructuredRun(
      task.workspaceRoot,
      `${coordinatorPrompt}\n\nTASK:\n${JSON.stringify(task, null, 2)}\n\nSPECIALIST REPORTS AFTER PEER REVIEW:\n${JSON.stringify(reviewed, null, 2)}\n\nSynthesize the final result. Use taskId ${task.id}. Return only the required structured result.`,
      OrchestrationResultSchema,
      signal,
    );
  }
}

export async function createDefaultOrchestrator(): Promise<Orchestrator> {
  if (process.env.OPENAI_API_KEY) {
    const { ProjectBrainOrchestrator } = await import("./orchestrator.js");
    return new ProjectBrainOrchestrator();
  }
  if (await isCodexChatGptAuthenticated()) return new CodexCliOrchestrator();
  throw new Error("No OpenAI API key and no ChatGPT-authenticated Codex CLI session were found");
}
