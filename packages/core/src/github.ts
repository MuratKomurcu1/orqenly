import { spawn } from "node:child_process";

export interface GitHubRepositoryRef {
  owner: string;
  repo: string;
}

interface GitHubItem {
  number: number;
  title: string;
  state: string;
  html_url: string;
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

export function parseGitHubRemote(remote: string): GitHubRepositoryRef | undefined {
  const value = remote.trim().replace(/\.git$/, "");
  const match = value.match(/^(?:https?:\/\/github\.com\/|git@github\.com:)([^/]+)\/([^/]+)$/i);
  if (!match?.[1] || !match[2]) return undefined;
  return { owner: match[1], repo: match[2] };
}

async function gitOrigin(workspaceRoot: string): Promise<string | undefined> {
  return await new Promise((resolve) => {
    const child = spawn("git", ["remote", "get-url", "origin"], {
      cwd: workspaceRoot,
      shell: false,
      windowsHide: true,
    });
    let output = "";
    child.stdout.on("data", (data: Buffer) => { output += data.toString(); });
    child.on("error", () => resolve(undefined));
    child.on("close", (code) => resolve(code === 0 ? output.trim() : undefined));
  });
}

export class GitHubReader {
  constructor(private readonly token: string) {
    if (!token.trim()) throw new Error("GitHub token is required");
  }

  private async request(path: string): Promise<string> {
    const response = await fetch(`https://api.github.com${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "orqenly-local",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`GitHub API returned ${response.status}`);
    return await response.text();
  }

  async repositoryDigest(ref: GitHubRepositoryRef): Promise<string> {
    const base = `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
    const [repoText, pullsText, issuesText] = await Promise.all([
      this.request(base),
      this.request(`${base}/pulls?state=open&per_page=20`),
      this.request(`${base}/issues?state=open&per_page=20`),
    ]);
    const repo = parseJson<{ full_name: string; default_branch: string; private: boolean; description: string | null }>(repoText);
    const pulls = parseJson<GitHubItem[]>(pullsText);
    const issues = parseJson<Array<GitHubItem & { pull_request?: unknown }>>(issuesText)
      .filter((item) => !item.pull_request);
    return JSON.stringify({
      repository: {
        fullName: repo.full_name,
        defaultBranch: repo.default_branch,
        private: repo.private,
        description: repo.description,
      },
      openPullRequests: pulls.map(({ number, title, state, html_url }) => ({ number, title, state, url: html_url })),
      openIssues: issues.map(({ number, title, state, html_url }) => ({ number, title, state, url: html_url })),
    }, null, 2);
  }
}

export async function buildGitHubDigest(workspaceRoot: string, token: string): Promise<string | undefined> {
  const remote = await gitOrigin(workspaceRoot);
  const ref = remote ? parseGitHubRemote(remote) : undefined;
  if (!ref) return undefined;
  return await new GitHubReader(token).repositoryDigest(ref);
}
