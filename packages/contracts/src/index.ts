import { z } from "zod";

export const AgentRoleSchema = z.enum([
  "security",
  "llm",
  "data",
  "backend",
  "frontend",
]);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

export const TaskModeSchema = z.enum(["build", "review", "test", "diagnose", "plan"]);
export type TaskMode = z.infer<typeof TaskModeSchema>;

export const RiskSchema = z.enum(["low", "medium", "high", "critical"]);
export type Risk = z.infer<typeof RiskSchema>;

export const TaskRequestSchema = z.object({
  id: z.string().min(1),
  prompt: z.string().min(3).max(50_000),
  mode: TaskModeSchema,
  workspaceRoot: z.string().min(1),
  requestedRoles: z.array(AgentRoleSchema).default([]),
  constraints: z.array(z.string().max(2_000)).default([]),
  allowNetwork: z.boolean().default(false),
  includeGitHub: z.boolean().default(false),
});
export type TaskRequest = z.infer<typeof TaskRequestSchema>;

export const FindingSchema = z.object({
  severity: RiskSchema,
  title: z.string().min(1),
  evidence: z.string().min(1),
  recommendation: z.string().min(1),
  file: z.string().optional(),
  line: z.number().int().positive().optional(),
});
export type Finding = z.infer<typeof FindingSchema>;

export const SpecialistReportSchema = z.object({
  role: AgentRoleSchema,
  summary: z.string().min(1),
  findings: z.array(FindingSchema),
  proposedActions: z.array(z.string()),
  assumptions: z.array(z.string()),
  confidence: z.number().min(0).max(1),
});
export type SpecialistReport = z.infer<typeof SpecialistReportSchema>;

export const QualityGateSchema = z.object({
  name: z.string(),
  passed: z.boolean(),
  evidence: z.string(),
});
export type QualityGate = z.infer<typeof QualityGateSchema>;

export const ProposedActionSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1),
    type: z.literal("write_file"),
    path: z.string().min(1),
    content: z.string(),
    rationale: z.string().min(1),
    risk: RiskSchema,
    dependsOn: z.array(z.string().min(1)).max(50).optional(),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("run_command"),
    program: z.string().min(1),
    args: z.array(z.string()).max(100),
    cwd: z.string().default("."),
    rationale: z.string().min(1),
    risk: RiskSchema,
    dependsOn: z.array(z.string().min(1)).max(50).optional(),
  }),
]);
export type ProposedAction = z.infer<typeof ProposedActionSchema>;

export const OrchestrationResultSchema = z.object({
  taskId: z.string(),
  status: z.enum(["completed", "needs_approval", "blocked"]),
  summary: z.string(),
  reports: z.array(SpecialistReportSchema),
  gates: z.array(QualityGateSchema),
  proposedActions: z.array(ProposedActionSchema),
  nextActions: z.array(z.string()),
  traceId: z.string().optional(),
});
export type OrchestrationResult = z.infer<typeof OrchestrationResultSchema>;

export const ApprovalRequestSchema = z.object({
  id: z.string(),
  action: z.enum(["write_file", "run_command", "git_mutation", "github_mutation", "network"]),
  summary: z.string(),
  risk: RiskSchema,
  details: z.record(z.string(), z.unknown()),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export const ApprovalModeSchema = z.enum(["ask", "session", "autonomous"]);
export type ApprovalMode = z.infer<typeof ApprovalModeSchema>;
