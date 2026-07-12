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
import { runCliCommand } from "./cli-process.js";

export interface CodexCliStatus {
  installed: boolean;
  authenticated: boolean;
  version?: string;
  detail: string;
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
    const codexPath = process.env.ORQENLY_CODEX_PATH ?? "codex";
    const result = await runCliCommand(codexPath, [
      "exec",
      "--ephemeral",
      "--skip-git-repo-check",
      "--ignore-user-config",
      "--ignore-rules",
      "--sandbox", "read-only",
      "--color", "never",
      "--output-schema", schemaPath,
      "--output-last-message", outputPath,
      "--cd", workspaceRoot,
      "-",
    ], {
      cwd: workspaceRoot,
      timeoutMs: 15 * 60_000,
      signal,
      env: { ...process.env, OPENAI_API_KEY: undefined },
      stdin: prompt,
    });
    if (result.code !== 0) {
      if (/not logged in|sign in/i.test(result.output)) {
        throw new Error("Codex CLI is not signed in. Run Orqenly: Sign In with ChatGPT.");
      }
      if (/rate limit|usage limit|quota/i.test(result.output)) {
        throw new Error("Codex usage limit was reached. Check the connected ChatGPT plan and try again later.");
      }
      throw new Error(`Codex CLI failed with exit code ${result.code}. Run Orqenly: Test Connection, then try again.`);
    }
    const output = await readFile(outputPath, "utf8");
    return schema.parse(JSON.parse(output));
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function getCodexCliStatus(codexPath = process.env.ORQENLY_CODEX_PATH ?? "codex"): Promise<CodexCliStatus> {
  try {
    const version = await runCliCommand(codexPath, ["--version"], { cwd: process.cwd(), timeoutMs: 15_000 });
    if (version.code !== 0) return { installed: false, authenticated: false, detail: version.output.trim() };
    const login = await runCliCommand(codexPath, ["login", "status"], { cwd: process.cwd(), timeoutMs: 15_000 });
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
