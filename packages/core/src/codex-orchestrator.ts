import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  OrchestrationResultSchema,
  SpecialistReportSchema,
  TaskRequestSchema,
  type AgentRole,
  type OrchestrationResult,
  type SpecialistReport,
  type TaskRequest,
} from "@orqenly/contracts";
import { coordinatorPrompt, rolePrompts } from "./prompts.js";
import { buildTaskContext } from "./context.js";
import type { OrchestrationProgressHandler, Orchestrator } from "./loop.js";
import { runCliCommand } from "./cli-process.js";
import { routeTask } from "./routing.js";
import { buildCollaborationLinks, needsCrossReview, peerReportsFor } from "./collaboration.js";
import { isReadOnlyAnalysis, synthesizeReadOnlyAnalysis } from "./synthesis.js";
import { responseLanguageInstruction } from "./language.js";

export interface CodexCliStatus {
  installed: boolean;
  authenticated: boolean;
  version?: string;
  detail: string;
}

type JsonSchemaNode = Record<string, unknown>;

function strictifyObjectSchemas(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strictifyObjectSchemas);
  if (!value || typeof value !== "object") return value;

  const node = value as JsonSchemaNode;
  for (const [key, child] of Object.entries(node)) node[key] = strictifyObjectSchemas(child);
  if (Array.isArray(node.oneOf)) {
    node.anyOf = node.oneOf;
    delete node.oneOf;
  }
  if (node.type === "object" && node.properties && typeof node.properties === "object") {
    const properties = node.properties as Record<string, unknown>;
    const required = new Set(Array.isArray(node.required) ? node.required as string[] : []);
    for (const [key, property] of Object.entries(properties)) {
      if (!required.has(key)) properties[key] = { anyOf: [property, { type: "null" }] };
    }
    node.required = Object.keys(properties);
  }
  return node;
}

function removeNullObjectProperties(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(removeNullObjectProperties);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, child]) => child !== null)
      .map(([key, child]) => [key, removeNullObjectProperties(child)]),
  );
}

export function buildCodexOutputSchema<T>(schema: z.ZodType<T>): JsonSchemaNode {
  return strictifyObjectSchemas(z.toJSONSchema(schema)) as JsonSchemaNode;
}

export function buildCodexExecArgs(
  schemaPath: string,
  outputPath: string,
  workspaceRoot: string,
  allowNetwork: boolean,
): string[] {
  return [
    ...(allowNetwork ? ["--search"] : []),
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
  ];
}

async function codexStructuredRun<T>(
  workspaceRoot: string,
  prompt: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
  allowNetwork = false,
): Promise<T> {
  const temp = await mkdtemp(path.join(tmpdir(), "orqenly-codex-"));
  const schemaPath = path.join(temp, "output-schema.json");
  const outputPath = path.join(temp, "output.json");
  try {
    await writeFile(schemaPath, JSON.stringify(buildCodexOutputSchema(schema), null, 2), "utf8");
    const codexPath = process.env.ORQENLY_CODEX_PATH ?? "codex";
    const result = await runCliCommand(codexPath, buildCodexExecArgs(
      schemaPath,
      outputPath,
      workspaceRoot,
      allowNetwork,
    ), {
      cwd: workspaceRoot,
      timeoutMs: 15 * 60_000,
      signal,
      env: {
        ...process.env,
        OPENAI_API_KEY: undefined,
        ANTHROPIC_API_KEY: undefined,
        GITHUB_TOKEN: undefined,
        GH_TOKEN: undefined,
      },
      stdin: prompt,
    });
    if (result.code !== 0) {
      if (/not logged in|sign in/i.test(result.output)) {
        throw new Error("Codex CLI is not signed in. Run Orqenly: Sign In with ChatGPT.");
      }
      if (/rate limit|usage limit|quota/i.test(result.output)) {
        throw new Error("Codex usage limit was reached. Check the connected ChatGPT plan and try again later.");
      }
      if (/invalid_json_schema/i.test(result.output)) {
        throw new Error("Codex rejected the Orqenly structured output contract.");
      }
      throw new Error(`Codex CLI failed with exit code ${result.code}. Run Orqenly: Test Connection, then try again.`);
    }
    const output = await readFile(outputPath, "utf8");
    return schema.parse(removeNullObjectProperties(JSON.parse(output)));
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
    `${rolePrompts[role]}\n\nTASK MODE: ${task.mode}\nUSER REQUEST:\n${task.prompt}\nCONSTRAINTS:\n${task.constraints.join("\n")}\n${responseLanguageInstruction(task.prompt)}\nNETWORK RESEARCH: ${task.allowNetwork ? "allowed when available" : "do not use"}\nEVIDENCE POLICY: The retrieved digest below is the complete allowed workspace evidence. Do not invoke shell or file tools and do not re-enumerate the workspace. Mark missing evidence as an assumption.\n\n${digest}${peerText}\n\nAnalyze only the supplied evidence and return the required structured report.`,
    SpecialistReportSchema,
    signal,
    task.allowNetwork,
  );
}

