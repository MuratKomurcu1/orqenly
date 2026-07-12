import { describe, expect, it } from "vitest";
import { createTask } from "./orchestrator.js";
import { routeTask } from "./routing.js";

describe("task routing", () => {
  it("routes a focused UI task without invoking every specialist", () => {
    const routing = routeTask(createTask("Fix the responsive React navigation", ".", "build"));
    expect(routing.roles).toEqual(["frontend"]);
    expect(routing.peerReview).toBe(false);
    expect(routing.contextBudgetChars).toBe(32_000);
  });

  it("adds security ownership and peer review for high-risk builds", () => {
    const routing = routeTask(createTask("Build an authenticated payment API", ".", "build"));
    expect(routing.roles).toEqual(expect.arrayContaining(["security", "backend"]));
    expect(routing.peerReview).toBe(true);
    expect(routing.complexity).toBe("high");
  });

  it("routes Turkish task descriptions", () => {
    const routing = routeTask(createTask("Guvenli bir odeme API servisi gelistir", ".", "build"));
    expect(routing.roles).toEqual(expect.arrayContaining(["security", "backend"]));
  });

  it("routes a Turkish read-only website security review without every specialist", () => {
    const routing = routeTask(createTask("Bu sitenin kontrol acigi var mi, bir seyleri degistirmeden analiz et", ".", "build"));
    expect(routing.roles).toEqual(["security", "frontend"]);
    expect(routing.peerReview).toBe(false);
  });
});
