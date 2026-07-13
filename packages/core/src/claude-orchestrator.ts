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
import { runCliCommand } from "./cli-process.js";
import { coordinatorPrompt, rolePrompts } from "./prompts.js";
import { buildTaskContext } from "./context.js";
import type { OrchestrationProgressHandler, Orchestrator } from "./loop.js";
import { routeTask } from "./routing.js";
import { buildCollaborationLinks, needsCrossReview, peerReportsFor } from "./collaboration.js";
import { isReadOnlyAnalysis, synthesizeReadOnlyAnalysis } from "./synthesis.js";
import { responseLanguageInstruction } from "./language.js";

export interface ClaudeCliStatus {
  installed: boolean;
  authenticated: boolean;
  version?: string;
  authMethod?: string;
  detail: string;
}

interface ClaudeJsonEnvelope {
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
}

export function buildClaudePrintArgs(schemaJson: string, allowNetwork: boolean, model?: string): string[] {
  const args = [
    "--print",
    "--output-format", "json",
    "--json-schema", schemaJson,
    "--permission-mode", "plan",
    "--tools", allowNetwork ? "WebSearch,WebFetch" : "",
    "--disable-slash-commands",
    "--safe-mode",
    "--no-session-persistence",
  ];
  if (model) args.push("--model", model);
  return args;
}

export function parseClaudeStructuredOutput<T>(output: string, schema: z.ZodType<T>): T {
  const envelope = JSON.parse(output) as ClaudeJsonEnvelope;
  if (envelope.is_error) throw new Error(envelope.result || "Claude Code returned an error");
  if (envelope.structured_output !== undefined) return schema.parse(envelope.structured_output);
  if (typeof envelope.result === "string") return schema.parse(JSON.parse(envelope.result));
  throw new Error("Claude Code returned no structured output");
}

async function claudeStructuredRun<T>(
  workspaceRoot: string,
  prompt: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
  allowNetwork = false,
): Promise<T> {
  const claudePath = process.env.ORQENLY_CLAUDE_PATH ?? "claude";
  const model = process.env.ORQENLY_CLAUDE_MODEL?.trim();
  const args = buildClaudePrintArgs(JSON.stringify(z.toJSONSchema(schema)), allowNetwork, model);

  const result = await runCliCommand(claudePath, args, {
    cwd: workspaceRoot,
    timeoutMs: 15 * 60_000,
    signal,
    stdin: prompt,
    env: { ...process.env, OPENAI_API_KEY: undefined, GITHUB_TOKEN: undefined, GH_TOKEN: undefined },
  });
  if (result.code !== 0) {
    if (/not logged in|sign in/i.test(result.output)) {
      throw new Error("Claude Code is not signed in. Run Orqenly: Sign In with Claude.");
    }
    if (/rate limit|usage limit|quota/i.test(result.output)) {
      throw new Error("Claude usage limit was reached. Check the connected Anthropic account and try again later.");
    }
    throw new Error(`Claude Code failed with exit code ${result.code}. Run Orqenly: Test Connection, then try again.`);
  }
  return parseClaudeStructuredOutput(result.stdout, schema);
}

export async function getClaudeCliStatus(
  claudePath = process.env.ORQENLY_CLAUDE_PATH ?? "claude",
): Promise<ClaudeCliStatus> {
  try {
    const version = await runCliCommand(claudePath, ["--version"], { cwd: process.cwd(), timeoutMs: 15_000 });
    if (version.code !== 0) return { installed: false, authenticated: false, detail: version.output.trim() };

    const auth = await runCliCommand(claudePath, ["auth", "status"], { cwd: process.cwd(), timeoutMs: 15_000 });
    let status: { loggedIn?: boolean; authMethod?: string } = {};
    try {
      status = JSON.parse(auth.stdout) as typeof status;
    } catch {
      // Older CLI versions may return human-readable status text.
    }
    const apiKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
    const authenticated = apiKey || (auth.code === 0 && (status.loggedIn === true || /logged in/i.test(auth.output)));
    const authMethod = apiKey ? "api-key" : status.authMethod;
    return {
      installed: true,
      authenticated,
      version: version.output.trim(),
      ...(authMethod ? { authMethod } : {}),
      detail: authenticated
        ? authMethod === "api-key" ? "Anthropic API key configured" : "Signed in with Claude"
        : "Claude sign-in required",
    };
  } catch (error) {
    return {
      installed: false,
      authenticated: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function isClaudeAuthenticated(): Promise<boolean> {
  return (await getClaudeCliStatus()).authenticated;
}

export async function verifyClaudeConnection(workspaceRoot: string): Promise<{
  status: "connected";
  provider: "claude-code";
}> {
  return await claudeStructuredRun(
    workspaceRoot,
    "Connection diagnostic only. Do not inspect or modify files. Return the required JSON confirming the Claude Code session is operational.",
    z.object({
      status: z.literal("connected"),
      provider: z.literal("claude-code"),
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
  return await claudeStructuredRun(
    task.workspaceRoot,
    `${rolePrompts[role]}\n\nTASK MODE: ${task.mode}\nUSER REQUEST:\n${task.prompt}\nCONSTRAINTS:\n${task.constraints.join("\n")}\n${responseLanguageInstruction(task.prompt)}\nNETWORK RESEARCH: ${task.allowNetwork ? "allowed when available" : "do not use"}\n\n${digest}${peerText}\n\nInspect the supplied evidence and return only the required structured report. You have no file or command tools; propose actions for Orqenly's broker instead.`,
    SpecialistReportSchema,
    signal,
    task.allowNetwork,
  );
}

export class ClaudeCliOrchestrator implements Orchestrator {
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
    return await claudeStructuredRun(
      task.workspaceRoot,
      `${coordinatorPrompt}\n\n${responseLanguageInstruction(task.prompt)}\nTASK:\n${JSON.stringify(task, null, 2)}\n\nCOLLABORATION TOPOLOGY:\n${JSON.stringify({ roles, links: collaborationLinks, crossReview }, null, 2)}\n\nSPECIALIST REPORTS:\n${JSON.stringify(reviewed, null, 2)}\n\nAct as the final reporting agent: reconcile evidence, record passed and failed gates, and synthesize the smallest dependency-aware action graph. Use taskId ${task.id}. Return only the required structured result.`,
      OrchestrationResultSchema,
      signal,
    );
  }
}
