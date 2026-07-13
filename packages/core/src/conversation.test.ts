import { describe, expect, it } from "vitest";
import { buildPriorRunContext, isFollowUpRequest } from "./conversation.js";
import { createTask } from "./orchestrator.js";
import { synthesizeReadOnlyAnalysis } from "./synthesis.js";

describe("follow-up context", () => {
  it("recognizes a Turkish reference and supplies the bounded prior result", () => {
    expect(isFollowUpRequest("Tamam bunlari uygula")).toBe(true);
    const task = createTask("Degistirmeden analiz et", ".");
    const result = synthesizeReadOnlyAnalysis(task, [{
      role: "security",
      summary: "Risk bulundu",
      findings: [],
      proposedActions: ["Riski duzelt"],
      assumptions: [],
      confidence: 0.9,
    }]);
    const context = buildPriorRunContext(result);
    expect(context).toContain("Risk bulundu");
    expect(context.length).toBeLessThanOrEqual(12_000);
  });
});
