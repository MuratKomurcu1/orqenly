import { describe, expect, it } from "vitest";
import { OrchestrationResultSchema } from "@orqenly/contracts";
import { buildCodexOutputSchema } from "./codex-orchestrator.js";

describe("Codex structured output schema", () => {
  it("requires every object property and makes optional contract fields nullable", () => {
    const schema = buildCodexOutputSchema(OrchestrationResultSchema) as any;
    expect(schema.required).toContain("traceId");
    expect(schema.properties.traceId.anyOf).toContainEqual({ type: "null" });

    const report = schema.properties.reports.items;
    const finding = report.properties.findings.items;
    expect(finding.required).toEqual(Object.keys(finding.properties));
    expect(finding.properties.file.anyOf).toContainEqual({ type: "null" });

    expect(schema.properties.proposedActions.items.oneOf).toBeUndefined();
    for (const action of schema.properties.proposedActions.items.anyOf) {
      expect(action.required).toEqual(Object.keys(action.properties));
      expect(action.properties.dependsOn.anyOf).toContainEqual({ type: "null" });
    }
  });
});
