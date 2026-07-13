import { randomUUID } from "node:crypto";
import { Agent, Runner, webSearchTool } from "@openai/agents";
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
import { routeTask } from "./routing.js";
import { buildCollaborationLinks, needsCrossReview, peerReportsFor } from "./collaboration.js";
import type { OrchestrationProgressHandler } from "./loop.js";
import { isReadOnlyAnalysis, synthesizeReadOnlyAnalysis } from "./synthesis.js";
import { responseLanguageInstruction } from "./language.js";

export async function verifyOpenAiConnection(): Promise<{
  status: "connected";
  provider: "openai-api";
}> {
  const schema = z.object({
    status: z.literal("connected"),
    provider: z.literal("openai-api"),
  });
  const diagnostic = new Agent({
    name: "orqenly-connection-diagnostic",
    instructions: "Return a short confirmation. Do not use tools.",
    model: process.env.ORQENLY_OPENAI_MODEL ?? "gpt-5.6",
    outputType: schema,
  });
  const result = await new Runner({ tracingDisabled: true }).run(
    diagnostic,
    "Confirm that the OpenAI API connection is operational.",
    { maxTurns: 1 },
  );
  if (!result.finalOutput) throw new Error("OpenAI API returned no diagnostic result");
  return result.finalOutput;
}

export interface OrchestratorOptions {
  model?: string;
  maxTurns?: number;
  githubToken?: string;
}

function createSpecialist(role: AgentRole, model: string, allowNetwork: boolean): Agent<unknown, typeof SpecialistReportSchema> {
  return new Agent({
    name: `${role}-principal`,
    instructions: rolePrompts[role]!,
    model,
    outputType: SpecialistReportSchema,
    tools: allowNetwork ? [webSearchTool()] : [],
  });
}

function reportText(report: SpecialistReport): string {
  return JSON.stringify(report, null, 2);
}

async function runSpecialist(
  role: AgentRole,
  model: string,
  task: TaskRequest,
  digest: string,
  peerReports?: SpecialistReport[],
  signal?: AbortSignal,
): Promise<SpecialistReport> {
  const agent = createSpecialist(role, model, task.allowNetwork);
  const peerContext = peerReports
    ? `\nPEER REPORTS TO CHALLENGE AND IMPROVE:\n${peerReports.map(reportText).join("\n")}`
    : "";
  const runner = new Runner({
    workflowName: `orqenly-${role}`,
    tracingDisabled: process.env.ORQENLY_TRACING === "off",
    traceIncludeSensitiveData: process.env.ORQENLY_TRACING === "full",
  });
  const result = await runner.run(
    agent,
    `TASK MODE: ${task.mode}\nUSER REQUEST:\n${task.prompt}\nCONSTRAINTS:\n${task.constraints.join("\n")}\n${responseLanguageInstruction(task.prompt)}\n\n${digest}${peerContext}\n\nReturn your final report in the required schema.`,
    { maxTurns: 8, ...(signal ? { signal } : {}) },
  );
  if (!result.finalOutput) throw new Error(`${role} specialist returned no report`);
  return SpecialistReportSchema.parse(result.finalOutput);
}

export class OrqenlyOpenAiOrchestrator {
  readonly model: string;
  readonly maxTurns: number;
  readonly githubToken: string | undefined;

  constructor(options: OrchestratorOptions = {}) {
    this.model = options.model ?? process.env.ORQENLY_OPENAI_MODEL ?? "gpt-5.6";
    this.maxTurns = options.maxTurns ?? 12;
    this.githubToken = options.githubToken ?? process.env.GITHUB_TOKEN;
  }

  async run(input: TaskRequest, signal?: AbortSignal, onProgress?: OrchestrationProgressHandler): Promise<OrchestrationResult> {
    const task = TaskRequestSchema.parse(input);
    const routing = routeTask(task);
    const roles = routing.roles;
    await onProgress?.({ phase: "context", message: "Retrieving task-relevant workspace context." });
    const digest = await buildTaskContext(task, this.githubToken, undefined, {
      maxChars: routing.contextBudgetChars,
    });
    const collaborationLinks = buildCollaborationLinks(roles);

    await onProgress?.({ phase: "specialists", message: `${roles.length} specialist(s) analyzing in parallel.`, completed: 0, total: roles.length });
    let completed = 0;
    const firstPass = await Promise.all(roles.map(async (role) => {
      const report = await runSpecialist(role, this.model, task, digest, undefined, signal);
      completed += 1;
      await onProgress?.({ phase: "specialists", message: `${role} analysis complete.`, completed, total: roles.length });
      return report;
    }));
    const crossReview = needsCrossReview(routing, firstPass);
    if (crossReview) await onProgress?.({ phase: "cross_review", message: "Risk or uncertainty triggered cross-review.", completed: 0, total: roles.length });
    let reviewCompleted = 0;
    const reviewed = crossReview
      ? await Promise.all(roles.map(async (role) => {
        const report = await runSpecialist(role, this.model, task, digest, peerReportsFor(role, firstPass), signal);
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

    const coordinator = new Agent({
      name: "orqenly-reporting-coordinator",
      instructions: coordinatorPrompt,
      model: this.model,
      outputType: OrchestrationResultSchema,
    });
    const runner = new Runner({
      workflowName: "orqenly-coordination",
      tracingDisabled: process.env.ORQENLY_TRACING === "off",
      traceIncludeSensitiveData: process.env.ORQENLY_TRACING === "full",
      traceMetadata: { taskId: task.id, mode: task.mode },
    });
    const result = await runner.run(
      coordinator,
      `${responseLanguageInstruction(task.prompt)}\nTASK:\n${JSON.stringify(task, null, 2)}\n\nCOLLABORATION TOPOLOGY:\n${JSON.stringify({ roles, links: collaborationLinks, crossReview }, null, 2)}\n\nSPECIALIST REPORTS:\n${reviewed.map(reportText).join("\n\n")}\n\nAct as the final reporting agent: reconcile evidence, record passed and failed gates, and synthesize the smallest dependency-aware action graph. Use taskId ${task.id}.`,
      {
        maxTurns: this.maxTurns,
        ...(signal ? { signal } : {}),
      },
    );
    if (!result.finalOutput) throw new Error("Coordinator returned no result");
    return OrchestrationResultSchema.parse(result.finalOutput);
  }
}

export function createTask(
  prompt: string,
  workspaceRoot: string,
  mode: TaskRequest["mode"] = "build",
): TaskRequest {
  return TaskRequestSchema.parse({
    id: randomUUID(),
    prompt,
    mode,
    workspaceRoot,
    requestedRoles: [],
    constraints: [],
    allowNetwork: false,
    includeGitHub: false,
  });
}
