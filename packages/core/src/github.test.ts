import { describe, expect, it } from "vitest";
import { parseGitHubRemote } from "./github.js";

describe("GitHub remote parser", () => {
  it("parses HTTPS and SSH GitHub remotes", () => {
    expect(parseGitHubRemote("https://github.com/openai/openai-agents-js.git")).toEqual({ owner: "openai", repo: "openai-agents-js" });
    expect(parseGitHubRemote("git@github.com:openai/openai-agents-js.git")).toEqual({ owner: "openai", repo: "openai-agents-js" });
  });

  it("rejects non-GitHub and malformed remotes", () => {
    expect(parseGitHubRemote("https://example.com/a/b.git")).toBeUndefined();
    expect(parseGitHubRemote("file:///tmp/repo")).toBeUndefined();
  });
});
