import { describe, expect, it } from "vitest";
import { selectRelevantMemories } from "./memory.js";

describe("workspace memory retrieval", () => {
  it("selects relevant entries instead of sending the whole memory store", () => {
    const selected = selectRelevantMemories("fix postgres migration", [
      "Use React server components for the dashboard.",
      "Postgres migrations must remain backward compatible.",
      "Marketing copy uses sentence case.",
    ]);
    expect(selected).toEqual(["Postgres migrations must remain backward compatible."]);
  });

  it("uses a bounded recent fallback when no terms match", () => {
    expect(selectRelevantMemories("unrelated", ["one preference", "two preference", "three preference", "four preference"]))
      .toEqual(["four preference", "three preference", "two preference"]);
  });
});
