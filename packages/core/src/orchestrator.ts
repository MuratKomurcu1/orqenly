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
    `TASK MODE: ${task.mode}\nUSER REQUEST:\n${task.prompt}\nCONSTRAINTS:\n${task.constraints.join("\n")}\n\n${digest}${peerContext}\n\nReturn your final report in the required schema.`,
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

  async run(input: TaskRequest, signal?: AbortSignal): Promise<OrchestrationResult> {
    const task = TaskRequestSchema.parse(input);
    const routing = routeTask(task);
    const roles = routing.roles;
    const digest = await buildTaskContext(task, this.githubToken, undefined, {
      maxChars: routing.contextBudgetChars,
    });
    const collaborationLinks = buildCollaborationLinks(roles);

    const firstPass = await Promise.all(
      roles.map((role) => runSpecialist(role, this.model, task, digest, undefined, signal)),
    );
    const crossReview = needsCrossReview(routing, firstPass);
    const reviewed = crossReview
      ? await Promise.all(roles.map((role) => runSpecialist(
        role,
        this.model,
        task,
        digest,
        peerReportsFor(role, firstPass),
        signal,
      )))
      : firstPass;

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
      `TASK:\n${JSON.stringify(task, null, 2)}\n\nCOLLABORATION TOPOLOGY:\n${JSON.stringify({ roles, links: collaborationLinks, crossReview }, null, 2)}\n\nSPECIALIST REPORTS:\n${reviewed.map(reportText).join("\n\n")}\n\nAct as the final reporting agent: reconcile evidence, record passed and failed gates, and synthesize the smallest dependency-aware action graph. Use taskId ${task.id}.`,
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
