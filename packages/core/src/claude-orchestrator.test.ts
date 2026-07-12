import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseClaudeStructuredOutput } from "./claude-orchestrator.js";

const diagnosticSchema = z.object({
  status: z.literal("connected"),
  provider: z.literal("claude-code"),
});

describe("Claude structured output", () => {
  it("parses the CLI structured_output envelope", () => {
    const result = parseClaudeStructuredOutput(JSON.stringify({
      is_error: false,
      structured_output: { status: "connected", provider: "claude-code" },
    }), diagnosticSchema);

    expect(result).toEqual({ status: "connected", provider: "claude-code" });
  });

  it("supports JSON returned through the result field", () => {
    const result = parseClaudeStructuredOutput(JSON.stringify({
      result: JSON.stringify({ status: "connected", provider: "claude-code" }),
    }), diagnosticSchema);

    expect(result.provider).toBe("claude-code");
  });

  it("rejects invalid structured data", () => {
    expect(() => parseClaudeStructuredOutput(JSON.stringify({
      structured_output: { status: "connected", provider: "unexpected" },
    }), diagnosticSchema)).toThrow();
  });
});
