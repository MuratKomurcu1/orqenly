import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { OrchestrationResult } from "@orqenly/contracts";
import { createTask } from "./orchestrator.js";
import { compactActionResults, runEngineeringLoop } from "./loop.js";

describe("engineering convergence loop", () => {
  it("stops a repeated action graph instead of spending every iteration", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "orqenly-loop-"));
    const task = createTask("Create the requested file", root);
    const plan: OrchestrationResult = {
      taskId: task.id,
      status: "needs_approval",
      summary: "write",
      reports: [],
      gates: [{ name: "done", passed: false, evidence: "pending" }],
      proposedActions: [{
        id: "write",
        type: "write_file",
        path: "result.txt",
        content: "done",
        rationale: "task",
        risk: "low",
      }],
      nextActions: [],
    };
    const result = await runEngineeringLoop({ run: async () => plan }, task, {
      approvalMode: "autonomous",
      maxIterations: 8,
    });
    expect(result.status).toBe("blocked");
    expect(result.iterations).toHaveLength(1);
    expect(result.final.summary).toMatch(/same action graph/i);
  });

  it("bounds model feedback from command output", () => {
    const compacted = compactActionResults([
      { actionId: "test", status: "applied", output: "x".repeat(30_000) },
    ]);
    expect(compacted.length).toBeLessThanOrEqual(24_100);
    expect(compacted).toContain("output clipped");
  });
});
