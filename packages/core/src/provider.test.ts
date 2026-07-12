import { describe, expect, it } from "vitest";
import { parseProviderPreference } from "./provider.js";

describe("provider preference", () => {
  it("accepts supported providers", () => {
    expect(parseProviderPreference("claude")).toBe("claude");
    expect(parseProviderPreference("codex")).toBe("codex");
    expect(parseProviderPreference("openai-api")).toBe("openai-api");
  });

  it("falls back to auto for invalid values", () => {
    expect(parseProviderPreference("unknown")).toBe("auto");
  });
});
