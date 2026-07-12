import type { Orchestrator } from "./loop.js";
import { ClaudeCliOrchestrator, isClaudeAuthenticated, verifyClaudeConnection } from "./claude-orchestrator.js";
import { CodexCliOrchestrator, isCodexChatGptAuthenticated, verifyCodexConnection } from "./codex-orchestrator.js";
import { OrqenlyOpenAiOrchestrator, verifyOpenAiConnection } from "./orchestrator.js";

export const providerPreferences = ["auto", "openai-api", "codex", "claude"] as const;
export type ProviderPreference = typeof providerPreferences[number];
export type ActiveProvider = Exclude<ProviderPreference, "auto">;

export function parseProviderPreference(value: string | undefined): ProviderPreference {
  return providerPreferences.includes(value as ProviderPreference)
    ? value as ProviderPreference
    : "auto";
}

export async function resolveProvider(preference: ProviderPreference = "auto"): Promise<ActiveProvider> {
  if (preference === "openai-api") {
    if (!process.env.OPENAI_API_KEY?.trim()) throw new Error("OpenAI API provider selected, but no API key is configured");
    return preference;
  }
  if (preference === "codex") {
    if (!await isCodexChatGptAuthenticated()) throw new Error("Codex provider selected, but Codex CLI is not signed in with ChatGPT");
    return preference;
  }
  if (preference === "claude") {
    if (!await isClaudeAuthenticated()) throw new Error("Claude provider selected, but Claude Code is not signed in and no Anthropic API key is configured");
    return preference;
  }

  if (process.env.OPENAI_API_KEY?.trim()) return "openai-api";
  if (await isCodexChatGptAuthenticated()) return "codex";
  if (await isClaudeAuthenticated()) return "claude";
  throw new Error("No connected provider found. Configure OpenAI API, sign in to Codex with ChatGPT, or sign in to Claude Code");
}

export async function createDefaultOrchestrator(
  preference = parseProviderPreference(process.env.ORQENLY_PROVIDER),
): Promise<Orchestrator> {
  const provider = await resolveProvider(preference);
  if (provider === "openai-api") return new OrqenlyOpenAiOrchestrator();
  if (provider === "codex") return new CodexCliOrchestrator();
  return new ClaudeCliOrchestrator();
}

export async function verifyProviderConnection(
  workspaceRoot: string,
  preference = parseProviderPreference(process.env.ORQENLY_PROVIDER),
): Promise<{ status: "connected"; provider: "openai-api" | "codex-cli-chatgpt" | "claude-code" }> {
  const provider = await resolveProvider(preference);
  if (provider === "openai-api") return await verifyOpenAiConnection();
  if (provider === "codex") return await verifyCodexConnection(workspaceRoot);
  return await verifyClaudeConnection(workspaceRoot);
}
