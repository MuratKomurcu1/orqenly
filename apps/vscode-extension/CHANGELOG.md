# Changelog

## 0.5.3

- Keep specialist, coordinator, quality-gate, and action output in the user's request language, including ASCII Turkish prompts.
- Carry a bounded summary of the previous result into referential follow-ups such as "bunları uygula" during the same panel session.
- Localize result headings and distinguish blocked quality gates from successful completion.

## 0.5.2

- Make Enter submit reliably while Shift+Enter inserts a newline; Enter no longer cancels an active run.
- Hide specialists that were not selected by the task router.
- Stream context, specialist, cross-review, and reporting progress with elapsed time.
- Finish explicit read-only analysis after the parallel specialist wave without paying for a redundant coordinator model call.

## 0.5.1

- Convert optional contract fields into required nullable fields in Codex output schemas, fixing real tasks that failed after a successful ChatGPT connection check.
- Report structured-output compatibility failures separately from authentication failures.

## 0.5.0

- Route each task to only its owning specialists with 32K, 64K, or 120K character retrieval budgets.
- Run selected specialists in parallel and trigger complete-graph cross review only for risk, critical findings, or low confidence.
- Add dependency-aware parallel action waves, convergence detection, compact iteration feedback, and a final reporting coordinator.

- Isolate project commands from provider credentials and process injection variables.
- Redact sensitive command output before it can return to a model iteration.
- Add bounded task-aware source retrieval with sensitive-file exclusion.
- Enable native web research and shared GitHub context across supported providers.
- Route tasks to relevant specialists and reserve peer review for multi-domain or high-risk work.
- Rank workspace memory by task relevance and enforce entry and character budgets.
- Add real VS Code Extension Host tests and tag-driven Marketplace release automation.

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
