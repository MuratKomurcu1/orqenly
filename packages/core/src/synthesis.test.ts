import { describe, expect, it } from "vitest";
import { createTask } from "./orchestrator.js";
import { isReadOnlyAnalysis, synthesizeReadOnlyAnalysis } from "./synthesis.js";

describe("read-only synthesis", () => {
  it("recognizes Turkish no-change analysis and completes without broker actions", () => {
    const task = createTask("Bir seyleri degistirmeden analiz et", ".", "build");
    expect(isReadOnlyAnalysis(task)).toBe(true);
    const result = synthesizeReadOnlyAnalysis(task, [{
      role: "frontend",
      summary: "Reviewed",
      findings: [],
      proposedActions: ["Consider an accessibility test"],
      assumptions: [],
      confidence: 0.9,
    }]);
    expect(result.status).toBe("completed");
    expect(result.proposedActions).toEqual([]);
    expect(result.nextActions).toEqual(["Consider an accessibility test"]);
  });
});
