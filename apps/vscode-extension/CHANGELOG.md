# Changelog

## 0.4.2

- Send tasks with Enter and insert a newline with Shift+Enter.
- Improve prompt toolbar dropdown contrast across VS Code themes.

## 0.4.1

- Prevent provider failures from exposing prompts, workspace paths, file lists, or model context in the UI and logs.
- Send Codex prompts over standard input and isolate runs from user CLI configuration.
- Exclude generated hidden directories such as `.playwright-mcp` from workspace context.

## 0.4.0

- Replace the dashboard layout with a compact, prompt-centered workspace.
- Move provider, task mode, approval policy, memory, web, and GitHub controls into the composer.
- Add explicit, workspace-scoped local memory management.
- Open Orqenly in the VS Code Secondary Sidebar on first activation.

## 0.3.0

- Add Claude Code as a first-class orchestration provider.
- Add Auto, Codex, Claude, and OpenAI API provider selection.
- Add guided Claude Code installation, Claude subscription sign-in, diagnostics, and optional Anthropic API key storage.
- Keep Claude runs tool-free and route every proposed write or command through the Orqenly security broker.

## 0.2.0

- Place Orqenly directly in the VS Code Secondary Side Bar.
- Add a responsive engineering console with task modes and approval controls.
- Add provider, workspace, GitHub, specialist, iteration, and quality-gate states.
- Render structured specialist reports instead of raw JSON.
- Persist draft tasks and execution preferences per webview.

## 0.1.0

- Initial local multi-agent engineering extension.
