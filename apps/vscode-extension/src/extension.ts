import * as vscode from "vscode";
import type { ApprovalMode, OrchestrationResult, ProposedAction, TaskMode } from "@orqenly/contracts";
import {
  buildPriorRunContext,
  createTask,
  createDefaultOrchestrator,
  getClaudeCliStatus,
  getCodexCliStatus,
  isFollowUpRequest,
  parseProviderPreference,
  routeTask,
  selectRelevantMemories,
  verifyProviderConnection,
  runEngineeringLoop,
  type LoopIteration,
  type ProviderPreference,
} from "@orqenly/core";

const apiKeySecret = "orqenly.openaiApiKey";
const anthropicApiKeySecret = "orqenly.anthropicApiKey";
const workspaceMemoryKey = "orqenly.workspaceMemory.v1";

interface MemoryEntry {
  id: string;
  text: string;
  createdAt: string;
}

function safeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/Codex CLI is not signed in/i.test(raw)) return "Codex is not signed in. Sign in with ChatGPT and retry.";
  if (/Codex usage limit/i.test(raw)) return "Codex usage limit was reached. Check your ChatGPT plan and retry later.";
  if (/Codex rejected.*structured output contract/i.test(raw)) return "This Orqenly version is not compatible with the installed Codex structured-output contract.";
  if (/Codex CLI failed/i.test(raw)) return "Codex could not complete this run. Test the connection and retry.";
  if (/Claude provider selected.*not signed in/i.test(raw)) return "Claude is not signed in. Sign in with Claude and retry.";
  if (/Claude Code failed/i.test(raw)) return "Claude could not complete this run. Test the connection and retry.";
  if (/No connected provider/i.test(raw)) return "No model provider is connected. Choose Codex, Claude, or configure an API key.";
  if (/timed out/i.test(raw)) return "The model provider timed out. Retry the run or choose another provider.";
  return "The engineering run failed without a safe diagnostic. Open Orqenly logs for the error category.";
}

interface RunMessage {
  type: "run";
  prompt: string;
  mode: TaskMode;
  approvalMode: ApprovalMode;
  includeGitHub: boolean;
  allowResearch: boolean;
  provider: ProviderPreference;
  includeMemory: boolean;
}

class OrqenlyViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private running = false;
  private abortController: AbortController | undefined;
  private lastResult: OrchestrationResult | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: unknown) => void this.handleMessage(message));
    void this.postEnvironment();
  }

  private memories(): MemoryEntry[] {
    return this.context.workspaceState.get<MemoryEntry[]>(workspaceMemoryKey, []);
  }

  async manageMemory(): Promise<void> {
    const memories = this.memories();
    const items: Array<vscode.QuickPickItem & { action: "add" | "remove" | "clear"; id?: string }> = [
      { label: "$(add) Add workspace memory", description: "A convention, decision, or preference", action: "add" },
      ...memories.map((entry) => ({
        label: entry.text,
        description: "Remove this memory",
        action: "remove" as const,
        id: entry.id,
      })),
    ];
    if (memories.length > 0) items.push({ label: "$(trash) Clear workspace memory", action: "clear" });
    const selected = await vscode.window.showQuickPick(items, {
      title: "Orqenly Workspace Memory",
      placeHolder: "Choose an action or memory",
    });
    if (!selected) return;
    if (selected.action === "add") {
      const text = await vscode.window.showInputBox({
        title: "Add Workspace Memory",
        prompt: "Stored locally for this workspace and included only when Memory is enabled.",
        placeHolder: "Example: Use PostgreSQL migrations and keep public APIs backward compatible.",
        validateInput: (value) => value.trim().length < 3 ? "Enter at least three characters." : undefined,
        ignoreFocusOut: true,
      });
      if (!text?.trim()) return;
      await this.context.workspaceState.update(workspaceMemoryKey, [
        ...memories,
        { id: crypto.randomUUID(), text: text.trim().slice(0, 1_000), createdAt: new Date().toISOString() },
      ].slice(-50));
    } else if (selected.action === "remove" && selected.id) {
      await this.context.workspaceState.update(workspaceMemoryKey, memories.filter((entry) => entry.id !== selected.id));
    } else if (selected.action === "clear") {
      const confirmation = await vscode.window.showWarningMessage(
        "Clear all Orqenly memories for this workspace?",
        { modal: true },
        "Clear memory",
      );
      if (confirmation === "Clear memory") await this.context.workspaceState.update(workspaceMemoryKey, []);
    }
    await this.postEnvironment();
  }

  private async postEnvironment(): Promise<void> {
    const config = vscode.workspace.getConfiguration("orqenly");
    const codexPath = config.get("codexPath", "codex");
    const claudePath = config.get("claudePath", "claude");
    const preference = parseProviderPreference(config.get("provider", "auto"));
    const [key, anthropicKey, github, codex, claude] = await Promise.all([
      this.context.secrets.get(apiKeySecret),
      this.context.secrets.get(anthropicApiKeySecret),
      this.context.secrets.get("orqenly.githubToken"),
      getCodexCliStatus(codexPath),
      getClaudeCliStatus(claudePath),
    ]);
    const availability = {
      "openai-api": Boolean(key),
      codex: codex.authenticated,
      claude: Boolean(anthropicKey || claude.authenticated),
    };
    const active = preference === "auto"
      ? availability["openai-api"] ? "openai-api" : availability.codex ? "codex" : availability.claude ? "claude" : undefined
      : preference;
    const labels = { "openai-api": "OpenAI API", codex: "Codex / ChatGPT", claude: "Claude" } as const;
    this.post({
      type: "environment",
      provider: active ? labels[active] : "Not connected",
      preference,
      connected: active ? availability[active] : false,
      codex,
      claude: { ...claude, authenticated: availability.claude },
      github: Boolean(github),
      memoryCount: this.memories().length,
      workspace: vscode.workspace.workspaceFolders?.[0]?.name ?? "No workspace",
    });
  }

  private async handleMessage(message: unknown): Promise<void> {
    if (!message || typeof message !== "object" || !("type" in message)) return;
    if ((message as { type: string }).type === "ready") {
      await this.postEnvironment();
      return;
    }
    if ((message as { type: string }).type === "configureKey") {
      await vscode.commands.executeCommand("orqenly.configureApiKey");
      await this.postEnvironment();
      return;
    }
    if ((message as { type: string }).type === "configureAnthropicKey") {
      await vscode.commands.executeCommand("orqenly.configureAnthropicApiKey");
      await this.postEnvironment();
      return;
    }
    if ((message as { type: string }).type === "selectProvider") {
      const provider = parseProviderPreference((message as { provider?: string }).provider);
      await vscode.workspace.getConfiguration("orqenly").update("provider", provider, vscode.ConfigurationTarget.Global);
      await this.postEnvironment();
      return;
    }
    if ((message as { type: string }).type === "connectGitHub") {
      await vscode.commands.executeCommand("orqenly.connectGitHub");
      await this.postEnvironment();
      return;
    }
    if ((message as { type: string }).type === "manageMemory") {
      await this.manageMemory();
      return;
    }
    if ((message as { type: string }).type === "installCodex") {
      const terminal = vscode.window.createTerminal({ name: "Orqenly Setup" });
      terminal.show();
      terminal.sendText("npm install -g @openai/codex", true);
      this.output.appendLine("Opened Codex CLI installation in the integrated terminal.");
      return;
    }
    if ((message as { type: string }).type === "connectCodex") {
      const codexPath = vscode.workspace.getConfiguration("orqenly").get("codexPath", "codex");
      const terminal = vscode.window.createTerminal({
        name: "Orqenly Sign In",
        shellPath: codexPath,
        shellArgs: ["login"],
      });
      terminal.show();
      this.output.appendLine("Opened ChatGPT sign-in through Codex CLI.");
      const watcher = vscode.window.onDidCloseTerminal((closed) => {
        if (closed === terminal) {
          watcher.dispose();
          void this.postEnvironment();
        }
      });
      return;
    }
    if ((message as { type: string }).type === "installClaude") {
      const terminal = vscode.window.createTerminal({ name: "Orqenly Claude Setup" });
      terminal.show();
      terminal.sendText("npm install -g @anthropic-ai/claude-code", true);
      this.output.appendLine("Opened Claude Code installation in the integrated terminal.");
      return;
    }
    if ((message as { type: string }).type === "connectClaude") {
      const claudePath = vscode.workspace.getConfiguration("orqenly").get("claudePath", "claude");
      const terminal = vscode.window.createTerminal({
        name: "Orqenly Claude Sign In",
        shellPath: claudePath,
        shellArgs: ["auth", "login", "--claudeai"],
      });
      terminal.show();
      this.output.appendLine("Opened Claude subscription sign-in through Claude Code.");
      const watcher = vscode.window.onDidCloseTerminal((closed) => {
        if (closed === terminal) {
          watcher.dispose();
          void this.postEnvironment();
        }
      });
      return;
    }
    if ((message as { type: string }).type === "refreshEnvironment") {
      await this.postEnvironment();
      return;
    }
    if ((message as { type: string }).type === "cancel") {
      this.abortController?.abort();
      this.output.appendLine("Cancellation requested by user.");
      return;
    }
    if ((message as { type: string }).type !== "run" || this.running) return;
    await this.runTask(message as RunMessage);
  }

  private post(payload: object): void {
    void this.view?.webview.postMessage(payload);
  }

  private async approve(action: ProposedAction): Promise<boolean> {
    const target = action.type === "write_file"
      ? action.path
      : `${action.program} ${action.args.join(" ")}`;
    const decision = await vscode.window.showWarningMessage(
      `${action.type} [${action.risk}] ${target}\n${action.rationale}`,
      { modal: true },
      "Allow",
      "Reject",
    );
    return decision === "Allow";
  }

  private async runTask(message: RunMessage): Promise<void> {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (!workspace) {
      this.post({ type: "error", message: "Open a workspace folder first." });
      return;
    }
    if (!vscode.workspace.isTrusted) {
      this.post({ type: "error", message: "Trust this workspace before running agents or applying changes." });
      return;
    }
    const key = await this.context.secrets.get(apiKeySecret);
    if (message.prompt.trim().length < 3) return;

    this.running = true;
    this.abortController = new AbortController();
    this.output.appendLine(`[${new Date().toISOString()}] Run started (${message.mode}, approval=${message.approvalMode}).`);
    const previousKey = process.env.OPENAI_API_KEY;
    const previousAnthropicKey = process.env.ANTHROPIC_API_KEY;
    const previousGitHubToken = process.env.GITHUB_TOKEN;
    const previousModel = process.env.ORQENLY_OPENAI_MODEL;
    const previousCodexPath = process.env.ORQENLY_CODEX_PATH;
    const previousClaudePath = process.env.ORQENLY_CLAUDE_PATH;
    const previousClaudeModel = process.env.ORQENLY_CLAUDE_MODEL;
    const previousProvider = process.env.ORQENLY_PROVIDER;
    if (key) process.env.OPENAI_API_KEY = key;
    try {
      const config = vscode.workspace.getConfiguration("orqenly");
      process.env.ORQENLY_CODEX_PATH = config.get("codexPath", "codex");
      process.env.ORQENLY_CLAUDE_PATH = config.get("claudePath", "claude");
      process.env.ORQENLY_CLAUDE_MODEL = config.get("claudeModel", "");
      process.env.ORQENLY_PROVIDER = message.provider;
      const anthropicKey = await this.context.secrets.get(anthropicApiKeySecret);
      if (anthropicKey) process.env.ANTHROPIC_API_KEY = anthropicKey;
      const githubToken = message.includeGitHub
        ? await this.context.secrets.get("orqenly.githubToken")
        : undefined;
      if (key) process.env.ORQENLY_OPENAI_MODEL = config.get("model", "gpt-5.6");
      if (githubToken) process.env.GITHUB_TOKEN = githubToken;
      const orchestrator = await createDefaultOrchestrator(message.provider);
      const task = createTask(message.prompt, workspace.uri.fsPath, message.mode);
      const memoryConstraints = message.includeMemory
        ? selectRelevantMemories(message.prompt, this.memories().map((entry) => entry.text))
          .map((text) => `Workspace memory: ${text}`)
        : [];
      const followUpConstraints = this.lastResult && isFollowUpRequest(message.prompt)
        ? [buildPriorRunContext(this.lastResult)]
        : [];
      const configuredTask = {
        ...task,
        constraints: [...memoryConstraints, ...followUpConstraints],
        allowNetwork: message.allowResearch,
        includeGitHub: Boolean(githubToken),
      };
      const routing = routeTask(configuredTask);
      this.post({ type: "started", agents: routing.roles });
      const result = await runEngineeringLoop(
        orchestrator,
        configuredTask,
        {
          approvalMode: message.approvalMode,
          maxIterations: config.get("maxIterations", 8),
          approve: (action) => this.approve(action),
          onIteration: (iteration: LoopIteration) => this.post({ type: "iteration", iteration }),
          onProgress: (progress) => this.post({ type: "progress", progress }),
          signal: this.abortController.signal,
        },
      );
      this.output.appendLine(`[${new Date().toISOString()}] Run finished (${result.status}, iterations=${result.iterations.length}).`);
      this.lastResult = result.final;
      this.post({ type: "completed", result });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        this.output.appendLine(`[${new Date().toISOString()}] Run cancelled.`);
        this.post({ type: "cancelled" });
      } else {
        const message = safeErrorMessage(error);
        this.output.appendLine(`[${new Date().toISOString()}] Run failed: ${message}`);
        this.post({ type: "error", message });
      }
    } finally {
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previousKey;
      if (previousAnthropicKey === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = previousAnthropicKey;
      if (previousGitHubToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = previousGitHubToken;
      if (previousModel === undefined) delete process.env.ORQENLY_OPENAI_MODEL;
      else process.env.ORQENLY_OPENAI_MODEL = previousModel;
      if (previousCodexPath === undefined) delete process.env.ORQENLY_CODEX_PATH;
      else process.env.ORQENLY_CODEX_PATH = previousCodexPath;
      if (previousClaudePath === undefined) delete process.env.ORQENLY_CLAUDE_PATH;
      else process.env.ORQENLY_CLAUDE_PATH = previousClaudePath;
      if (previousClaudeModel === undefined) delete process.env.ORQENLY_CLAUDE_MODEL;
      else process.env.ORQENLY_CLAUDE_MODEL = previousClaudeModel;
      if (previousProvider === undefined) delete process.env.ORQENLY_PROVIDER;
      else process.env.ORQENLY_PROVIDER = previousProvider;
      this.abortController = undefined;
      this.running = false;
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body { margin: 0; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); font-family: var(--vscode-font-family); font-size: 13px; line-height: 1.45; }
    button, textarea, input, select { font: inherit; letter-spacing: 0; }
    button { color: inherit; cursor: pointer; }
    button:focus-visible, textarea:focus-visible, input:focus-visible, select:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
    .shell { width: 100%; min-width: 220px; }
    .topbar { position: sticky; top: 0; z-index: 4; display: flex; align-items: center; min-height: 52px; padding: 9px 12px; border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); background: var(--vscode-sideBar-background); }
    .brand { display: flex; align-items: center; min-width: 0; gap: 9px; flex: 1; }
    .brand-mark { display: grid; place-items: center; width: 28px; height: 28px; flex: 0 0 28px; border: 1px solid var(--vscode-focusBorder); border-radius: 4px; color: var(--vscode-focusBorder); font-size: 10px; font-weight: 700; }
    .brand-copy { min-width: 0; }
    .brand-name { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .provider { display: flex; align-items: center; gap: 5px; color: var(--vscode-descriptionForeground); font-size: 11px; white-space: nowrap; }
    .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--vscode-testing-iconQueued); }
    .dot.connected { background: var(--vscode-testing-iconPassed); }
    .top-actions { display: flex; gap: 4px; margin-left: 8px; }
    .tool-button { min-width: 32px; height: 28px; padding: 0 7px; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--vscode-descriptionForeground); font-size: 11px; }
    .tool-button:hover { color: var(--vscode-foreground); background: var(--vscode-toolbar-hoverBackground); }
    .workspace { display: flex; align-items: center; min-height: 32px; padding: 6px 12px; border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); color: var(--vscode-descriptionForeground); font-size: 11px; }
    .workspace strong { overflow: hidden; margin-left: 5px; color: var(--vscode-foreground); font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
    .setup { padding: 10px 12px; border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); background: var(--vscode-editorWarning-background, var(--vscode-sideBar-background)); }
    .setup[hidden] { display: none; }
    .setup-title { margin-bottom: 2px; font-size: 12px; font-weight: 600; }
    .setup-copy { margin-bottom: 8px; color: var(--vscode-descriptionForeground); font-size: 11px; }
    .setup-actions { display: flex; gap: 6px; }
    .setup-button { min-height: 28px; padding: 4px 9px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 4px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); font-size: 11px; }
    .setup-button.secondary { color: var(--vscode-foreground); background: var(--vscode-button-secondaryBackground); }
    main { padding: 12px; }
    .section { padding: 0 0 14px; }
    .section + .section { padding-top: 13px; border-top: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); }
    .section-label { display: flex; align-items: center; justify-content: space-between; margin: 0 0 7px; color: var(--vscode-descriptionForeground); font-size: 11px; font-weight: 600; text-transform: uppercase; }
    .counter { font-weight: 400; text-transform: none; }
    .provider-picker { display: grid; grid-template-columns: minmax(72px, auto) minmax(0, 1fr); align-items: center; gap: 9px; margin-bottom: 9px; color: var(--vscode-descriptionForeground); font-size: 11px; }
    .provider-picker select { width: 100%; height: 30px; padding: 0 7px; border: 1px solid var(--vscode-dropdown-border, var(--vscode-input-border)); border-radius: 4px; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); }
    .mode-tabs { display: grid; grid-template-columns: repeat(5, minmax(42px, 1fr)); height: 30px; margin-bottom: 9px; border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); border-radius: 4px; overflow: hidden; }
    .mode-tab { min-width: 0; padding: 0 3px; border: 0; border-right: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); background: var(--vscode-input-background); color: var(--vscode-descriptionForeground); font-size: 11px; }
    .mode-tab:last-child { border-right: 0; }
    .mode-tab.active { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
    textarea { display: block; width: 100%; min-height: 142px; max-height: 40vh; resize: vertical; padding: 9px 10px; border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); border-radius: 4px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); }
    textarea::placeholder { color: var(--vscode-input-placeholderForeground); }
    .approval { display: grid; grid-template-columns: repeat(3, 1fr); height: 32px; border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); border-radius: 4px; overflow: hidden; }
    .approval-button { min-width: 0; border: 0; border-right: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); background: var(--vscode-input-background); color: var(--vscode-descriptionForeground); font-size: 11px; }
    .approval-button:last-child { border-right: 0; }
    .approval-button.active { color: var(--vscode-foreground); background: var(--vscode-list-activeSelectionBackground); }
    .switches { display: grid; gap: 7px; margin-top: 10px; }
    .switch-row { display: flex; align-items: center; min-height: 28px; gap: 9px; cursor: pointer; }
    .switch-row input { position: absolute; opacity: 0; pointer-events: none; }
    .switch { position: relative; width: 28px; height: 16px; flex: 0 0 28px; border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); border-radius: 8px; background: var(--vscode-input-background); }
    .switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 10px; height: 10px; border-radius: 50%; background: var(--vscode-descriptionForeground); transition: transform 120ms ease; }
    .switch-row input:checked + .switch { border-color: var(--vscode-button-background); background: var(--vscode-button-background); }
    .switch-row input:checked + .switch::after { transform: translateX(12px); background: var(--vscode-button-foreground); }
    .switch-copy { min-width: 0; }
    .switch-title { font-size: 12px; }
    .switch-meta { overflow: hidden; color: var(--vscode-descriptionForeground); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
    .agents { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1px; border: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); border-radius: 4px; overflow: hidden; background: var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); }
    .agent { display: flex; align-items: center; min-height: 34px; padding: 6px 8px; gap: 7px; background: var(--vscode-sideBar-background); }
    .agent:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .agent-state { width: 7px; height: 7px; flex: 0 0 7px; border: 1px solid var(--vscode-descriptionForeground); border-radius: 50%; }
    .agent.busy .agent-state { border-color: var(--vscode-progressBar-background); border-top-color: transparent; animation: spin 800ms linear infinite; }
    .agent.done .agent-state { border: 0; background: var(--vscode-testing-iconPassed); }
    .agent.failed .agent-state { border: 0; background: var(--vscode-testing-iconFailed); }
    .agent-name { overflow: hidden; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .run { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 36px; margin-top: 12px; padding: 7px 12px; border: 0; border-radius: 4px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); font-weight: 600; }
    .run:hover { background: var(--vscode-button-hoverBackground); }
    .run:disabled { cursor: default; opacity: .6; }
    .run.cancel { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
    .run.cancel:hover { background: var(--vscode-button-secondaryHoverBackground); }
    .run-secondary { margin-left: 7px; font-size: 10px; font-weight: 400; opacity: .78; }
    .activity { display: flex; align-items: flex-start; min-height: 34px; padding: 8px 0 0; gap: 8px; color: var(--vscode-descriptionForeground); font-size: 11px; }
    .activity-mark { width: 7px; height: 7px; flex: 0 0 7px; margin-top: 4px; border-radius: 50%; background: var(--vscode-testing-iconQueued); }
    .activity.running .activity-mark { background: var(--vscode-progressBar-background); box-shadow: 0 0 0 3px color-mix(in srgb, var(--vscode-progressBar-background) 20%, transparent); }
    .activity.success .activity-mark { background: var(--vscode-testing-iconPassed); }
    .activity.error .activity-mark { background: var(--vscode-testing-iconFailed); }
    .result { padding-bottom: 20px; }
    .result[hidden] { display: none; }
    .result-summary { margin: 0 0 12px; color: var(--vscode-foreground); white-space: pre-wrap; }
    .result-heading { margin: 14px 0 6px; color: var(--vscode-descriptionForeground); font-size: 10px; font-weight: 600; text-transform: uppercase; }
    .gate, .action-line { display: grid; grid-template-columns: 14px 1fr; gap: 6px; padding: 5px 0; border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, transparent); font-size: 11px; }
    .pass { color: var(--vscode-testing-iconPassed); }
    .fail { color: var(--vscode-testing-iconFailed); }
    details { border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); }
    summary { display: flex; align-items: center; justify-content: space-between; min-height: 34px; cursor: pointer; font-size: 11px; font-weight: 600; }
    .report-body { padding: 0 0 9px; color: var(--vscode-descriptionForeground); font-size: 11px; white-space: pre-wrap; }
    .confidence { font-weight: 400; color: var(--vscode-descriptionForeground); }
    html, body, .shell { height: 100%; }
    .shell { display: flex; flex-direction: column; }
    .topbar { position: relative; min-height: 46px; padding: 7px 10px; }
    .brand-mark { width: 26px; height: 26px; flex-basis: 26px; }
    .top-actions, .workspace { display: none; }
    main { display: flex; flex: 1; min-height: 0; flex-direction: column; padding: 0; }
    .conversation { display: flex; min-height: 0; flex: 1; flex-direction: column; overflow-y: auto; padding: 12px; }
    .empty-state { display: grid; min-height: 150px; flex: 1; place-content: center; padding: 24px 18px; color: var(--vscode-descriptionForeground); text-align: center; }
    .empty-state[hidden] { display: none; }
    .empty-title { margin-bottom: 4px; color: var(--vscode-foreground); font-size: 13px; font-weight: 600; }
    .empty-copy { max-width: 300px; font-size: 11px; }
    .agent-strip { display: flex; flex-wrap: wrap; gap: 5px; padding: 4px 0 8px; }
    .agent-strip[hidden] { display: none; }
    .agent { min-height: 24px; padding: 3px 7px; border: 1px solid var(--vscode-widget-border); border-radius: 4px; background: transparent; }
    .agent[hidden] { display: none; }
    .composer { flex: 0 0 auto; padding: 8px 10px 10px; border-top: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); background: var(--vscode-sideBar-background); }
    .prompt-surface { overflow: visible; border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); border-radius: 4px; background: var(--vscode-input-background); }
    .prompt-surface textarea { min-height: 96px; max-height: 34vh; padding: 10px; border: 0; border-radius: 4px 4px 0 0; background: transparent; resize: vertical; }
    .composer-footer { display: flex; align-items: center; gap: 5px; min-height: 40px; padding: 5px 6px; border-top: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); }
    .compact-select, .memory-button, .more summary { height: 28px; min-width: 0; padding: 0 7px; border: 1px solid transparent; border-radius: 4px; font-size: 11px; }
    .memory-button, .more summary { color: var(--vscode-foreground); background: transparent; }
    .compact-select:hover, .memory-button:hover, .more summary:hover { color: var(--vscode-foreground); background: var(--vscode-toolbar-hoverBackground); }
    .compact-select { max-width: 116px; border-color: var(--vscode-dropdown-border, var(--vscode-input-border)); color: var(--vscode-dropdown-foreground, var(--vscode-foreground)); background: var(--vscode-dropdown-background, var(--vscode-input-background)); }
    .compact-select option { color: var(--vscode-dropdown-foreground, var(--vscode-foreground)); background: var(--vscode-dropdown-background, var(--vscode-input-background)); }
    .memory-button { white-space: nowrap; }
    .more { position: relative; border: 0; }
    .more summary { display: flex; min-height: 28px; align-items: center; font-weight: 400; list-style: none; }
    .more summary::-webkit-details-marker { display: none; }
    .more-menu { position: absolute; right: 0; bottom: 34px; z-index: 8; width: 210px; padding: 6px; border: 1px solid var(--vscode-widget-border); border-radius: 4px; background: var(--vscode-menu-background); box-shadow: 0 4px 14px var(--vscode-widget-shadow); }
    .more-menu .switch-row { min-height: 34px; padding: 3px 5px; }
    .run { width: 30px; min-width: 30px; min-height: 30px; margin: 0 0 0 auto; padding: 0; }
    .run-secondary { display: none; }
    .counter { min-width: 18px; margin-left: auto; color: var(--vscode-descriptionForeground); font-size: 10px; text-align: right; }
    .activity { min-height: 28px; padding: 5px 0; }
    .result { padding: 0 0 18px; }
    @media (max-width: 360px) { .compact-select { max-width: 88px; padding: 0 4px; } .counter { display: none; } .composer-footer { gap: 2px; } }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">OQ</div>
        <div class="brand-copy">
          <div class="brand-name">Orqenly</div>
          <div class="provider"><span class="dot" id="providerDot"></span><span id="provider">Checking connection</span></div>
        </div>
      </div>
    </header>
    <div class="setup" id="setup" hidden>
      <div class="setup-title" id="setupTitle">Connect Orqenly</div>
      <div class="setup-copy" id="setupCopy"></div>
      <div class="setup-actions">
        <button class="setup-button" id="setupPrimary">Connect</button>
        <button class="setup-button secondary" id="setupRefresh">Refresh</button>
      </div>
    </div>
    <main>
      <section class="conversation">
        <div class="empty-state" id="emptyState"><div class="empty-title">Your AI engineering team</div><div class="empty-copy">Start with a task. Orqenly will assemble the right workflow and keep execution behind your approval policy.</div></div>
        <div class="agent-strip" id="agents" hidden>
          <div class="agent" data-agent="security"><span class="agent-state"></span><span class="agent-name">Security</span></div>
          <div class="agent" data-agent="llm"><span class="agent-state"></span><span class="agent-name">LLM</span></div>
          <div class="agent" data-agent="data"><span class="agent-state"></span><span class="agent-name">Data</span></div>
          <div class="agent" data-agent="backend"><span class="agent-state"></span><span class="agent-name">Backend</span></div>
          <div class="agent" data-agent="frontend"><span class="agent-state"></span><span class="agent-name">Frontend</span></div>
        </div>
        <div class="activity" id="activity"><span class="activity-mark"></span><span id="status">Ready</span></div>
        <section class="result" id="result" hidden></section>
      </section>
      <section class="composer">
        <div class="prompt-surface">
          <textarea id="prompt" maxlength="50000" aria-label="Engineering task" placeholder="Ask Orqenly to build, review, test, debug, or plan..."></textarea>
          <div class="composer-footer">
            <select class="compact-select" id="providerSelect" aria-label="Model provider" title="Model provider"><option value="auto">Auto</option><option value="codex">Codex</option><option value="claude">Claude</option><option value="openai-api">OpenAI API</option></select>
            <select class="compact-select" id="modeSelect" aria-label="Task mode" title="Task mode"><option value="build">Build</option><option value="review">Review</option><option value="test">Test</option><option value="diagnose">Debug</option><option value="plan">Plan</option></select>
            <select class="compact-select" id="approvalSelect" aria-label="Approval policy" title="Approval policy"><option value="ask">Ask</option><option value="session">Session</option><option value="autonomous">Auto run</option></select>
            <button class="memory-button" id="memory" title="Manage workspace memory">Memory <span id="memoryCount">0</span></button>
            <details class="more"><summary title="Context options">More</summary><div class="more-menu">
              <label class="switch-row"><input type="checkbox" id="includeMemory" checked><span class="switch" aria-hidden="true"></span><span class="switch-copy"><span class="switch-title">Use memory</span><span class="switch-meta">Workspace decisions</span></span></label>
              <label class="switch-row"><input type="checkbox" id="research"><span class="switch" aria-hidden="true"></span><span class="switch-copy"><span class="switch-title">Web research</span><span class="switch-meta">Current primary sources</span></span></label>
              <label class="switch-row"><input type="checkbox" id="includeGitHub"><span class="switch" aria-hidden="true"></span><span class="switch-copy"><span class="switch-title">GitHub context</span><span class="switch-meta" id="githubState">Not connected</span></span></label>
            </div></details>
            <span class="counter" id="counter">0</span>
            <button class="run" id="run" title="Run team (Enter)"><span id="runLabel">Run</span><span class="run-secondary"></span></button>
          </div>
        </div>
      </section>
    </main>
  </div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const byId = (id) => document.getElementById(id);
    const saved = vscode.getState() || {};
    let mode = saved.mode || 'build';
    let approvalMode = saved.approvalMode || 'ask';
    let providerPreference = saved.provider || 'auto';
    let githubConnected = false;
    let progressMessage = '';
    let progressTimer;
    let runStartedAt = 0;
    let setupAction = 'connectCodex';
    const prompt = byId('prompt');
    prompt.value = saved.prompt || '';
    byId('research').checked = Boolean(saved.research);
    byId('includeGitHub').checked = Boolean(saved.includeGitHub);
    byId('includeMemory').checked = saved.includeMemory !== false;
    byId('providerSelect').value = providerPreference;
    byId('modeSelect').value = mode;
    byId('approvalSelect').value = approvalMode;

    function persist() {
      vscode.setState({ mode, approvalMode, provider: providerPreference, prompt: prompt.value, research: byId('research').checked, includeGitHub: byId('includeGitHub').checked, includeMemory: byId('includeMemory').checked });
    }
    function setAgents(state, activeAgents) {
      byId('agents').hidden = !state;
      document.querySelectorAll('.agent').forEach((agent) => {
        if (Array.isArray(activeAgents)) agent.hidden = !activeAgents.includes(agent.dataset.agent);
        agent.classList.remove('busy', 'done', 'failed');
        if (state) agent.classList.add(state);
      });
    }
    function elapsed() {
      const seconds = Math.max(0, Math.floor((Date.now() - runStartedAt) / 1000));
      return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }
    function refreshProgress() {
      if (window.running && progressMessage) setActivity('running', progressMessage + ' · ' + elapsed());
    }
    function setRunning(isRunning) {
      window.running = isRunning;
      byId('run').classList.toggle('cancel', isRunning);
      byId('runLabel').textContent = isRunning ? 'Stop' : 'Run';
      byId('run').setAttribute('title', isRunning ? 'Stop current run' : 'Run team (Enter)');
      byId('run').querySelector('.run-secondary').textContent = '';
      if (progressTimer) clearInterval(progressTimer);
      if (isRunning) {
        runStartedAt = Date.now();
        progressTimer = setInterval(refreshProgress, 1000);
      }
    }
    function setActivity(kind, message) {
      byId('activity').className = 'activity' + (kind ? ' ' + kind : '');
      byId('status').textContent = message;
    }
    function addHeading(container, text) {
      const heading = document.createElement('div');
      heading.className = 'result-heading';
      heading.textContent = text;
      container.appendChild(heading);
    }
    function isTurkishPrompt() {
      const value = prompt.value.toLocaleLowerCase('tr-TR');
      return /[ğĞıİşŞçÇöÖüÜ]/.test(prompt.value) || /\b(?:bir|bu|bunları|bunu|için|ile|ve|veya|tamam|uygula|analiz|sitenin)\b/.test(value);
    }
    function renderResult(payload) {
      const result = byId('result');
      result.replaceChildren();
      result.hidden = false;
      byId('emptyState').hidden = true;
      const summary = document.createElement('p');
      summary.className = 'result-summary';
      summary.textContent = payload.final?.summary || payload.summary || 'Run completed.';
      result.appendChild(summary);
      const final = payload.final || payload;
      if (Array.isArray(final.gates) && final.gates.length) {
        addHeading(result, isTurkishPrompt() ? 'Kalite kapıları' : 'Quality gates');
        final.gates.forEach((gate) => {
          const row = document.createElement('div');
          row.className = 'gate';
          const mark = document.createElement('span');
          mark.className = gate.passed ? 'pass' : 'fail';
          mark.textContent = gate.passed ? 'OK' : 'X';
          const copy = document.createElement('span');
          copy.textContent = gate.name + ' - ' + gate.evidence;
          row.append(mark, copy);
          result.appendChild(row);
        });
      }
      if (Array.isArray(final.reports) && final.reports.length) {
        addHeading(result, isTurkishPrompt() ? 'Uzman incelemesi' : 'Specialist review');
        final.reports.forEach((report) => {
          const details = document.createElement('details');
          const title = document.createElement('summary');
          const name = document.createElement('span');
          name.textContent = report.role.toUpperCase();
          const confidence = document.createElement('span');
          confidence.className = 'confidence';
          confidence.textContent = Math.round(report.confidence * 100) + '%';
          title.append(name, confidence);
          const body = document.createElement('div');
          body.className = 'report-body';
          body.textContent = report.summary;
          details.append(title, body);
          result.appendChild(details);
        });
      }
      if (Array.isArray(final.nextActions) && final.nextActions.length) {
        addHeading(result, isTurkishPrompt() ? 'Sonraki adımlar' : 'Next actions');
        final.nextActions.forEach((action) => {
          const row = document.createElement('div');
          row.className = 'action-line';
          const mark = document.createElement('span');
          mark.textContent = '-';
          const copy = document.createElement('span');
          copy.textContent = action;
          row.append(mark, copy);
          result.appendChild(row);
        });
      }
    }
    function submit() {
      if (window.running) return;
      if (prompt.value.trim().length < 3) {
        setActivity('error', 'Enter a task with at least three characters.');
        prompt.focus();
        return;
      }
      persist();
      document.querySelector('.more').removeAttribute('open');
      vscode.postMessage({ type: 'run', prompt: prompt.value, mode, approvalMode, provider: providerPreference, allowResearch: byId('research').checked, includeGitHub: byId('includeGitHub').checked, includeMemory: byId('includeMemory').checked });
    }
    function toggleRun() {
      if (!window.running) return submit();
      progressMessage = 'Stopping active agents...';
      refreshProgress();
      vscode.postMessage({ type: 'cancel' });
    }

    byId('counter').textContent = String(prompt.value.length);
    byId('modeSelect').addEventListener('change', () => { mode = byId('modeSelect').value; persist(); });
    byId('approvalSelect').addEventListener('change', () => { approvalMode = byId('approvalSelect').value; persist(); });
    prompt.addEventListener('input', () => { byId('counter').textContent = String(prompt.value.length); persist(); });
    prompt.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter') && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        submit();
      }
    }, true);
    byId('research').addEventListener('change', persist);
    byId('includeMemory').addEventListener('change', persist);
    byId('includeGitHub').addEventListener('change', () => {
      persist();
      if (byId('includeGitHub').checked && !githubConnected) vscode.postMessage({ type: 'connectGitHub' });
    });
    byId('providerSelect').addEventListener('change', () => {
      providerPreference = byId('providerSelect').value;
      persist();
      vscode.postMessage({ type: 'selectProvider', provider: providerPreference });
    });
    byId('memory').addEventListener('click', () => vscode.postMessage({ type: 'manageMemory' }));
    byId('run').addEventListener('click', toggleRun);
    byId('setupPrimary').addEventListener('click', () => vscode.postMessage({ type: setupAction }));
    byId('setupRefresh').addEventListener('click', () => vscode.postMessage({ type: 'refreshEnvironment' }));
    window.addEventListener('message', ({ data }) => {
      if (data.type === 'environment') {
        byId('provider').textContent = data.provider;
        byId('providerDot').classList.toggle('connected', data.connected);
        providerPreference = data.preference;
        byId('providerSelect').value = providerPreference;
        persist();
        githubConnected = data.github;
        byId('githubState').textContent = data.github ? 'Connected' : 'Not connected';
        byId('memoryCount').textContent = String(data.memoryCount || 0);
        const setup = byId('setup');
        setup.hidden = data.connected;
        if (!data.connected) {
          if (providerPreference === 'openai-api') {
            setupAction = 'configureKey';
            byId('setupTitle').textContent = 'OpenAI API key required';
            byId('setupCopy').textContent = 'Store your own API key securely in VS Code SecretStorage.';
            byId('setupPrimary').textContent = 'Configure key';
          } else if (providerPreference === 'claude' || (providerPreference === 'auto' && !data.codex.installed && data.claude.installed)) {
            setupAction = data.claude.installed ? 'connectClaude' : 'installClaude';
            byId('setupTitle').textContent = data.claude.installed ? 'Sign in with Claude' : 'Claude Code required';
            byId('setupCopy').textContent = data.claude.installed ? 'Claude Code is installed. Sign in with your Claude subscription.' : 'Install the official Claude Code CLI, then sign in to your Anthropic account.';
            byId('setupPrimary').textContent = data.claude.installed ? 'Sign in' : 'Install Claude';
          } else {
            setupAction = data.codex.installed ? 'connectCodex' : 'installCodex';
            byId('setupTitle').textContent = data.codex.installed ? 'Sign in with ChatGPT' : 'Codex CLI required';
            byId('setupCopy').textContent = data.codex.installed ? 'Codex is installed. Complete ChatGPT sign-in to use your plan.' : 'Install the official Codex CLI, then sign in with your ChatGPT account.';
            byId('setupPrimary').textContent = data.codex.installed ? 'Sign in' : 'Install Codex';
          }
        }
      } else if (data.type === 'started') {
        setRunning(true);
        setAgents('busy', data.agents);
        byId('emptyState').hidden = true;
        progressMessage = 'Preparing specialist analysis';
        refreshProgress();
        byId('result').hidden = true;
      } else if (data.type === 'progress') {
        const progress = data.progress || {};
        progressMessage = progress.message || 'Engineering team is working';
        if (Number.isFinite(progress.completed) && Number.isFinite(progress.total)) {
          progressMessage += ' (' + progress.completed + '/' + progress.total + ')';
        }
        refreshProgress();
      } else if (data.type === 'iteration') {
        setActivity('running', 'Iteration ' + data.iteration.iteration + ' applied. Re-inspecting and verifying.');
      } else if (data.type === 'completed') {
        setRunning(false);
        setAgents('done');
        const statuses = { completed: 'tamamlandı', blocked: 'engellendi', iteration_limit: 'tur sınırına ulaştı' };
        setActivity(data.result.status === 'completed' ? 'success' : 'error', isTurkishPrompt() ? 'Bitti: ' + (statuses[data.result.status] || data.result.status) : 'Finished: ' + data.result.status);
        renderResult(data.result);
      } else if (data.type === 'error') {
        setRunning(false);
        setAgents('failed');
        setActivity('error', data.message);
      } else if (data.type === 'cancelled') {
        setRunning(false);
        setAgents('');
        setActivity('', 'Run cancelled.');
      }
    });
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel("Orqenly", { log: true });
  const provider = new OrqenlyViewProvider(context, output);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider("orqenly.panel", provider),
    vscode.commands.registerCommand("orqenly.configureApiKey", async () => {
      const key = await vscode.window.showInputBox({
        title: "OpenAI API Key",
        prompt: "Stored only in VS Code SecretStorage on this machine.",
        password: true,
        ignoreFocusOut: true,
      });
      if (key?.trim()) {
        await context.secrets.store(apiKeySecret, key.trim());
        void vscode.window.showInformationMessage("Orqenly API key stored securely.");
      }
    }),
    vscode.commands.registerCommand("orqenly.configureAnthropicApiKey", async () => {
      const key = await vscode.window.showInputBox({
        title: "Anthropic API Key",
        prompt: "Optional. Stored only in VS Code SecretStorage on this machine.",
        password: true,
        ignoreFocusOut: true,
      });
      if (key?.trim()) {
        await context.secrets.store(anthropicApiKeySecret, key.trim());
        void vscode.window.showInformationMessage("Orqenly Anthropic API key stored securely.");
      }
    }),
    vscode.commands.registerCommand("orqenly.connectGitHub", async () => {
      const session = await vscode.authentication.getSession("github", ["repo"], { createIfNone: true });
      await context.secrets.store("orqenly.githubToken", session.accessToken);
      void vscode.window.showInformationMessage(`Orqenly connected to GitHub as ${session.account.label}.`);
    }),
    vscode.commands.registerCommand("orqenly.openPanel", async () => {
      await vscode.commands.executeCommand("workbench.action.focusAuxiliaryBar");
      await vscode.commands.executeCommand("workbench.view.extension.orqenly");
    }),
    vscode.commands.registerCommand("orqenly.manageMemory", () => provider.manageMemory()),
    vscode.commands.registerCommand("orqenly.installCodex", async () => {
      const terminal = vscode.window.createTerminal({ name: "Orqenly Setup" });
      terminal.show();
      terminal.sendText("npm install -g @openai/codex", true);
    }),
    vscode.commands.registerCommand("orqenly.connectCodex", () => {
      const codexPath = vscode.workspace.getConfiguration("orqenly").get("codexPath", "codex");
      vscode.window.createTerminal({ name: "Orqenly Sign In", shellPath: codexPath, shellArgs: ["login"] }).show();
    }),
    vscode.commands.registerCommand("orqenly.installClaude", async () => {
      const terminal = vscode.window.createTerminal({ name: "Orqenly Claude Setup" });
      terminal.show();
      terminal.sendText("npm install -g @anthropic-ai/claude-code", true);
    }),
    vscode.commands.registerCommand("orqenly.connectClaude", () => {
      const claudePath = vscode.workspace.getConfiguration("orqenly").get("claudePath", "claude");
      vscode.window.createTerminal({
        name: "Orqenly Claude Sign In",
        shellPath: claudePath,
        shellArgs: ["auth", "login", "--claudeai"],
      }).show();
    }),
    vscode.commands.registerCommand("orqenly.runDoctor", async () => {
      const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!workspace) throw new Error("Open a workspace folder first");
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Orqenly connection test" }, async () => {
        const config = vscode.workspace.getConfiguration("orqenly");
        const preference = parseProviderPreference(config.get("provider", "auto"));
        const previous = {
          openaiKey: process.env.OPENAI_API_KEY,
          anthropicKey: process.env.ANTHROPIC_API_KEY,
          codexPath: process.env.ORQENLY_CODEX_PATH,
          claudePath: process.env.ORQENLY_CLAUDE_PATH,
          claudeModel: process.env.ORQENLY_CLAUDE_MODEL,
        };
        const [openaiKey, anthropicKey] = await Promise.all([
          context.secrets.get(apiKeySecret),
          context.secrets.get(anthropicApiKeySecret),
        ]);
        if (openaiKey) process.env.OPENAI_API_KEY = openaiKey;
        if (anthropicKey) process.env.ANTHROPIC_API_KEY = anthropicKey;
        process.env.ORQENLY_CODEX_PATH = config.get("codexPath", "codex");
        process.env.ORQENLY_CLAUDE_PATH = config.get("claudePath", "claude");
        process.env.ORQENLY_CLAUDE_MODEL = config.get("claudeModel", "");
        try {
          const result = await verifyProviderConnection(workspace, preference);
          void vscode.window.showInformationMessage(`Orqenly connected through ${result.provider}.`);
        } finally {
          const restore = (name: string, value: string | undefined) => {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
          };
          restore("OPENAI_API_KEY", previous.openaiKey);
          restore("ANTHROPIC_API_KEY", previous.anthropicKey);
          restore("ORQENLY_CODEX_PATH", previous.codexPath);
          restore("ORQENLY_CLAUDE_PATH", previous.claudePath);
          restore("ORQENLY_CLAUDE_MODEL", previous.claudeModel);
        }
      });
    }),
    vscode.commands.registerCommand("orqenly.showLogs", () => output.show(true)),
    vscode.commands.registerCommand("orqenly.clearCredentials", async () => {
      const choice = await vscode.window.showWarningMessage(
        "Remove the optional OpenAI and Anthropic API keys plus the GitHub token stored by Orqenly? This does not sign out shared Codex or Claude CLI sessions.",
        { modal: true },
        "Clear credentials",
      );
      if (choice === "Clear credentials") {
        await Promise.all([
          context.secrets.delete(apiKeySecret),
          context.secrets.delete(anthropicApiKeySecret),
          context.secrets.delete("orqenly.githubToken"),
        ]);
        output.appendLine("Orqenly credentials cleared from VS Code SecretStorage.");
        void vscode.window.showInformationMessage("Orqenly credentials cleared.");
      }
    }),
    output,
  );

  if (!context.globalState.get<boolean>("orqenly.secondarySidebarOpened")) {
    void context.globalState.update("orqenly.secondarySidebarOpened", true).then(() => {
      setTimeout(() => void vscode.commands.executeCommand("orqenly.openPanel"), 600);
    });
  }
}

export function deactivate(): void {}
