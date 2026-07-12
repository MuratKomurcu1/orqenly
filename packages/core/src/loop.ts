import type {
  ApprovalMode,
  OrchestrationResult,
  ProposedAction,
  TaskRequest,
} from "@orqenly/contracts";
import { applyActions, type ActionResult, type ApprovalDecision } from "./broker.js";

export interface LoopOptions {
  approvalMode: ApprovalMode;
  maxIterations?: number;
  approve?: ApprovalDecision;
  onIteration?: (event: LoopIteration) => void | Promise<void>;
  signal?: AbortSignal;
}

export interface Orchestrator {
  run(task: TaskRequest, signal?: AbortSignal): Promise<OrchestrationResult>;
}

export interface LoopIteration {
  iteration: number;
  plan: OrchestrationResult;
  actions: ActionResult[];
}

export interface LoopResult {
  status: "completed" | "blocked" | "iteration_limit";
  iterations: LoopIteration[];
  final: OrchestrationResult;
}

function approvalFor(options: LoopOptions): ApprovalDecision {
  if (options.approvalMode === "autonomous") return async () => true;
  if (!options.approve) {
    return async () => false;
  }
  if (options.approvalMode === "session") {
    let sessionApproved: boolean | undefined;
    return async (action: ProposedAction) => {
      if (sessionApproved !== undefined) return sessionApproved;
      sessionApproved = await options.approve!(action);
      return sessionApproved;
    };
  }
  return options.approve;
}

function allGatesPassed(result: OrchestrationResult): boolean {
  return result.gates.length > 0 && result.gates.every((gate) => gate.passed);
}

export async function runEngineeringLoop(
  orchestrator: Orchestrator,
  task: TaskRequest,
  options: LoopOptions,
): Promise<LoopResult> {
  const maxIterations = Math.max(1, Math.min(options.maxIterations ?? 3, 20));
  const iterations: LoopIteration[] = [];
  let workingTask = { ...task };
  let final: OrchestrationResult | undefined;
  const approve = approvalFor(options);

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    options.signal?.throwIfAborted();
    final = await orchestrator.run(workingTask, options.signal);
    if (final.status === "blocked") {
      return { status: "blocked", iterations, final };
    }
    if (final.proposedActions.length === 0 && allGatesPassed(final)) {
      return { status: "completed", iterations, final };
    }

    const actions = await applyActions(final.proposedActions, task.workspaceRoot, approve, options.signal);
    const event = { iteration, plan: final, actions };
    iterations.push(event);
    await options.onIteration?.(event);

    const applied = actions.filter((action) => action.status === "applied");
    if (applied.length === 0) {
      return { status: "blocked", iterations, final: { ...final, status: "blocked" } };
    }
    workingTask = {
      ...task,
      prompt: `${task.prompt}\n\nITERATION ${iteration} EXECUTION RESULTS:\n${JSON.stringify(actions, null, 2)}\nReinspect the workspace, run appropriate verification, fix remaining issues, and stop proposing actions only when all evidenced quality gates pass.`,
    };
  }

  if (!final) throw new Error("Engineering loop produced no result");
  return { status: "iteration_limit", iterations, final };
}
