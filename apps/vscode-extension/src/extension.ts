import * as vscode from "vscode";
import type { ApprovalMode, ProposedAction, TaskMode } from "@orqenly/contracts";
import {
  createTask,
  createDefaultOrchestrator,
  getClaudeCliStatus,
  getCodexCliStatus,
  parseProviderPreference,
  verifyProviderConnection,
  runEngineeringLoop,
  type LoopIteration,
  type ProviderPreference,
} from "@orqenly/core";

const apiKeySecret = "orqenly.openaiApiKey";
const anthropicApiKeySecret = "orqenly.anthropicApiKey";

interface RunMessage {
  type: "run";
  prompt: string;
  mode: TaskMode;
  approvalMode: ApprovalMode;
  includeGitHub: boolean;
  allowResearch: boolean;
  provider: ProviderPreference;
}

class OrqenlyViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private running = false;
  private abortController: AbortController | undefined;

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
    this.post({ type: "started", agents: ["Security", "LLM", "Data", "Backend", "Frontend"] });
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
      const result = await runEngineeringLoop(
        orchestrator,
        { ...task, allowNetwork: message.allowResearch || Boolean(githubToken) },
        {
          approvalMode: message.approvalMode,
          maxIterations: config.get("maxIterations", 3),
          approve: (action) => this.approve(action),
          onIteration: (iteration: LoopIteration) => this.post({ type: "iteration", iteration }),
          signal: this.abortController.signal,
        },
      );
      this.output.appendLine(`[${new Date().toISOString()}] Run finished (${result.status}, iterations=${result.iterations.length}).`);
      this.post({ type: "completed", result });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        this.output.appendLine(`[${new Date().toISOString()}] Run cancelled.`);
        this.post({ type: "cancelled" });
      } else {
        const message = error instanceof Error ? error.message : String(error);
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
    @media (max-width: 270px) { .agents { grid-template-columns: 1fr; } .agent:last-child:nth-child(odd) { grid-column: auto; } .mode-tab { font-size: 10px; } .run-secondary { display: none; } }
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
      <div class="top-actions">
        <button class="tool-button" id="key" title="Configure optional OpenAI API key">API</button>
        <button class="tool-button" id="github" title="Connect GitHub account">GH</button>
      </div>
    </header>
    <div class="workspace">Workspace <strong id="workspace">Loading</strong></div>
    <div class="setup" id="setup" hidden>
      <div class="setup-title" id="setupTitle">Connect Orqenly</div>
      <div class="setup-copy" id="setupCopy"></div>
      <div class="setup-actions">
        <button class="setup-button" id="setupPrimary">Connect</button>
        <button class="setup-button secondary" id="setupRefresh">Refresh</button>
      </div>
    </div>
    <main>
      <section class="section">
        <div class="section-label"><span>Task</span><span class="counter" id="counter">0</span></div>
        <div class="mode-tabs" role="tablist" aria-label="Task mode">
          <button class="mode-tab active" data-mode="build" role="tab">Build</button>
          <button class="mode-tab" data-mode="review" role="tab">Review</button>
          <button class="mode-tab" data-mode="test" role="tab">Test</button>
          <button class="mode-tab" data-mode="diagnose" role="tab">Debug</button>
          <button class="mode-tab" data-mode="plan" role="tab">Plan</button>
        </div>
        <textarea id="prompt" maxlength="50000" aria-label="Engineering task" placeholder="Describe the outcome, constraints, and acceptance criteria..."></textarea>
      </section>
      <section class="section">
        <div class="section-label">Execution</div>
        <label class="provider-picker"><span>Provider</span><select id="providerSelect" aria-label="Model provider"><option value="auto">Auto</option><option value="codex">Codex / ChatGPT</option><option value="claude">Claude</option><option value="openai-api">OpenAI API</option></select></label>
        <div class="approval" role="group" aria-label="Approval mode">
          <button class="approval-button active" data-approval="ask">Ask</button>
          <button class="approval-button" data-approval="session">Session</button>
          <button class="approval-button" data-approval="autonomous">Auto</button>
        </div>
        <div class="switches">
          <label class="switch-row">
            <input type="checkbox" id="research"><span class="switch" aria-hidden="true"></span>
            <span class="switch-copy"><span class="switch-title">Web research</span><span class="switch-meta">Current primary sources</span></span>
          </label>
          <label class="switch-row">
            <input type="checkbox" id="includeGitHub"><span class="switch" aria-hidden="true"></span>
            <span class="switch-copy"><span class="switch-title">GitHub context</span><span class="switch-meta" id="githubState">Not connected</span></span>
          </label>
        </div>
      </section>
      <section class="section">
        <div class="section-label">Engineering team</div>
        <div class="agents" id="agents">
          <div class="agent" data-agent="Security"><span class="agent-state"></span><span class="agent-name">Security</span></div>
          <div class="agent" data-agent="LLM"><span class="agent-state"></span><span class="agent-name">LLM systems</span></div>
          <div class="agent" data-agent="Data"><span class="agent-state"></span><span class="agent-name">Data</span></div>
          <div class="agent" data-agent="Backend"><span class="agent-state"></span><span class="agent-name">Backend</span></div>
          <div class="agent" data-agent="Frontend"><span class="agent-state"></span><span class="agent-name">Frontend</span></div>
        </div>
        <button class="run" id="run"><span id="runLabel">Run team</span><span class="run-secondary">Ctrl+Enter</span></button>
        <div class="activity" id="activity"><span class="activity-mark"></span><span id="status">Ready</span></div>
      </section>
      <section class="section result" id="result" hidden></section>
    </main>
  </div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const byId = (id) => document.getElementById(id);
    const saved = vscode.getState() || {};
    let mode = saved.mode || 'build';
    let approvalMode = saved.approvalMode || 'ask';
    let providerPreference = saved.provider || 'auto';
    let running = false;
    let setupAction = 'connectCodex';
    const prompt = byId('prompt');
    prompt.value = saved.prompt || '';
    byId('research').checked = Boolean(saved.research);
    byId('includeGitHub').checked = Boolean(saved.includeGitHub);
    byId('providerSelect').value = providerPreference;

    function persist() {
      vscode.setState({ mode, approvalMode, provider: providerPreference, prompt: prompt.value, research: byId('research').checked, includeGitHub: byId('includeGitHub').checked });
    }
    function selectGroup(selector, attribute, value) {
      document.querySelectorAll(selector).forEach((button) => {
        const selected = button.dataset[attribute] === value;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-selected', String(selected));
      });
    }
    function setAgents(state) {
      document.querySelectorAll('.agent').forEach((agent) => {
        agent.classList.remove('busy', 'done', 'failed');
        if (state) agent.classList.add(state);
      });
    }
    function setRunning(running) {
      window.running = running;
      byId('run').classList.toggle('cancel', running);
      byId('runLabel').textContent = running ? 'Stop run' : 'Run team';
      byId('run').querySelector('.run-secondary').textContent = running ? '' : 'Ctrl+Enter';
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
    function renderResult(payload) {
      const result = byId('result');
      result.replaceChildren();
      result.hidden = false;
      const summary = document.createElement('p');
      summary.className = 'result-summary';
      summary.textContent = payload.final?.summary || payload.summary || 'Run completed.';
      result.appendChild(summary);
      const final = payload.final || payload;
      if (Array.isArray(final.gates) && final.gates.length) {
        addHeading(result, 'Quality gates');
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
        addHeading(result, 'Specialist review');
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
        addHeading(result, 'Next actions');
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
    function run() {
      if (window.running) {
        setActivity('running', 'Stopping active agents...');
        vscode.postMessage({ type: 'cancel' });
        return;
      }
      if (prompt.value.trim().length < 3) {
        setActivity('error', 'Enter a task with at least three characters.');
        prompt.focus();
        return;
      }
      persist();
      vscode.postMessage({ type: 'run', prompt: prompt.value, mode, approvalMode, provider: providerPreference, allowResearch: byId('research').checked, includeGitHub: byId('includeGitHub').checked });
    }

    selectGroup('.mode-tab', 'mode', mode);
    selectGroup('.approval-button', 'approval', approvalMode);
    byId('counter').textContent = String(prompt.value.length);
    document.querySelectorAll('.mode-tab').forEach((button) => button.addEventListener('click', () => { mode = button.dataset.mode; selectGroup('.mode-tab', 'mode', mode); persist(); }));
    document.querySelectorAll('.approval-button').forEach((button) => button.addEventListener('click', () => { approvalMode = button.dataset.approval; selectGroup('.approval-button', 'approval', approvalMode); persist(); }));
    prompt.addEventListener('input', () => { byId('counter').textContent = String(prompt.value.length); persist(); });
    prompt.addEventListener('keydown', (event) => { if (event.ctrlKey && event.key === 'Enter') run(); });
    byId('research').addEventListener('change', persist);
    byId('includeGitHub').addEventListener('change', persist);
    byId('providerSelect').addEventListener('change', () => {
      providerPreference = byId('providerSelect').value;
      persist();
      vscode.postMessage({ type: 'selectProvider', provider: providerPreference });
    });
    byId('key').addEventListener('click', () => vscode.postMessage({ type: 'configureKey' }));
    byId('github').addEventListener('click', () => vscode.postMessage({ type: 'connectGitHub' }));
    byId('run').addEventListener('click', run);
    byId('setupPrimary').addEventListener('click', () => vscode.postMessage({ type: setupAction }));
    byId('setupRefresh').addEventListener('click', () => vscode.postMessage({ type: 'refreshEnvironment' }));
    window.addEventListener('message', ({ data }) => {
      if (data.type === 'environment') {
        byId('provider').textContent = data.provider;
        byId('providerDot').classList.toggle('connected', data.connected);
        providerPreference = data.preference;
        byId('providerSelect').value = providerPreference;
        persist();
        byId('workspace').textContent = data.workspace;
        byId('githubState').textContent = data.github ? 'Connected' : 'Not connected';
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
        setAgents('busy');
        setActivity('running', 'Specialists are analyzing in parallel.');
        byId('result').hidden = true;
      } else if (data.type === 'iteration') {
        setActivity('running', 'Iteration ' + data.iteration.iteration + ' applied. Re-inspecting and verifying.');
      } else if (data.type === 'completed') {
        setRunning(false);
        setAgents('done');
        setActivity('success', 'Finished: ' + data.result.status);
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
      await vscode.commands.executeCommand("workbench.view.extension.orqenly");
    }),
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
}

export function deactivate(): void {}
