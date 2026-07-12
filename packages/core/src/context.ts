import type { TaskRequest } from "@orqenly/contracts";
import { buildGitHubDigest } from "./github.js";
import { buildWorkspaceDigest } from "./workspace.js";

type GitHubContextLoader = typeof buildGitHubDigest;

export interface TaskContextOptions {
  maxChars?: number;
}

export async function buildTaskContext(
  task: TaskRequest,
  githubToken = process.env.GITHUB_TOKEN,
  githubLoader: GitHubContextLoader = buildGitHubDigest,
  options: TaskContextOptions = {},
): Promise<string> {
  const query = `${task.mode}\n${task.prompt}\n${task.constraints.join("\n")}`;
  const totalBudget = options.maxChars;
  const workspaceBudget = totalBudget && task.includeGitHub && githubToken
    ? Math.max(8_000, Math.floor(totalBudget * 0.8))
    : totalBudget;
  let digest = await buildWorkspaceDigest(task.workspaceRoot, query, {
    ...(workspaceBudget === undefined ? {} : { maxChars: workspaceBudget }),
  });
  if (task.includeGitHub && githubToken) {
    const github = await githubLoader(task.workspaceRoot, githubToken);
    if (github) {
      const remaining = totalBudget === undefined ? github.length : Math.max(0, totalBudget - digest.length - 36);
      digest += `\n\nUSER-AUTHORIZED GITHUB METADATA:\n${github.slice(0, remaining)}`;
    }
  }
  return totalBudget === undefined ? digest : digest.slice(0, totalBudget);
}
