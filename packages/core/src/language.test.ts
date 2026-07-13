import { describe, expect, it } from "vitest";
import { detectResponseLanguage, responseLanguageInstruction } from "./language.js";

describe("response language", () => {
  it("detects both native and ASCII Turkish requests", () => {
    expect(detectResponseLanguage("Bunları güvenli biçimde uygula")).toBe("tr");
    expect(detectResponseLanguage("bu sitenin aciklarini analiz et")).toBe("tr");
    expect(responseLanguageInstruction("tamam bunlari uygula")).toContain("Turkish");
  });

  it("defaults to English for English requests", () => {
    expect(detectResponseLanguage("Review this API implementation")).toBe("en");
  });
});