export class CodexCliOrchestrator implements Orchestrator {
  async run(input: TaskRequest, signal?: AbortSignal, onProgress?: OrchestrationProgressHandler): Promise<OrchestrationResult> {
    const task = TaskRequestSchema.parse(input);
    const routing = routeTask(task);
    const roles = routing.roles;
    await onProgress?.({ phase: "context", message: "Retrieving task-relevant workspace context." });
    const digest = await buildTaskContext(task, undefined, undefined, { maxChars: routing.contextBudgetChars });
    const collaborationLinks = buildCollaborationLinks(roles);
    await onProgress?.({ phase: "specialists", message: `${roles.length} specialist(s) analyzing in parallel.`, completed: 0, total: roles.length });
    let completed = 0;
    const firstPass = await Promise.all(roles.map(async (role) => {
      const report = await specialistRun(role, task, digest, undefined, signal);
      completed += 1;
      await onProgress?.({ phase: "specialists", message: `${role} analysis complete.`, completed, total: roles.length });
      return report;
    }));
    const crossReview = needsCrossReview(routing, firstPass);
    if (crossReview) await onProgress?.({ phase: "cross_review", message: "Risk or uncertainty triggered cross-review.", completed: 0, total: roles.length });
    let reviewCompleted = 0;
    const reviewed = crossReview
      ? await Promise.all(roles.map(async (role) => {
        const report = await specialistRun(role, task, digest, peerReportsFor(role, firstPass), signal);
        reviewCompleted += 1;
        await onProgress?.({ phase: "cross_review", message: `${role} cross-review complete.`, completed: reviewCompleted, total: roles.length });
        return report;
      }))
      : firstPass;
    if (isReadOnlyAnalysis(task)) {
      await onProgress?.({ phase: "reporting", message: "Compiling the read-only evidence report locally." });
      return synthesizeReadOnlyAnalysis(task, reviewed);
    }
    await onProgress?.({ phase: "reporting", message: "Reporting coordinator is synthesizing the action graph." });
    return await codexStructuredRun(
      task.workspaceRoot,
      `${coordinatorPrompt}\n\n${responseLanguageInstruction(task.prompt)}\nTASK:\n${JSON.stringify(task, null, 2)}\n\nCOLLABORATION TOPOLOGY:\n${JSON.stringify({ roles, links: collaborationLinks, crossReview }, null, 2)}\n\nSPECIALIST REPORTS:\n${JSON.stringify(reviewed, null, 2)}\n\nDo not invoke shell or file tools. Act only on the supplied specialist reports: reconcile evidence, record passed and failed gates, and synthesize the smallest dependency-aware action graph. Use taskId ${task.id}. Return only the required structured result.`,
      OrchestrationResultSchema,
      signal,
    );
  }
}
