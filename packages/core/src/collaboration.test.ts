import { describe, expect, it } from "vitest";
import type { SpecialistReport } from "@orqenly/contracts";
import { buildCollaborationLinks, needsCrossReview, peerReportsFor } from "./collaboration.js";
import type { TaskRouting } from "./routing.js";

function report(role: SpecialistReport["role"], confidence = 0.9): SpecialistReport {
  return { role, confidence, summary: "ok", findings: [], proposedActions: [], assumptions: [] };
}

describe("adaptive collaboration", () => {
  it("builds a bidirectional complete graph for selected specialists", () => {
    expect(buildCollaborationLinks(["security", "backend", "frontend"])).toHaveLength(6);
  });

  it("escalates low-confidence work without reviewing every focused task", () => {
    const routing: TaskRouting = {
      roles: ["frontend"],
      peerReview: false,
      complexity: "simple",
      contextBudgetChars: 32_000,
    };
    expect(needsCrossReview(routing, [report("frontend")])).toBe(false);
    expect(needsCrossReview(routing, [report("frontend", 0.5)])).toBe(true);
    expect(peerReportsFor("frontend", [report("frontend")])).toHaveLength(1);
  });
});
